import json
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock

from workspace_server.projects import Projects, ProjectConflict
from workspace_server.reviews import Reviews
from workspace_server.source_control import SourceControl
from workspace_server.project_tasks import ProjectTasks, proposal


class ProjectTaskTest(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        settings = SimpleNamespace(agent_cwd=root, database_path=root/'db')
        self.projects = Projects(settings)
        self.project = self.projects.open('demo', True)['id']
        self.file = root/'demo'/'a.py'
        self.file.write_text('x = 0')
        self.tasks = ProjectTasks(SourceControl(Reviews(settings, self.projects)), None)
        self.tasks.ask = Mock(return_value=json.dumps({'files':{'a.py':'x = 1', 'new.py':'y = 2'}}))

    def action(self, action, **values):
        return self.tasks.handle(self.project, dict(action=action, **values), 0)['task']

    def start(self):
        return self.action('start', backend='dsh', goal='Change x', hash=self.projects.tree(self.project)['snapshot_hash'])

    def wait(self):
        until = monotonic()+4
        while monotonic() < until:
            task = self.action('status')
            if task['status'] != 'running':
                return task
            sleep(.01)
        self.fail('Task timed out')

    def test_validation(self):
        for path in ('../bad.py','/bad.py','bad.sh','.secret.py','a/../bad.py'):
            with self.assertRaises(ValueError):
                proposal(json.dumps({'files': {path:'bad'}}), {})

    def test_review_conflict(self):
        key = self.start()['id']
        self.assertEqual(self.wait()['status'], 'review')
        self.file.write_text('edited')
        with self.assertRaises(ProjectConflict):
            self.action('apply', id=key, paths=['a.py'])
        self.assertEqual(self.file.read_text(), 'edited')
        self.assertEqual(self.action('discard',id=key)['status'], 'discarded')

    def test_undo_preserves_manual_edit(self):
        key = self.start()['id']
        self.wait()
        self.action('apply',id=key,paths=['new.py','a.py'])
        self.file.write_text('later')
        with self.assertRaises(ProjectConflict):
            self.action('undo',id=key)
        self.assertTrue((self.file.parent/'new.py').exists())
        self.assertEqual(self.file.read_text(),'later')

    def test_repair_limit_is_enforced_before_another_request(self):
        args = dict(backend='dsh', goal='Change x', hash=self.projects.tree(self.project)['snapshot_hash'])
        for bad in (-1, 4, 1.5, True):
            with self.assertRaises(ValueError):
                self.action('start', repairs=bad, **args)
        self.tasks.ask.return_value = '{"files":{"a.py":"x ="}}'
        self.action('start', repairs=1, **args)
        task = self.wait()
        self.assertEqual(task['status'], 'failed')
        self.assertEqual(self.tasks.ask.call_count, 2)
        self.action('start', repairs=0, id=task['id'], **args)
        self.assertEqual(self.wait()['status'], 'failed')
        self.assertEqual(self.tasks.ask.call_count, 3)
        self.assertEqual(self.file.read_text(), 'x = 0')

    def test_repairs_bounded(self):
        self.tasks.ask.return_value='{"files":{"a.py":"x ="}}'
        self.start()
        self.assertEqual(self.wait()['status'],'failed')
        self.assertEqual(self.tasks.ask.call_count,4)
        self.assertEqual(self.file.read_text(),'x = 0')

    def test_cancel(self):
        self.tasks.ask.side_effect=lambda port,data,stop: stop.wait(2)
        key = self.start()['id']
        self.action('cancel',id=key)
        self.assertEqual(self.wait()['status'],'cancelled')
        self.assertEqual(self.file.read_text(),'x = 0')

    def test_resume_interrupted_verification_keeps_proposal(self):
        from threading import Event
        checking = Event()
        def pause(tree, files, entry, stop, emit):
            checking.set()
            stop.wait(3)
            return 'stopped'
        self.tasks.verify = Mock(side_effect=pause)
        key = self.start()['id']
        self.assertTrue(checking.wait(2))
        self.action('cancel', id=key)
        paused = self.wait()
        self.assertTrue(paused['resumable'])
        self.assertEqual(paused['changes'][0]['after'], 'x = 1')
        self.file.write_text('x = 9')
        with self.assertRaises(ProjectConflict):
            self.action('resume', id=key)
        self.file.write_text('x = 0')
        self.tasks.verify = Mock(return_value='')
        resumed = self.action('resume', id=key)
        self.assertNotEqual(key, resumed['id'])
        self.assertEqual(self.wait()['status'], 'review')
        self.tasks.ask.assert_called_once()
        self.assertEqual(self.file.read_text(), 'x = 0')
        with self.assertRaises(ProjectConflict):
            self.action('resume', id=key)

    def test_resume_repair_after_service_restart(self):
        self.tasks.ask.side_effect = ['{"files":{"a.py":"x ="}}', RuntimeError('offline')]
        self.start()
        interrupted = self.wait()
        self.assertTrue(interrupted['resumable'])
        interrupted.update(status='running')
        interrupted.pop('resumable')
        self.tasks.store(interrupted)
        self.assertTrue(self.action('status')['resumable'])
        self.tasks.ask = Mock(return_value='{"files":{"a.py":"x = 3"}}')
        self.action('resume', id=interrupted['id'], goal='ignored', backend='codex')
        task = self.wait()
        self.assertEqual(task['status'], 'review')
        request = self.tasks.ask.call_args.args[1]
        self.assertEqual(request['goal'], 'Change x')
        self.assertEqual(request['files']['a.py'], 'x =')
        self.assertTrue(request['diagnostic'])
        self.assertEqual([c['attempt'] for c in task['checks']], [0, 1])
        self.assertEqual(self.file.read_text(), 'x = 0')

    def test_partial_review_checks_syntax_before_any_write(self):
        self.file.write_text('if True:\n    # same\n    x = 1\n')
        self.tasks.ask.return_value = json.dumps({'files': {
            'a.py':'# remove condition\n    # same\nx = 2\n', 'extra.py':'y = 2'}})
        key = self.start()['id']
        self.assertEqual(self.wait()['status'], 'review')
        with self.assertRaisesRegex(ValueError, 'do not compile'):
            self.action('apply', id=key, paths=['extra.py','a.py'], blocks={'a.py':[0]})
        self.assertFalse((self.file.parent/'extra.py').exists())
        self.assertEqual(self.action('status')['status'], 'review')
        for bad in ([True], [-1], [9], [0,0], [], '0'):
            with self.assertRaises(ValueError):
                self.action('apply',id=key,paths=['a.py'],blocks={'a.py':bad})
        self.assertTrue(self.file.read_text().startswith('if True'))

    def test_partial_splice_undo_exact_bytes(self):
        before = 'one = 1\r\n# same\r\ntwo = 2\r\n'
        self.file.write_bytes(before.encode())
        self.tasks.ask.return_value = json.dumps({'files':{
            'a.py':'one = 3\r\n# same\r\ntwo = 4\r\n'}})
        key = self.start()['id']
        self.assertEqual(self.wait()['status'],'review')
        task = self.action('apply', id=key,paths=['a.py'],blocks={'a.py':[1]})
        self.assertTrue(task['partial'])
        self.assertEqual(self.file.read_bytes(), before.replace('two = 2','two = 4').encode())
        self.action('undo',id=key)
        self.assertEqual(self.file.read_bytes(),before.encode())

    def test_partial_failure_keeps_original_review(self):
        self.tasks.ask.return_value = json.dumps({'files': {'a.py':'x = 1', 'check.py':'assert True'}})
        key = self.start()['id']
        original = self.wait()['changes']
        self.tasks.verify = Mock(return_value='check failed')
        with self.assertRaisesRegex(ValueError, 'check failed'):
            self.action('apply',id=key,paths=['a.py'])
        self.assertEqual(self.file.read_text(),'x = 0')
        self.assertEqual(self.action('status')['changes'],original)
        self.assertEqual(self.tasks.verify.call_args.args[1], {'a.py':'x = 1'})
        self.tasks.verify.return_value=''
        self.assertEqual(self.action('apply',id=key,paths=['a.py'])['verified_selection'],'syntax')

    def test_cancel_partial_check_preserves_review_and_disk(self):
        key = self.start()['id']
        original = self.wait()['changes']
        def verify(*args):
            self.action('cancel', id=key)
            return ''
        self.tasks.verify = verify
        with self.assertRaisesRegex(ValueError, 'cancelled'):
            self.action('apply', id=key, paths=['a.py'])
        task = self.action('status')
        self.assertEqual(task['status'], 'review')
        self.assertEqual(task['changes'], original)
        self.assertFalse(task.get('checking'))
        self.assertEqual(self.file.read_text(), 'x = 0')

    def test_change_during_verification(self):
        key = self.start()['id']
        self.wait()
        def verify(*args):
            self.assertTrue(self.action('status')['checking'])
            self.file.write_text('later')
            return ''
        self.tasks.verify = verify
        with self.assertRaises(ProjectConflict):
            self.action('apply',id=key,paths=['a.py'])
        self.assertEqual(self.file.read_text(),'later')

    def test_suite_repair_diagnostics_and_partial_recheck(self):
        test = self.file.parent/'test_value.py'
        test.write_text('def test_value():\n    assert False')
        self.tasks.check_runner = Mock()
        self.tasks.verify = Mock(side_effect=['baseline error','wrong value','','selection failed'])
        self.tasks.ask.side_effect = [
            json.dumps({'files':{'test_value.py':'pass'}}),
            json.dumps({'files':{'a.py':'x = 1'}}),
            json.dumps({'files':{'a.py':'x = 2','other.py':'y = 2'}})]
        key = self.action('start', tests=True, backend='codex', goal='fix',
                          hash=self.projects.tree(self.project)['snapshot_hash'])['id']
        task = self.wait()
        self.assertEqual(task['status'], 'review')
        self.assertEqual([c['passed'] for c in task['checks']], [False,False,True])
        calls = self.tasks.ask.call_args_list
        self.assertEqual(calls[0].args[1]['diagnostic'],'baseline error')
        self.assertIn('unchanged',calls[1].args[1]['diagnostic'])
        self.assertEqual(calls[2].args[1]['diagnostic'],'wrong value')
        self.assertEqual(calls[2].args[1]['files']['a.py'],'x = 1')
        with self.assertRaisesRegex(ValueError, 'selection failed'):
            self.action('apply', id=key, paths=['a.py'])
        self.assertEqual(self.file.read_text(),'x = 0')
        self.assertEqual(self.action('status')['status'],'review')

    def test_suite_confirmation_uses_stdout_only(self):
        from threading import Lock
        from workspace_server.task_checks import SUITE
        self.tasks.check_runner = Mock()
        self.tasks.runs = Mock()
        self.tasks.runs.quantum.environments.lock = Lock()
        logs = [{'stream': 'stderr', 'text': 'test_value ... '},
                {'stream': 'stdout', 'text': 'FlagQAI tests passed: '},
                {'stream': 'stderr', 'text': 'ok\n'},
                {'stream': 'stdout', 'text': '1\n'}]
        self.tasks.runs.submit.return_value = dict(status='completed', logs=logs)
        args = (self.projects.tree(self.project), {'test_value.py': 'def test_value(): pass'}, SUITE, None, Mock())
        self.assertEqual(self.tasks.verify(*args), '')
        logs[:] = [{'stream': 'stderr', 'text': 'FlagQAI tests passed: 1\n'}]
        self.assertIn('without confirming', self.tasks.verify(*args))

    def test_suite_requires_isolation(self):
        self.tasks.runs = Mock()
        self.tasks.runs.selected_settings.return_value = SimpleNamespace(
            compute_transport='local', macos_python_isolation=False)
        with self.assertRaisesRegex(ValueError,'isolated'):
            self.action('start', tests=True, backend='dsh', goal='fix',
                        hash=self.projects.tree(self.project)['snapshot_hash'])
        self.tasks.ask.assert_not_called()
        self.tasks.runs.submit.assert_not_called()

    def test_no_test_is_not_success(self):
        self.tasks.check_runner = Mock()
        self.action('start', tests=True, backend='dsh', goal='fix',
                    hash=self.projects.tree(self.project)['snapshot_hash'])
        task=self.wait()
        self.assertEqual(task['status'],'failed')
        self.assertEqual(len(task['checks']),4)
        self.assertIn('No tests found',task['checks'][-1]['diagnostic'])

    def test_third_repair_can_pass(self):
        self.tasks.ask.side_effect = ['{"files":{"a.py":"x ="}}']*3 + ['{"files":{"a.py":"x = 42"}}']
        self.start()
        task = self.wait()
        self.assertEqual(task['status'], 'review')
        self.assertEqual([item['passed'] for item in task['checks']], [False, False, False, True])
        self.assertEqual(task['checks'][-1]['attempt'], 3)
        self.assertEqual(self.file.read_text(),'x = 0')
