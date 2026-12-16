"""Run the exact worker command locally in a disposable tree, replacing only ssh."""
from pathlib import Path
import os
import sys
import shlex
import tempfile
import unittest
import subprocess
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'local'))
from workspace_server.config import WorkspaceSettings
from workspace_server.compute_environments import ComputeEnvironments
from workspace_server.remote_files import RemoteFiles


class RemoteFilesTest(unittest.TestCase):
    def test_command_timeout(self):
        from workspace_server.remote_file_worker import execute
        fd = os.open('.', os.O_RDONLY | os.O_DIRECTORY)
        self.addCleanup(os.close, fd)
        result = execute(fd, [sys.executable, '-c', 'import time; time.sleep(3)'], timeout=0.1)
        self.assertEqual(result['stopped'], 'timeout')
        self.assertNotEqual(result['exit'], 0)

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.folder = self.root / 'project with spaces'
        self.folder.mkdir()
        (self.folder / 'src').mkdir()
        self.file = self.folder / 'src' / 'demo.py'
        self.file.write_text('print(1)')
        self.file.chmod(0o750)
        env = ComputeEnvironments(WorkspaceSettings(self.root, self.root/'db',
            compute_transport='local', local_python=sys.executable))
        self.env = env
        self.config = {**env.config, 'transport':'ssh', 'ssh_target':'cluster.invalid',
                       'remote_python':sys.executable}
        self.node = env.edit_nodes(dict(node_revision=0, action='save', name='Cluster',
            config=self.config))['selected_node']
        invoke = self.subprocess_run = subprocess.run

        def local(argv, **kwargs):
            self.assertEqual(argv[0], 'ssh')
            self.assertEqual(argv[-2], 'cluster.invalid')
            self.assertIn('StrictHostKeyChecking=yes', argv)
            self.assertNotIn(str(self.folder), argv[-1])
            return invoke(shlex.split(argv[-1]), **kwargs)

        mock = patch('workspace_server.remote_files.subprocess.run', side_effect=local)
        self.ssh = mock.start()
        self.addCleanup(mock.stop)
        self.api = RemoteFiles(env)
        self.addCleanup(self.api.ssh.close)
        self.opened = self.api.request(dict(action='open', node_id=self.node, root=str(self.folder)))

    def call(self, action, path='src/demo.py', **args):
        return self.api.request(dict(action=action, session=self.opened['session'], path=path, **args))

    def test_remote_development_tools(self):
        def git(*args):
            return self.subprocess_run(['git', *args], cwd=self.folder, capture_output=True, check=True)
        git('init', '-q')
        git('config', 'user.name', 'Test')
        git('config', 'user.email', 'test@example.invalid')
        git('config', 'commit.gpgsign', 'false')
        git('init','--bare',str(self.root/'origin.git'))
        git('remote','add','origin',str(self.root/'origin.git'))
        def action(method,path='',**kw):
            result = self.call('git',path,method=method,**kw)
            self.assertNotIn('error',result)
            return result
        self.assertEqual(action('status')['changes'][0]['status'],'??')
        self.assertEqual(action('stage','src/demo.py')['changes'][0]['status'],'A ')
        self.assertIn('print(1)',action('diff','src/demo.py',staged=True)['diff'])
        self.assertEqual(action('unstage','src/demo.py')['changes'][0]['status'],'??')
        action('stage','src/demo.py')
        base = action('commit',message='first')['branch']
        self.assertEqual(action('branch',branch='test')['branch'],'test')
        git('push','-u','origin','test')
        self.file.write_text('print(2)')
        self.assertIn('+print(2)',action('diff','src/demo.py')['diff'])
        action('stage','src/demo.py')
        action('commit',message='second')
        action('push')
        action('pull')
        self.assertEqual(action('switch',branch=base)['branch'],base)
        self.assertEqual(self.file.read_text(),'print(1)')
        self.assertIn('error',self.call('git','../bad',method='stage'))
        self.assertIn('disk',self.call('metrics',''))
        self.assertEqual(self.call('python',method='diagnostics',line=1,column=0,source='if:')['line'],1)
        self.assertEqual(self.call('python',method='diagnostics',line=1,column=0,source='raise Exception()'),{})

    def test_sync_only_returns_changes_and_rejects_traversal(self):
        first = self.call('sync', '', files={'src/demo.py':''}, folders={'src':''})
        self.assertEqual(first['files'][0]['source'], 'print(1)')
        versions = {key:{item['path']:item['version'] for item in first[key]}
                    for key in ('files', 'folders')}
        self.assertEqual(self.call('sync', '', **versions), {'files':[], 'folders':[]})
        self.file.write_text('print(2)')
        self.assertEqual(self.call('sync', '', **versions)['files'][0]['source'], 'print(2)')
        self.file.unlink()
        gone = self.call('sync', '', **versions)
        self.assertIn('error', gone['files'][0])
        self.assertEqual(gone['folders'][0]['entries'], [])
        self.assertIn('error', self.call('sync','',files={'../bad':''},folders={}))
        with self.assertRaises(ValueError):
            self.call('sync','',files={str(i):'' for i in range(13)},folders={})

    def test_multiplexed_requests_use_private_node_specific_paths(self):
        self.call('read')
        self.call('list', '')
        self.call('save', source='first\nsecond', version=self.call('read')['version'])
        paths = set()
        for args, kwargs in self.ssh.call_args_list:
            command = args[0]
            paths.add(command[command.index('-S') + 1])
            self.assertIn('ControlMaster=auto', command)
            self.assertIn('ControlPersist=yes', command)
            self.assertIn('ClearAllForwardings=yes', command)
            self.assertTrue(kwargs['input'].endswith(b'\n'))
            self.assertEqual(kwargs['input'].count(b'\n'), 1)
        self.assertEqual(len(paths), 1)
        path = Path(paths.pop())
        self.assertEqual(path.parent.stat().st_mode & 0o777, 0o700)
        self.assertNotEqual(str(path), self.api.ssh.path('other', self.config))
        self.assertNotEqual(str(path), self.api.ssh.path(self.node, {**self.config, 'ssh_port': 1234}))
        self.api.ssh.close()
        self.assertFalse(path.parent.exists())

    def test_manual_disconnect_revokes_only_this_node(self):
        second = self.api.request(dict(action='open', node_id=self.node, root=str(self.folder)))
        self.api.sessions['other'] = ('other-node', {}, '/', [1, 1])
        terminals = Mock()
        with patch.object(self.api.ssh, 'disconnect') as exit_master:
            result = self.api.disconnect(self.node, terminals)
            exit_master.assert_called_once_with(self.node)
        self.assertTrue(result['disconnected'])
        terminals.disconnect.assert_called_once_with({self.opened['session'], second['session']})
        self.assertIn('other', self.api.sessions)
        with self.assertRaisesRegex(ValueError, 'expired'):
            self.call('read')

    def test_disconnect_does_not_race_write_or_hide_failure(self):
        terminals = Mock()
        self.api.pending[self.node] = 1
        with self.assertRaisesRegex(ValueError, 'in progress'):
            self.api.disconnect(self.node, terminals)
        terminals.disconnect.assert_not_called()
        self.api.pending.clear()
        with patch.object(self.api.ssh, 'disconnect', side_effect=ValueError('Retry')):
            with self.assertRaisesRegex(ValueError, 'Retry'):
                self.api.disconnect(self.node, terminals)
        self.assertEqual(self.api.binding(self.opened['session'])[0], self.node)

    def test_worker_responds_before_stdin_closes(self):
        import select
        command = shlex.split(self.ssh.call_args.args[0][-1])
        with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as worker:
            try:
                worker.stdin.write(self.ssh.call_args.kwargs['input'])
                worker.stdin.flush()
                self.assertTrue(select.select([worker.stdout], [], [], 3)[0])
                self.assertIn(b'"entries"', worker.stdout.readline())
            finally:
                if worker.poll() is None:
                    worker.kill()

    def test_write_and_conflict(self):
        self.assertEqual(self.opened['entries'], [{'name':'src','directory':True}])
        self.assertEqual(self.call('list','src')['entries'][0]['name'], 'demo.py')
        before = self.call('read')
        self.assertEqual(before['source'], 'print(1)')
        source = '# 单元测试\nprint("ok")\n'
        saved = self.call('save', source=source, version=before['version'])
        self.assertEqual(self.file.read_text(), source)
        self.assertEqual(self.file.stat().st_mode & 0o777, 0o750)
        self.file.write_text('other change')
        self.assertTrue(self.call('save', source='bad', version=saved['version'])['conflict'])
        self.assertEqual(self.file.read_text(), 'other change')
        self.assertEqual(self.env.active, 'local')

    def test_chat_search_create_and_execute(self):
        (self.folder / '.hidden.py').write_text('print(1)')
        (self.folder / 'link.py').symlink_to(self.file)
        hits = self.call('search', '', query='print(1)')
        self.assertEqual(hits['matches'], ['src/demo.py'])
        created = self.call('create', 'src/test.py', source='print(42)')
        self.assertEqual(self.call('read', 'src/test.py')['version'], created['version'])
        self.assertTrue(self.call('create', 'src/test.py', source='bad')['conflict'])
        self.assertIn('error', self.call('create', '../bad', source='bad'))
        check = self.call('exec', '', argv=[sys.executable, 'src/test.py'])
        self.assertEqual(check['exit'], 0)
        self.assertEqual(check['output'].strip(), '42')
        with self.assertRaises(ValueError):
            self.call('exec', '', argv=[])
        self.folder.rename(self.root / 'renamed')
        self.folder.mkdir()
        self.assertIn('error', self.call('exec', '', argv=[sys.executable, '-V']))

    def test_command_runs_in_bound_root_with_literal_arguments(self):
        version = self.call('read')['version']
        result = self.call('run', version=version, argv=[sys.executable, '-c',
            'import os, sys; print(os.getcwd(), sys.argv[1]); sys.exit(3)', '$HOME; echo hello'])
        self.assertEqual(result['exit'], 3)
        self.assertIn(str(self.folder.resolve()), result['output'])
        self.assertIn('$HOME; echo hello', result['output'])
        self.file.write_text('updated')
        self.assertTrue(self.call('run', version=version, argv=['missing'])['conflict'])

    def test_command_limits_and_validation(self):
        version = self.call('read')['version']
        for argv in ([], 'echo', ['python3', 'bad\nline'], ['abc' * 2000]):
            with self.assertRaises(ValueError):
                self.call('run', version=version, argv=argv)
        result = self.call('run', version=version, argv=[sys.executable, '-c', 'print("X"*40000)'])
        self.assertEqual(result['stopped'], 'output-limit')
        self.assertEqual(len(result['output']), 32768)

    def test_reject_links_and_non_text(self):
        (self.folder/'link').symlink_to(self.root)
        (self.folder/'alias').symlink_to(self.file)
        (self.folder/'binary').write_bytes(b'x\x00y')
        (self.folder/'large').write_bytes(b'x' * 1048577)
        for path in ('../db','link/db','alias','binary','large','/etc/hosts'):
            self.assertIn('error',self.call('read',path),path)

    def test_node_edit_cannot_redirect_write(self):
        before = self.call('read')
        self.env.edit_nodes(dict(action='save', node_revision=1, node_id=self.node,
            config={**self.config,'ssh_target':'other.invalid'}))
        with self.assertRaisesRegex(ValueError,'settings changed'):
            self.call('save', source='wrong', version=before['version'])
        self.assertEqual(self.ssh.call_count,2)

    def test_replaced_root(self):
        self.folder.rename(self.root/'moved')
        self.folder.mkdir()
        self.assertIn('error',self.call('list',''))

    def test_requires_session_and_ssh(self):
        with self.assertRaises(ValueError):
            self.api.request(dict(action='open',node_id='local',root='~'))
        with self.assertRaises(ValueError):
            self.api.request(dict(action='read',session='invalid',path='file'))
