"""Actual subprocess execution; no model calls and no quantum provider dependency."""
import json
import hashlib
from pathlib import Path
import sys
import subprocess
import tempfile
import threading
import time
import unittest
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from test_bridge import SOURCE, ScriptedCPU
from unittest.mock import patch
from workspace_server.config import WorkspaceSettings
from workspace_server.python_runs import PythonRuns
from workspace_server.job_store import SQLiteJobStore
from workspace_server.service import QuantumWorkspaceService
from workspace_server.http import create_server
from workspace_server.bridge import WorkspaceBridge, BridgeConflict

class PythonRunCase(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();root=Path(self.temp.name)
        self.settings=WorkspaceSettings(root,root/'jobs.sqlite3',port=0,agent_cwd=root,compute_transport='local',local_python=sys.executable)
        store=SQLiteJobStore(self.settings.database_path);store.initialize()
        self.quantum=QuantumWorkspaceService(store,ScriptedCPU())
        self.runs=PythonRuns(self.settings,self.quantum)
    def tearDown(self):
        self.runs.close();self.quantum.close();self.temp.cleanup()
    def wait(self, run_id):
        # A cold PyTorch import on shared CI can exceed the former six-second
        # bound. Wait for the actual terminal state, with a bounded deadline.
        deadline = time.monotonic() + 45
        while time.monotonic() < deadline:
            result=self.runs.get(run_id)
            if result['status'] not in ('queued','running'):return result
            time.sleep(.05)
        self.fail('Python task did not settle: ' + run_id)


class PythonTests(PythonRunCase):
    def test_repair_requires_isolation_before_submission(self):
        with patch.object(self.runs.pool, 'submit') as submit:
            with self.assertRaisesRegex(ValueError, 'isolated local'):
                self.runs.submit({'source': 'print(42)'}, isolated=True)
            submit.assert_not_called()

    def test_phase_reader_ignores_symlinks_and_oversized_progress_files(self):
        for setup in (
            "Path('.synthesis-stage.json').write_text('{\"phase\":\"computing\"}' + ' ' * 300)",
            "target = Path(folder) / 'outside.json'\ntarget.write_text('{\"phase\":\"computing\"}')\nPath('.synthesis-stage.json').symlink_to(target)",
        ):
            with self.subTest(setup=setup):
                source = "from pathlib import Path\nimport tempfile, time\nwith tempfile.TemporaryDirectory() as folder:\n" + ''.join('    ' + line + '\n' for line in setup.splitlines()) + "    time.sleep(.3)\nprint('completed')\n"
                run = self.wait(self.runs.submit({'source': source})['id'])
                self.assertEqual(run['status'], 'completed', run)
                self.assertNotIn('phase', run)

    def test_deep_source_tree_does_not_report_a_false_collection_failure(self):
        source = "from pathlib import Path\np = Path('/'.join(['nested'] * 12))\np.mkdir(parents=True)\n(p / 'module.py').write_text('value = 1')\nprint('completed without saving a circuit')"
        run = self.wait(self.runs.submit({'source': source})['id'])
        self.assertEqual(run['status'], 'completed', run)
        self.assertEqual(run['collection_status'], 'completed', run)
        self.assertEqual(run['collection_errors'], [])
        self.assertEqual(run['experiments'], [])

    def test_deep_artifact_collection_remains_bounded_and_rejects_symlinks(self):
        from workspace_server.python_worker import collect_experiments, FQX_LIMITS
        root = Path(self.temp.name) / 'artifacts'
        nested = root.joinpath(*(['nested'] * 12))
        nested.mkdir(parents=True)
        (nested / 'saved.fqx').write_bytes(b'archive')
        (nested / 'linked.fqx').symlink_to(nested / 'saved.fqx')
        messages = []
        collect_experiments(root, messages.append)
        self.assertEqual(len([m for m in messages if m['type'] == 'fqx-end']), 1)
        errors = [m for m in messages if m['type'] == 'artifact-error']
        self.assertEqual(len(errors), 1)
        self.assertTrue(errors[0]['name'].endswith('linked.fqx'))
        nested.joinpath(*(['deeper'] * FQX_LIMITS['directory_depth'])).mkdir(parents=True)
        messages.clear()
        collect_experiments(root, messages.append)
        self.assertTrue(any('depth exceeds' in m.get('message', '') for m in messages))

    def test_real_stdout_is_live_and_source_snapshot_stays_immutable(self):
        source='import time\nprint("first output", flush=True)\ntime.sleep(.4)\nprint("中文 output")'
        run=self.runs.submit({'source':source,'name':'Live output'})
        for _ in range(100):
            current=self.runs.get(run['id'])
            if current['logs']:break
            time.sleep(.01)
        self.assertEqual(current['status'],'running')
        self.assertIn('first output',''.join(log['text'] for log in current['logs']))
        result=self.wait(run['id'])
        self.assertEqual(result['status'],'completed',result)
        self.assertEqual(result['source'],source)
        self.assertIn('中文 output',''.join(log['text'] for log in result['logs']))
        self.assertFalse(Path(result['runtime']['cwd']).exists())
    def test_traceback_exit_code_and_syntax_diagnostics_are_real(self):
        diagnostic=self.runs.validate('def broken(:\n pass')
        self.assertEqual(diagnostic['line'],1)
        result=self.wait(self.runs.submit({'source':'print("before")\nraise ValueError("actual failure")'})['id'])
        self.assertEqual(result['status'],'failed')
        self.assertEqual(result['exit_code'],1)
        error=''.join(log['text'] for log in result['logs'] if log['stream']=='stderr')
        self.assertIn('main.py", line 2',error);self.assertIn('actual failure',error)
    def test_cancel_terminates_worker_and_bounds_output(self):
        run=self.runs.submit({'source':'import time\nprint("x"*90000,flush=True)\ntime.sleep(30)'})
        for _ in range(100):
            current=self.runs.get(run['id'])
            if current.get('truncated'):break
            time.sleep(.02)
        self.assertTrue(current.get('truncated'))
        self.runs.cancel(run['id'])
        result=self.wait(run['id']);self.assertEqual(result['status'],'cancelled',result)
        self.assertLessEqual(sum(len(log['text']) for log in result['logs']),65536)
    def test_published_artifact_enters_existing_quantum_results_without_reexecution(self):
        compiled=ScriptedCPU().execute({})
        run={'id':'test','name':'Python Bell','source':'print(42)','elapsed_seconds':.1}
        result=self.runs.publish(run,{'name':'Bell','source':SOURCE,'compiled':compiled,'counts':{'00':512,'11':512}})
        self.assertEqual(result['program']['source'],SOURCE)
        job=self.quantum.get_job(result['job']['id'])
        self.assertEqual(job['result']['counts'],{'00':512,'11':512})
        self.assertEqual(job['origin']['source'],'print(42)')
        self.assertEqual(result['program']['origin']['language'],'python')
        self.assertEqual(self.quantum.adapter.calls,[])
    def test_native_python_operations_are_revision_bound_and_retry_safe(self):
        bridge=WorkspaceBridge(self.settings,self.quantum,self.runs)
        identity={'client':'python-client','session':'native-session'}
        bridge.publish({**identity,'name':'Python','source':'print(42)','language':'python','page':'model','turnSeq':7})
        def act(operation,key,**values):
            return bridge.act({**identity,'operation':operation,'request_id':key,**values})
        shared=act('model.share','share',expected_hash=act('status','status')['source_hash'])['file']
        self.assertTrue(shared['id'].endswith('.py'))
        with self.assertRaises(BridgeConflict): act('python.run','stale',model_id=shared['id'],expected_revision='stale')
        result=act('python.run','run',model_id=shared['id'],expected_revision=shared['revision'])
        repeated=act('python.run','run',model_id=shared['id'],expected_revision=shared['revision'])
        self.assertEqual(result['python_run']['id'],repeated['python_run']['id'])
        run=self.wait(result['python_run']['id']);self.assertEqual(run['status'],'completed')
        self.assertEqual(act('python.read','read',run_id=run['id'])['source'],'print(42)')
        self.assertTrue(all(event['turn_seq']==7 for event in bridge.events('python-client','native-session',0)))
    def test_invalid_artifacts_never_create_successful_quantum_jobs(self):
        with self.assertRaises(ValueError):
            self.runs.publish({'id':'bad','name':'Bad'}, {'source':SOURCE,'compiled':ScriptedCPU().execute({}),'counts':{'00':1},'statevector':[['invalid',0]]})
        self.assertEqual(self.quantum.list_jobs(),[])
    def test_http_requires_same_origin_and_returns_scoped_run_resources(self):
        server=create_server(self.settings,self.quantum)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        url='http://127.0.0.1:%s/api/python/runs'%server.server_port
        def submit(origin=None):
            headers={'Content-Type':'application/json'}
            if origin:headers['Origin']=origin
            return urlopen(Request(url,data=json.dumps({'source':'print(42)'}).encode(),headers=headers))
        try:
            with self.assertRaises(HTTPError) as error:submit('https://example.com')
            self.assertEqual(error.exception.code,403)
            with submit() as response:run=json.load(response)
            self.assertEqual(run['source'],'print(42)')
        finally:server.shutdown();server.server_close()


try:
    import flagquantum as fq
    HAS_FQX = callable(getattr(fq, 'save', None))
except ImportError:
    HAS_FQX = False


@unittest.skipUnless(HAS_FQX, 'Requires FlagQuantum save/load')
class PythonFQXTests(PythonRunCase):
    def test_wide_previews_use_saved_wires_without_running_a_simulator(self):
        source = """import flagquantum as fq
import flagquantum_web as web

circuit = fq.Circuit(256).h(255)
fq.save("wide.fqx", fq.compile(circuit))
web.publish(circuit, name="Wide preview")
"""
        run = self.wait(self.runs.submit({'source': source})['id'])
        self.assertEqual(run['status'], 'completed', run)
        self.assertEqual(run['collection_status'], 'completed', run)
        self.assertEqual(len(run['experiments']), 1)
        archived = self.runs.experiments.get(run['experiments'][0]['id'])['program']
        preview = run['artifact']['program']
        for record in (archived, preview):
            self.assertEqual(record['compiled']['qubits'], 256)
            self.assertEqual(record['compiled']['instructions'][0]['wires'], [255])
        self.assertFalse(archived['experiment']['has_result'])
        self.assertNotIn('job', run['artifact'])
        self.assertEqual(self.quantum.adapter.calls, [])
        with self.assertRaisesRegex(ValueError, '256 qubits'):
            self.runs.publish(run, {'source': preview['source'],
                                    'compiled': {**preview['compiled'], 'qubits': 257}})

    def test_wider_previews_still_reject_out_of_bounds_archives_and_publication(self):
        source = """import flagquantum as fq
import flagquantum_web as web

circuit = fq.Circuit(257).h(256)
fq.save("too-wide.fqx", fq.compile(circuit))
web.publish(circuit, name="Too wide")
"""
        run = self.wait(self.runs.submit({'source': source})['id'])
        self.assertEqual(run['status'], 'failed', run)
        self.assertEqual(run['experiments'], [])
        self.assertIn('256 qubits', ''.join(row['text'] for row in run['logs']))
        self.assertIn('256 qubits', str(run['collection_errors']))
        self.assertNotIn('artifact', run)
        self.assertEqual(self.quantum.adapter.calls, [])

    SOURCE = """import flagquantum as fq
circuit = fq.Circuit(2).h(0).cx(0, 1)
result = fq.run(circuit, outputs=fq.counts(), options=fq.ExecutionOptions(shots=128, seed=42))
fq.save('bell.fqx', result.plan, result=result)
print('saved', result.counts, flush=True)
"""

    def test_sdk_inspection_uses_bound_runtime_without_creating_runs(self):
        bridge = WorkspaceBridge(self.settings, self.quantum, self.runs)
        identity = {'client': 'sdk-client', 'session': 'sdk-session'}
        bridge.publish({**identity, 'source': 'draft = 42', 'page': 'model', 'name': 'Draft'})
        status = bridge.act({**identity, 'operation': 'status'})
        self.assertEqual(status['python_environment']['python'], sys.executable)
        self.assertNotIn('source', status)
        with patch.object(self.runs, 'submit', side_effect=AssertionError('must not submit')):
            report = bridge.act({**identity, 'operation': 'sdk.inspect', 'source': 'raise AssertionError()'})
        self.assertEqual(report['sdk_version'], fq.__version__)
        self.assertEqual(report['environment']['python'], sys.executable)
        self.assertIn('fq.run', report['apis'])
        for name in ('Module', 'RuntimePolicy', 'train'):
            if hasattr(fq, name):
                self.assertIn('fq.' + name, report['apis'])
        self.assertEqual(self.runs.store.list(), [])
        self.assertEqual(bridge.events(identity['client'], identity['session'], 0), [])
        with self.assertRaises(BridgeConflict):
            bridge.act({**identity, 'session': 'other', 'operation': 'sdk.inspect'})
        for output in ('not JSON', 'x' * 65537):
            with patch.object(self.runs, 'command', return_value=[sys.executable, '-c', 'print(' + repr(output) + ')']):
                with self.assertRaisesRegex(ValueError, 'no experiment was submitted'):
                    self.runs.inspect_sdk()

    def test_native_http_python_fqx_workflow_keeps_each_execution_identity(self):
        """Run the real command/HTTP/SDK chain twice, reusing one filename."""
        server = create_server(self.settings, self.quantum)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        identity = {'client': 'acceptance-client', 'session': 'acceptance-session'}
        adapter = Path(__file__).resolve().parents[1] / 'workbench.py'
        base = 'http://127.0.0.1:%d' % server.server_port
        def request(path, data=None):
            body = None if data is None else json.dumps(data).encode()
            with urlopen(Request(base + path, data=body, headers={'Content-Type': 'application/json'}), timeout=10) as response:
                return json.load(response)
        sequence = 0
        def command(operation, *args, key=None, succeeds=True):
            nonlocal sequence
            sequence += 1
            result = subprocess.run([sys.executable, str(adapter), '--port', str(server.server_port),
                '--client', identity['client'], '--session', identity['session'],
                '--request-id', key or 'action-%d' % sequence, operation, *args],
                capture_output=True, text=True, timeout=15)
            self.assertEqual(result.returncode, 0 if succeeds else 1, result.stdout + result.stderr)
            return json.loads(result.stdout).get('result')
        records = []
        try:
            for index, source in enumerate([self.SOURCE, self.SOURCE.replace('result = fq.run', 'circuit.x(1)\nresult = fq.run')]):
                request('/api/workspace/context', {**identity, 'source': source, 'name': 'Acceptance', 'language': 'python', 'page': 'model', 'dirty': True})
                status = command('status')
                shared = command('model.share', '--expected-hash', status['source_hash'])['file']
                model = command('model.read', '--model-id', shared['id'])
                command('python.run', '--model-id', model['id'], '--revision', 'obsolete', succeeds=False)
                args = ('--model-id', model['id'], '--revision', model['revision'])
                started = command('python.run', *args, key='run-%d' % index)['python_run']
                self.assertEqual(command('python.run', *args, key='run-%d' % index)['python_run']['id'], started['id'])
                deadline = time.monotonic() + 20
                while True:
                    run = command('python.read', '--run-id', started['id'])
                    if run['status'] not in ('queued', 'running'): break
                    if time.monotonic() > deadline: self.fail('Native Python run did not settle')
                    time.sleep(.05)
                self.assertEqual(run['status'], 'completed', run)
                self.assertEqual(run['collection_status'], 'completed', run)
                self.assertEqual(len(run['experiments']), 1)
                reference = run['experiments'][0]
                self.assertEqual(reference['filename'], 'bell.fqx')
                artifact = command('experiment.read', '--experiment-id', reference['id'])
                origin = artifact['program']['origin']
                self.assertEqual((origin['run_id'], origin['source'], origin['source_hash']),
                    (run['id'], source, hashlib.sha256(source.encode()).hexdigest()))
                self.assertEqual(artifact['program']['experiment']['sha256'], reference['sha256'])
                job = command('job.read', '--job-id', artifact['job']['id'])
                self.assertEqual(set(job['result']['counts']), {'00', '11'} if index == 0 else {'01', '10'})
                self.assertEqual(sum(job['result']['counts'].values()), 128)
                focused = command('focus', '--page', 'program', '--program-id', artifact['program']['id'])
                self.assertEqual(focused['program_id'], artifact['program']['id'])
                records.append(artifact)
            self.assertNotEqual(records[0]['program']['id'], records[1]['program']['id'])
            self.assertEqual(command('experiment.read', '--experiment-id', records[0]['program']['id']), records[0])
            self.assertEqual(self.quantum.adapter.calls, [])
        finally:
            server.shutdown()
            server.server_close()

    def test_collects_multiple_real_sdk_files_and_links_the_exact_python_snapshot(self):
        source = self.SOURCE + "from pathlib import Path\nPath('nested').mkdir()\nfq.save('nested/circuit.fqx', circuit)\n"
        run = self.wait(self.runs.submit({'source': source})['id'])
        self.assertEqual(run['status'], 'completed', run)
        self.assertEqual(run['collection_status'], 'completed', run)
        self.assertEqual(run['runtime']['sdk_version'], fq.__version__)
        self.assertTrue(run['runtime']['save_load_supported'])
        self.assertEqual({ref['filename'] for ref in run['experiments']}, {'bell.fqx', 'nested/circuit.fqx'})
        self.assertEqual(sum(ref['has_result'] for ref in run['experiments']), 1)
        for ref in run['experiments']:
            record = self.runs.experiments.get(ref['id'])
            self.assertEqual(record['program']['origin']['source'], source)
            self.assertEqual(record['program']['origin']['run_id'], run['id'])
            self.assertEqual(record['program']['origin']['source_hash'], run['source_hash'])
            self.assertEqual(record['program']['experiment']['sha256'], ref['sha256'])
        self.assertEqual(self.quantum.adapter.calls, [])
        self.assertFalse(Path(run['runtime']['cwd']).exists())

    def test_native_reader_resolves_collected_experiments_and_their_jobs(self):
        run = self.wait(self.runs.submit({'source': self.SOURCE})['id'])
        bridge = WorkspaceBridge(self.settings, self.quantum, self.runs)
        identity = {'client': 'collected-client', 'session': 'collected-session'}
        bridge.publish({**identity, 'name': 'Python', 'source': self.SOURCE, 'language': 'python', 'page': 'model'})
        reference = run['experiments'][0]
        record = bridge.act({**identity, 'operation': 'experiment.read', 'experiment_id': reference['id']})
        self.assertEqual(record['program']['origin']['run_id'], run['id'])
        job = bridge.act({**identity, 'operation': 'job.read', 'job_id': reference['id']})
        self.assertEqual(sum(job['result']['counts'].values()), 128)

    def test_same_filename_in_a_new_run_cannot_reuse_an_old_result(self):
        first = self.wait(self.runs.submit({'source': self.SOURCE})['id'])
        changed = self.SOURCE.replace("result = fq.run", "circuit.x(1)\nresult = fq.run")
        second = self.wait(self.runs.submit({'source': changed})['id'])
        self.assertEqual(second['status'], 'completed', second)
        a, b = first['experiments'][0]['id'], second['experiments'][0]['id']
        self.assertNotEqual(a, b)
        self.assertNotEqual(first['source_hash'], second['source_hash'])
        self.assertEqual(set(self.runs.experiments.get(a)['job']['result']['counts']), {'00', '11'})
        self.assertEqual(set(self.runs.experiments.get(b)['job']['result']['counts']), {'01', '10'})
        self.assertEqual(self.runs.get(first['id'])['source'], self.SOURCE)

    def test_corrupt_file_is_a_collection_error_and_does_not_fail_successful_python(self):
        source = self.SOURCE + "from pathlib import Path\nPath('broken.fqx').write_bytes(b'not an experiment')\n"
        run = self.wait(self.runs.submit({'source': source})['id'])
        self.assertEqual(run['status'], 'completed', run)
        self.assertEqual(run['exit_code'], 0)
        self.assertEqual(run['collection_status'], 'partial')
        self.assertEqual(len(run['experiments']), 1)
        self.assertEqual(run['collection_errors'][0]['filename'], 'broken.fqx')
        failed_file = self.runs.collection_file(run['id'], run['collection_errors'][0]['file_id'])
        self.assertEqual(failed_file.read_bytes(), b'not an experiment')
        with self.assertRaises(FileNotFoundError): self.runs.collection_file('other-run', run['collection_errors'][0]['file_id'])
        server = create_server(self.settings, self.quantum)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            path = '/api/python/runs/' + run['id'] + '/files/' + run['collection_errors'][0]['file_id']
            with urlopen('http://127.0.0.1:%d%s' % (server.server_port, path), timeout=5) as response:
                self.assertEqual(response.read(), b'not an experiment')
        finally:
            server.shutdown()
            server.server_close()

    def test_failed_script_retains_complete_outputs_with_failed_execution_origin(self):
        run = self.wait(self.runs.submit({'source': self.SOURCE + "raise ValueError('failure after save')\n"})['id'])
        self.assertEqual(run['status'], 'failed', run)
        self.assertEqual(run['exit_code'], 1)
        self.assertEqual(run['collection_status'], 'completed')
        record = self.runs.experiments.get(run['experiments'][0]['id'])
        self.assertEqual(record['program']['origin']['execution_status'], 'failed')
        self.assertEqual(record['program']['experiment']['python_run']['execution_status'], 'failed')

    def test_no_terminal_status_is_published_while_collection_is_in_progress(self):
        from unittest.mock import patch
        entered, release = threading.Event(), threading.Event()
        original = self.runs.experiments.import_file
        def delayed(*args, **kwargs):
            entered.set()
            if not release.wait(5): raise AssertionError('test did not release importer')
            return original(*args, **kwargs)
        with patch.object(self.runs.experiments, 'import_file', side_effect=delayed):
            run = self.runs.submit({'source': self.SOURCE})
            try:
                self.assertTrue(entered.wait(5))
                current = self.runs.get(run['id'])
                self.assertEqual(current['status'], 'running')
                self.assertEqual(current['execution_status'], 'completed')
                self.assertEqual(current['collection_status'], 'collecting')
            finally:
                release.set()
            settled = self.wait(run['id'])
            self.assertEqual(len(settled['experiments']), 1)

    def test_symlinks_to_previous_or_external_files_are_not_collected(self):
        external = Path(self.temp.name) / 'external.fqx'
        fq.save(external, fq.Circuit(1).h(0))
        source = "from pathlib import Path\nPath('linked.fqx').symlink_to(" + repr(str(external)) + ")\n"
        run = self.wait(self.runs.submit({'source': source})['id'])
        self.assertEqual(run['status'], 'completed', run)
        self.assertEqual(run['experiments'], [])
        self.assertEqual(run['collection_status'], 'failed')
        self.assertTrue(external.exists())

    def test_cancelled_scripts_do_not_collect_files_saved_before_cancellation(self):
        run = self.runs.submit({'source': self.SOURCE + 'import time\ntime.sleep(30)\n'})
        for _ in range(200):
            current = self.runs.get(run['id'])
            if 'saved' in ''.join(item['text'] for item in current['logs']): break
            time.sleep(.02)
        self.runs.cancel(run['id'])
        result = self.wait(run['id'])
        self.assertEqual(result['status'], 'cancelled', result)
        self.assertEqual(result['experiments'], [])
        self.assertEqual(result['collection_status'], 'cancelled')

@unittest.skipUnless(HAS_FQX, 'Requires FlagQuantum synthesis/save/load')
class AutomaticSynthesisCaptureTests(PythonRunCase):
    SOURCE = '''import flagquantum as fq
from flagquantum import synth

def polynomial(x: int, y: int) -> int:
    return x * x + y

program = synth.synthesize(polynomial, inputs={"x": synth.UInt(1), "y": synth.UInt(2)}, max_qubits=16)
'''

    def test_unsaved_product_and_actual_result_are_collected_without_reexecution(self):
        run = self.wait(self.runs.submit({'source': self.SOURCE + "result = fq.run(program)\nprint('ran once')\n"})['id'])
        self.assertEqual(run['status'], 'completed', run)
        self.assertEqual(run['collection_status'], 'completed', run)
        self.assertEqual(len(run['experiments']), 1, run)
        saved = self.runs.experiments.get(run['experiments'][0]['id'])
        self.assertTrue(saved['program']['experiment']['has_result'])
        self.assertEqual(saved['program']['experiment']['python_run']['capture_method'], 'automatic')
        self.assertEqual(saved['program']['origin']['source'], run['source'])
        self.assertEqual(saved['program']['origin']['run_id'], run['id'])
        self.assertEqual(''.join(x['text'] for x in run['logs']).count('ran once'), 1)
        self.assertEqual(self.quantum.adapter.calls, [])

    def test_multiple_products_include_circuit_only_and_survive_script_failure(self):
        source = self.SOURCE + "second = synth.synthesize(polynomial, inputs={'x': synth.UInt(1), 'y': synth.UInt(2)}, objective='depth', max_qubits=16)\nraise ValueError('after synthesis')\n"
        run = self.wait(self.runs.submit({'source': source})['id'])
        self.assertEqual(run['status'], 'failed', run)
        self.assertEqual(run['collection_status'], 'completed', run)
        self.assertEqual(len(run['experiments']), 2, run)
        for file in run['experiments']:
            program = self.runs.experiments.get(file['id'])['program']
            self.assertFalse(program['experiment']['has_result'])
            self.assertEqual(program['origin']['execution_status'], 'failed')

    def test_explicit_save_takes_precedence_without_duplicate_automatic_archive(self):
        source = self.SOURCE + "result = fq.run(program)\nfq.save('chosen.fqx', result.plan, result=result)\n"
        run = self.wait(self.runs.submit({'source': source})['id'])
        self.assertEqual(run['collection_status'], 'completed', run)
        self.assertEqual([item['filename'] for item in run['experiments']], ['chosen.fqx'])
        saved = self.runs.experiments.get(run['experiments'][0]['id'])['program']
        self.assertEqual(saved['experiment']['python_run']['capture_method'], 'explicit')

    def test_explicit_plan_uses_physical_registers_without_inventing_origins(self):
        source = self.SOURCE.replace('max_qubits=16', 'max_qubits=16, topology="line"')
        source += """layout = program.selection.selected.target.layout
import json
print(json.dumps({k: [layout.physical_of(w) for w in v] for k, v in program.registers.items()}))
fq.save('mapped.fqx', program.execution)
"""
        run = self.wait(self.runs.submit({'source': source})['id'])
        self.assertEqual(len(run['experiments']), 1, run)
        compiled = self.runs.experiments.get(run['experiments'][0]['id'])['program']['compiled']
        expected = json.loads(''.join(log['text'] for log in run['logs'] if log['stream'] == 'stdout'))
        self.assertEqual({r['name']: r['wires'] for r in compiled['registers']}, expected)

    def test_registers_require_the_exact_digest_and_disjoint_bounded_wires(self):
        from workspace_server.experiments import captured_registers
        for ports in ({'x': [0, 0]}, {'x': [True]}, {'x': [2]}, {'x': [0], 'y': [0]}, {'x': []}):
            self.assertEqual(captured_registers({'layouts': {'a': ports}}, 'a', 2), [])
        self.assertEqual(captured_registers({'layouts': {'a': {'x': [0]}}}, 'b', 2), [])

    def test_capture_error_does_not_fail_successful_research_code(self):
        source = "from flagquantum import synth\nsynth.Program.execution = property(lambda self: (_ for _ in ()).throw(ValueError('injected capture failure')))\n" + self.SOURCE + "print('research completed')\n"
        run = self.wait(self.runs.submit({'source': source})['id'])
        self.assertEqual(run['status'], 'completed', run)
        self.assertEqual(run['collection_status'], 'failed', run)
        self.assertIn('injected capture failure', str(run['collection_errors']))
        self.assertIn('research completed', str(run['logs']))

    def test_original_qlbm_entry_collects_real_resources_and_result_without_source_edits(self):
        from dataclasses import replace
        repo = Path(__file__).resolve().parents[3]
        entry = 'applications/cfd/qlbm/main.py'
        source = (repo / 'apps/web/public/examples/synthesis-files' / entry).read_text()
        self.assertNotIn('fq.save', source)
        self.runs.settings = replace(self.settings, web_root=repo / 'apps/web/dist')
        phases = []
        put = self.runs.store.put
        def record_phase(value):
            if value.get('phase'): phases.append(value['phase'])
            return put(value)
        self.runs.store.put = record_phase
        run = self.wait(self.runs.submit({'source': source, 'name': entry, 'synthesis_path': entry})['id'])
        self.assertEqual(run['status'], 'completed', run)
        self.assertEqual(run['collection_status'], 'completed', run)
        self.assertEqual(run['source'], source)
        self.assertEqual(len(run['experiments']), 1, run)
        record = self.runs.experiments.get(run['experiments'][0]['id'])
        program = record['program']
        self.assertIn('synthesizing', phases)
        self.assertEqual(program['compiled']['qubits'], 19)
        self.assertEqual(program['compiled']['depth'], 2770)
        self.assertEqual(len(program['compiled']['instructions']), 3316)
        self.assertTrue(program['experiment']['has_result'])
        self.assertEqual(program['experiment']['python_run']['capture_method'], 'automatic')
        self.assertEqual(program['origin']['source'], source)
        self.assertEqual(self.quantum.adapter.calls, [])

    def test_keyword_plan_execution_keeps_sdk_introspection_and_real_result(self):
        source = self.SOURCE + "import inspect, sys\nassert not hasattr(sys, 'monitoring') or sys.getprofile() is None\nfrom pathlib import Path\nassert Path(inspect.getsourcefile(synth.synthesize)).is_file()\nassert synth.synthesize.__module__ == 'flagquantum.services.synthesis'\nresult = fq.run(program_or_plan=program.execution)\n"
        run = self.wait(self.runs.submit({'source': source})['id'])
        self.assertEqual(run['status'], 'completed', run)
        self.assertEqual(run['collection_status'], 'completed', run)
        self.assertEqual(len(run['experiments']), 1, run)
        self.assertTrue(run['experiments'][0]['has_result'])

    def test_deleted_explicit_archive_does_not_discard_automatic_result(self):
        source = self.SOURCE + "from pathlib import Path\nresult = fq.run(program)\nfq.save('chosen.fqx', result.plan, result=result)\nPath('chosen.fqx').unlink()\n"
        run = self.wait(self.runs.submit({'source': source})['id'])
        self.assertEqual(run['collection_status'], 'completed', run)
        self.assertEqual(len(run['experiments']), 1, run)
        saved = self.runs.experiments.get(run['experiments'][0]['id'])['program']
        self.assertEqual(saved['experiment']['python_run']['capture_method'], 'automatic')
        self.assertTrue(saved['experiment']['has_result'])

    def test_preview_limits_reject_oversized_circuits_without_changing_execution_limits(self):
        from workspace_server.preview_limits import validate_preview_size
        validate_preview_size(19, 3316)
        with self.assertRaisesRegex(ValueError, '10000 gates'):
            validate_preview_size(19, 10001)
        with self.assertRaisesRegex(ValueError, '256 qubits'):
            validate_preview_size(257, 1)

    def test_save_outside_task_directory_keeps_automatic_archive_without_false_error(self):
        source = self.SOURCE + "import tempfile\nfrom pathlib import Path\nresult = fq.run(program)\nwith tempfile.TemporaryDirectory() as folder:\n    fq.save(Path(folder) / 'external.fqx', result.plan, result=result)\n"
        run = self.wait(self.runs.submit({'source': source})['id'])
        self.assertEqual(run['status'], 'completed', run)
        self.assertEqual(run['collection_status'], 'completed', run)
        self.assertEqual(len(run['experiments']), 1, run)
        saved = self.runs.experiments.get(run['experiments'][0]['id'])['program']
        self.assertEqual(saved['experiment']['python_run']['capture_method'], 'automatic')
