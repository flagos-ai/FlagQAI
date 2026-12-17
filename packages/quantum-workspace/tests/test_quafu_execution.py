"""No network calls or real credentials. The cloud API is simulated throughout."""
import json
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
import tempfile
from uuid import uuid4
from test_credentials import Keys, store
from workspace_server.quafu_execution import QuafuExecution, QuafuError, client_for

QASM = 'OPENQASM 2.0;\ninclude "qelib1.inc";\nqreg q[2];\ncreg c[2];\nh q[0];\nmeasure q -> c;'
CHIP = dict(name='ChipA', n_qubits=4, status='online', queue=2, kind='real')
KEY = 'qf_ExampleNotReal'


class QuafuTests(TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / 'jobs'
        keys = Keys()
        self.store = store.CredentialStore(self.path, lambda: keys)
        self.account = dict(id=str(uuid4()), name='Lab', platform='QUAFU', category='quantum',
                            endpoint='', auth='API Key', notes='', primary=True, expires='',
                            fields=[dict(key='api_key', value=KEY, secret=True, required=True, env='')])
        self.store.request(dict(revision='', vault=dict(accounts=[self.account], templates=[])))
        self.client = Mock()
        self.client.whoami.return_value = dict(public_id='user1')
        self.client.stats.return_value = dict(quota=dict(real=dict(used=1, hard_limit=4)))
        self.client.devices.return_value = [CHIP, dict(CHIP, name='sim', kind='sim'),
                                            dict(CHIP, name='all-race')]
        self.client.submit.return_value.id = 'job1'
        self.gateway = QuafuExecution(self.store, self.path, lambda key: self.client)
        self.params = dict(account=self.account['id'], owner='user1')
        self.plan = dict(action='review', **self.params, qasm=QASM, shots=1024, device='ChipA')

    def ticket(self):
        return dict(action='submit', ticket=self.gateway.request(self.plan)['ticket'])

    def test_history_and_result_after_restart(self):
        accounts = self.gateway.request(dict(action='accounts'))
        self.assertNotIn(KEY, json.dumps(accounts))
        self.assertEqual(accounts['accounts'][0]['name'], 'Lab')
        data = self.gateway.request(dict(action='connect', account=self.account['id']))
        self.assertEqual([d['name'] for d in data['devices']], ['ChipA'])
        body = self.ticket()
        self.client.submit.assert_not_called()
        self.assertEqual(self.gateway.request(body)['job'], 'job1')
        with self.assertRaisesRegex(QuafuError, 'expired'):
            self.gateway.request(body)
        self.client.submit.assert_called_once()
        self.assertEqual(self.client.submit.call_args.args[0], QASM)
        gateway = QuafuExecution(self.store, self.path, lambda key: self.client)
        self.assertEqual(gateway.history('user1')[0]['job'], 'job1')
        self.assertEqual(gateway.history('other'), [])
        self.assertNotIn(QASM.encode(), Path(gateway.path).read_bytes())
        job = self.client.job.return_value
        job.status.return_value = 'Running'
        request = dict(action='status', job='job1', **self.params)
        self.assertEqual(gateway.request(request)['status'], 'Running')
        job.result.assert_not_called()
        job.status.return_value = 'Finished'
        job.result.return_value = SimpleNamespace(counts={'00': 9}, shots_returned=9, bit_order='c0_rightmost')
        self.assertEqual(gateway.request(request)['counts'], {'00': 9})
        job.result.return_value.shots_returned = 10
        with self.assertRaisesRegex(QuafuError, 'result'):
            gateway.request(request)

    def test_recheck_and_refuse(self):
        for change in [dict(device='sim'), dict(device='all-race'), dict(owner='other'),
                       dict(shots=1), dict(qasm=QASM.replace('qreg q[2]', 'qreg q[99]')),
                       dict(qasm='print(1)'), dict(account=None)]:
            with self.assertRaises(QuafuError):
                self.gateway.request({**self.plan, **change})
        body = self.ticket()
        with self.assertRaises(QuafuError):
            self.gateway.request(dict(body, shots=8192))
        self.client.stats.return_value['quota']['real']['used'] = 4
        with self.assertRaisesRegex(QuafuError, 'quota'):
            self.gateway.request(body)
        self.client.stats.return_value['quota']['real']['used'] = 1
        body = self.ticket()
        self.client.devices.return_value = [dict(CHIP, status='offline')]
        with self.assertRaisesRegex(QuafuError, 'device'):
            self.gateway.request(body)
        self.client.submit.assert_not_called()

    def test_key_rotation_and_expiry(self):
        body = self.ticket()
        snapshot = self.store.request({})
        account = snapshot['vault']['accounts'][0]
        account['fields'][0].update(value='qf_Replacement', saved=False)
        self.store.request(snapshot)
        with self.assertRaisesRegex(QuafuError, 'changed'):
            self.gateway.request(body)
        snapshot = self.store.request({})
        snapshot['vault']['accounts'][0]['expires'] = '2020-01-01'
        self.store.request(snapshot)
        self.assertEqual(self.store.quafu_accounts(), [])
        self.client.submit.assert_not_called()

    def test_uncertain_submission_consumes_ticket(self):
        body = self.ticket()
        self.client.submit.side_effect = TimeoutError(KEY)
        with self.assertRaisesRegex(QuafuError, '^uncertain$'):
            self.gateway.request(body)
        with self.assertRaisesRegex(QuafuError, 'expired'):
            self.gateway.request(body)
        self.client.submit.assert_called_once()

    def test_pinned_sdk_offline(self):
        from quafu.transport import HTTPTransport, Response
        from urllib.parse import urlsplit
        sent = []

        def offline(method, url, headers, body, *_):
            self.assertEqual(urlsplit(url).netloc, 'quafu.com.cn')
            path = urlsplit(url).path.removeprefix('/api/v1')
            if method == 'POST':
                self.assertEqual(path, '/jobs')
                sent.append(json.loads(body))
            data = {
                '/auth/me': {'user': {'public_id': 'user1'}},
                '/devices': {'devices': [CHIP]},
                '/stats/me': self.client.stats.return_value,
                '/backends/ChipA/metadata': {},
                '/jobs': {'job_id': 'sample', 'n_tasks': 1},
                '/jobs/sample/status': {'status': 'Finished', 'counts': {'total': 1}, 'open': False},
                '/jobs/sample/tasks/0': {'status': 'Finished', 'result': {
                    'counts': {'00': 1024}, 'shots_returned': 1024, 'bit_order': 'c0_rightmost'}},
            }[path]
            return Response(200, {}, json.dumps(data).encode())

        self.gateway.factory = client_for
        with patch.object(HTTPTransport, 'request', side_effect=offline):
            body = self.ticket()
            self.assertFalse(sent)
            self.assertEqual(self.gateway.request(body)['job'], 'sample')
            self.assertEqual(len(sent), 1)
            self.assertEqual(sent[0]['target'], 'ChipA')
            status = self.gateway.request(dict(action='status', job='sample', **self.params))
            self.assertEqual(status['counts'], {'00': 1024})

    def test_unknown_quota_blocks_only_writes_and_expired_ticket_cannot_submit(self):
        with patch('workspace_server.quafu_execution.time.monotonic', return_value=1):
            body = self.ticket()
        with patch('workspace_server.quafu_execution.time.monotonic', return_value=182):
            with self.assertRaisesRegex(QuafuError, 'expired'):
                self.gateway.request(body)
        self.client.stats.side_effect = TimeoutError()
        self.assertIsNone(self.gateway.request(dict(action='connect', **self.params))['quota'])
        with self.assertRaisesRegex(QuafuError, 'quota'):
            self.ticket()
        self.client.job.return_value.status.return_value = 'Queued'
        self.assertEqual(self.gateway.request(dict(action='status', job='abc', **self.params))['status'], 'Queued')
        self.client.submit.assert_not_called()

    def test_workspace_route_rejects_foreign_origin_and_redacts_sdk_errors(self):
        from test_bridge import ScriptedCPU, WorkspaceSettings, SQLiteJobStore, QuantumWorkspaceService
        from workspace_server.http import create_server
        from threading import Thread
        from urllib.request import Request, urlopen
        from urllib.error import HTTPError
        settings = WorkspaceSettings(self.path.parent, self.path, port=0, agent_cwd=self.path.parent)
        jobs = SQLiteJobStore(self.path)
        jobs.initialize()
        service = QuantumWorkspaceService(jobs, ScriptedCPU())
        self.addCleanup(service.close)
        self.client.whoami.side_effect = ValueError(KEY)
        with patch('workspace_server.http.QuafuExecution', return_value=self.gateway):
            server = create_server(settings, service)
        Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f'http://127.0.0.1:{server.server_port}'
        for origin, marker, code in [('https://example.com', 'credentials', 403),
                                     (base, '', 403), (base, 'credentials', 503)]:
            req = Request(base + '/api/quafu', data=json.dumps(self.plan).encode(), headers={
                'Content-Type': 'application/json', 'Origin': origin, 'X-FlagQAI-Workspace': marker})
            with self.assertRaises(HTTPError) as error:
                urlopen(req, timeout=5)
            self.assertEqual(error.exception.code, code)
            self.assertNotIn(KEY.encode(), error.exception.read())
        self.client.whoami.assert_called_once()
