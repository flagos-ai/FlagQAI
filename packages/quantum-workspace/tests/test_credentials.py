"""Test against an isolated in-memory keychain. No real provider or OS secrets."""
from copy import deepcopy
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from uuid import uuid4
from test_bridge import ScriptedCPU, WorkspaceSettings, SQLiteJobStore, QuantumWorkspaceService
from workspace_server.http import create_server
import flagqai_store as store


class Keys:
    def __init__(self):
        self.entries = {}

    def get_password(self, service, name):
        return self.entries.get((service, name))

    def set_password(self, service, name, value):
        self.entries[service, name] = value


class CredentialTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.keys = Keys()
        self.store = store.CredentialStore(self.root / 'jobs', lambda: self.keys)
        self.account = dict(id=str(uuid4()), name='Demo', platform='Lab', category='quantum',
                            endpoint='', auth='Bearer', notes='', primary=True, expires='',
                            fields=[dict(key='token', value='sample-not-real', secret=True,
                                         required=True, env='')])
        self.payload = dict(revision='', vault=dict(accounts=[self.account], templates=[]))

    def test_encrypted_restart_redaction_and_conflict(self):
        first = self.store.request(deepcopy(self.payload))
        self.assertNotIn('sample-not-real', json.dumps(first))
        self.assertNotIn(b'sample-not-real', self.store.path.read_bytes())
        reopened = store.CredentialStore(self.root / 'jobs', lambda: self.keys)
        self.assertEqual(first, reopened.request({}))
        with self.assertRaises(store.Conflict):
            reopened.request(self.payload)
        first['vault']['accounts'][0]['notes'] = 'Updated'
        second = reopened.request(first)
        self.assertEqual(reopened._field('Demo', 'token'), 'sample-not-real')
        second['vault']['accounts'][0]['fields'][0].update(saved=False, value='replacement')
        third = reopened.request(second)
        self.assertEqual(reopened._field('Demo', 'token'), 'replacement')
        third['vault']['accounts'].clear()
        self.assertEqual(reopened.request(third)['vault'], store.EMPTY)

    def test_saved_values_cannot_be_reassigned_or_copied_to_templates(self):
        snapshot = self.store.request(self.payload)
        for change in ('account', 'key', 'template'):
            bad = deepcopy(snapshot)
            a = bad['vault']['accounts'][0]
            if change == 'account':
                a['id'] = str(uuid4())
            if change == 'key':
                a['fields'][0]['key'] = 'other'
            if change == 'template':
                bad['vault']['templates'].append(bad['vault']['accounts'].pop())
            with self.assertRaises(ValueError):
                self.store.request(bad)
        self.assertEqual(self.store.request({}), snapshot)

    def test_environment_is_resolved_by_local_caller_only(self):
        self.account['fields'][0].update(value='', env='FQ_SAMPLE_TOKEN')
        with patch.dict(os.environ, FQ_SAMPLE_TOKEN='sample-secret'):
            result = self.store.request(self.payload)
            self.assertNotIn('sample-secret', json.dumps(result))
            self.assertEqual(self.store._field('Demo', 'token'), 'sample-secret')
        with patch.object(sys.stdin, 'isatty', return_value=False):
            with self.assertRaises(PermissionError):
                store.get('Demo', 'token')

    def test_cli_lists_metadata_and_python_grant_is_per_call(self):
        from io import StringIO
        self.store.request(self.payload)
        with (patch.object(store, 'local_store', return_value=self.store),
              patch('sys.stdin') as stdin, patch('sys.stderr') as stderr):
            stdin.isatty.return_value = stderr.isatty.return_value = True
            stdin.readline.side_effect = ['y\n', 'n\n']
            self.assertEqual(store.get('Demo', 'token'), 'sample-not-real')
            with self.assertRaises(PermissionError):
                store.get('Demo', 'token')
            self.assertNotIn('sample-not-real', str(stderr.write.call_args_list))
        with patch.dict(os.environ, FQ_DATABASE_PATH=str(self.root / 'jobs')):
            with patch('sys.stdout', new_callable=StringIO) as output:
                store.list_accounts(self.store)
                self.assertEqual(output.getvalue(), 'Lab\tDemo\n')

    def test_github_only_reads_matching_literal_unexpired_pat(self):
        self.account.update(platform='GitHub', category='git', auth='GitHub PAT')
        identity = self.account['id']
        snapshot = self.store.request(self.payload)
        self.assertEqual(self.store.github_token(identity, 'Demo'), 'sample-not-real')
        self.assertIsNone(self.store.github_token(identity, 'other'))
        self.assertIsNone(self.store.github_token('different', 'Demo'))
        snapshot['vault']['accounts'][0]['expires'] = '2020-01-01'
        snapshot = self.store.request(snapshot)
        self.assertIsNone(self.store.github_token(identity, 'Demo'))
        account = snapshot['vault']['accounts'][0]
        account['expires'] = ''
        account['fields'][0].update(saved=False, value='', env='EXAMPLE_GH_KEY')
        self.store.request(snapshot)
        with patch.dict(os.environ, EXAMPLE_GH_KEY='must-not-resolve'):
            self.assertFalse(self.store.github_token(identity, 'Demo'))

    def test_http_origin_and_fail_closed(self):
        settings = WorkspaceSettings(self.root, self.root / 'db', port=0, agent_cwd=self.root)
        jobs = SQLiteJobStore(settings.database_path)
        jobs.initialize()
        service = QuantumWorkspaceService(jobs, ScriptedCPU())
        self.addCleanup(service.close)
        with patch('workspace_server.http.CredentialStore', return_value=self.store):
            server = create_server(settings, service)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f'http://127.0.0.1:{server.server_port}'
        def send(origin, marker='credentials'):
            req = Request(base + '/api/credentials', data=json.dumps(self.payload).encode(),
                          headers={'Origin': origin, 'Content-Type': 'application/json',
                                   'X-FlagQAI-Workspace': marker})
            with urlopen(req, timeout=5) as response:
                return response.read()
        for origin, marker in [('https://example.org', 'credentials'), (base, '')]:
            with self.assertRaises(HTTPError) as error:
                send(origin, marker)
            self.assertEqual(error.exception.code, 403)
        self.assertNotIn(b'sample-not-real', send(base))
        with patch.object(self.keys, 'get_password', side_effect=RuntimeError('sensitive detail')):
            with self.assertRaises(HTTPError) as error:
                send(base)
            self.assertEqual(error.exception.code, 503)
            self.assertNotIn(b'sensitive detail', error.exception.read())
