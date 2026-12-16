"""Local Git and fake authenticated API only. No remote operations."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'local'))
from workspace_server import github_identity as gh
from workspace_server.config import WorkspaceSettings
from workspace_server.projects import Projects


class GitHubTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        repo = root / 'demo'
        repo.mkdir()
        self.git = lambda *args: subprocess.run(
            ['git', '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Author',
             '-c', 'user.email=test@example.org', *args], cwd=repo, check=True,
            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        self.git('init', '-b', 'feature/a')
        self.git('remote', 'add', 'origin', 'git@github.com:Lab/Example.git')
        self.git('commit', '--no-gpg-sign', '--allow-empty', '-m', 'Local')
        projects = Projects(WorkspaceSettings(root, root / 'jobs', agent_cwd=root))
        self.project = projects.open('demo')['id']
        self.service = gh.GitHub(projects, Mock())
        self.context = self.service.request(dict(action='context', project=self.project))
        self.plan = dict(action='review', project=self.project, context=self.context,
                         identity='gh:personal', title='Test', body='Review', base='main')
        self.writes = []
        self.login = 'personal'
        self.remote = self.context['sha']
        self.user = 10
        def fake(token, path, payload=None):
            self.assertEqual(token, 'fake_token')
            if path == '/user':
                return dict(login=self.login, id=self.user)
            if path == '/repos/lab/example/branches/feature%2Fa':
                return dict(name='feature/a', commit=dict(sha=self.remote))
            self.assertEqual(path, '/repos/lab/example/pulls')
            self.writes.append(payload)
            return dict(number=12, user=dict(id=10))
        for name, fn in [('api', fake), ('gh', Mock(return_value='fake_token'))]:
            helper = patch.object(gh, name, fn)
            helper.start()
            self.addCleanup(helper.stop)

    def test_pinned_account_branch_and_single_use_draft(self):
        first = self.service.request(self.plan)
        self.assertNotIn('fake_token', str(first))
        self.assertEqual(self.writes, [])
        self.assertIn('Author', self.context['author'])
        gh.gh.assert_called_with('token', '--hostname', 'github.com', '--user', 'personal')
        request = dict(action='create', ticket=first['ticket'], identity='gh:other', title='changed')
        result = self.service.request(request)
        self.assertEqual(result['identity'], 'gh:personal')
        self.assertEqual(self.writes, [dict(title='Test', body='Review', base='main',
                                            head='feature/a', draft=True)])
        with self.assertRaisesRegex(gh.Refused, 'expired'):
            self.service.request(request)

    def test_drift_and_unpublished_head_stop_without_writes(self):
        self.login = 'other'
        with self.assertRaisesRegex(gh.Refused, 'mismatch'):
            self.service.request(self.plan)
        self.login = 'personal'
        ticket = self.service.request(self.plan)['ticket']
        self.user = 11
        with self.assertRaisesRegex(gh.Refused, 'mismatch'):
            self.service.request(dict(action='create', ticket=ticket))
        self.remote = '000'
        with self.assertRaisesRegex(gh.Refused, 'unpublished'):
            self.service.request(self.plan)
        self.git('commit', '--no-gpg-sign', '--allow-empty', '-m', 'Changed')
        with self.assertRaisesRegex(gh.Refused, 'changed'):
            self.service.request(self.plan)
        self.assertFalse(self.writes)

    def test_untrusted_origin_and_unknown_identity(self):
        for value in ('https://github.com.evil.invalid/x/y', 'http://github.com/x/y',
                      'https://token@github.com/o/r', 'git@github.com:x/..'):
            with self.assertRaises(gh.Refused):
                gh.slug(value)
        with self.assertRaises(gh.Refused):
            self.service.identity('gh:--help')

    def test_status_lists_only_authenticated_accounts(self):
        gh.gh.return_value = '{"hosts":{"github.com":[{"login":"one","state":"success"},{"login":"two","state":"error"}]}}'
        self.assertEqual(gh.discover(), [dict(id='gh:one', login='one', name='GitHub CLI')])

    def test_push_is_pinned_and_cannot_reuse_a_pr_ticket(self):
        plan = dict(self.plan, action='reviewPush')
        with patch.object(gh.github_transport, 'publish') as publish:
            ticket = self.service.request(self.plan)['ticket']
            with self.assertRaisesRegex(gh.Refused, 'expired'):
                self.service.request(dict(action='push', ticket=ticket))
            ticket = self.service.request(plan)['ticket']
            publish.assert_not_called()
            self.user = 22
            with self.assertRaisesRegex(gh.Refused, 'mismatch'):
                self.service.request(dict(action='push', ticket=ticket))
            publish.assert_not_called()
            ticket = self.service.request(plan)['ticket']
            data = dict(action='push', ticket=ticket, identity='gh:other')
            self.assertEqual(self.service.request(data), {'login': 'personal'})
            self.assertEqual(publish.call_args.args[1:4], (self.context, 'personal', 'fake_token'))
            with self.assertRaisesRegex(gh.Refused, 'expired'):
                self.service.request(data)

    def test_real_git_push_uses_exact_sha_and_isolated_config(self):
        transport = gh.github_transport
        dest = self.service.projects.root / 'destination.git'
        self.git('init', '--bare', str(dest))
        run = transport.run
        def local(args, cwd, env):
            if 'push' in args:
                self.assertEqual(args[-2], 'https://github.com/lab/example.git')
                self.assertNotIn('fake_token', str(args))
                self.assertEqual(env['GIT_CONFIG_GLOBAL'], gh.os.devnull)
                self.assertNotIn('--force', args)
                args[-2] = str(dest)
                env['GIT_ALLOW_PROTOCOL'] = 'file'
            return run(args, cwd, env)
        with patch.object(transport, 'run', local):
            ticket = self.service.request(dict(self.plan, action='reviewPush'))['ticket']
            self.service.request(dict(action='push', ticket=ticket))
        sha = subprocess.check_output(['git', '--git-dir', str(dest), 'rev-parse', 'refs/heads/feature/a'])
        self.assertEqual(sha.decode().strip(), self.context['sha'])

    def test_agent_reference_is_verified_without_api_tokens(self):
        transport = gh.github_transport
        def local(args, cwd, env):
            if args[0] == 'ssh-add':
                return Mock(stdout=b'ssh-ed25519 YWJj user-comment')
            self.assertEqual(args[-1], 'git@github.com')
            self.assertIn('-oStrictHostKeyChecking=yes', args)
            self.assertIn('-oIdentitiesOnly=yes', args)
            self.assertEqual(Path(args[args.index('-i')+1]).read_bytes(), b'ssh-ed25519 YWJj\n')
            return Mock(returncode=1, stdout=b'', stderr=b"Hi Personal! You've successfully authenticated, but GitHub does not provide shell access.")
        with patch.object(transport, 'run', local):
            key, = self.service.request(dict(action='keys'))['keys']
            self.assertTrue(key.startswith('SHA256:'))
            data = dict(action='check', identity='ssh:personal', fingerprint=key)
            self.assertEqual(self.service.request(data), dict(login='personal'))
            for wrong in (dict(identity='ssh:other'), dict(fingerprint='/some/key')):
                with self.assertRaisesRegex(gh.Refused, 'ssh'):
                    self.service.request({**data, **wrong})
        gh.gh.assert_not_called()

    def test_browse_limits_destinations(self):
        plan = dict(self.plan, action='browse', kind='CI')
        with patch.object(gh, 'api', side_effect=[dict(login='personal', id=10),
                dict(workflow_runs=[dict(id=7, name='unit', conclusion='failure', html_url='https://invalid')])]):
            self.assertEqual(self.service.request(plan)['links'], [
                dict(label='unit · failure', url='https://github.com/lab/example/actions/runs/7')])
        with self.assertRaises(gh.Refused):
            self.service.request(dict(plan, kind='https://invalid'))
