"""Account-bound GitHub.com PR and push review. No global account switches."""
from http.client import HTTPSConnection
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import threading
import time
from urllib.parse import quote

from . import github_transport
from .source_control import Repository

LOGIN = r'[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?'
REPO = LOGIN + r'/[a-zA-Z0-9_.-]{1,100}'


class Refused(Exception):
    """Only fixed error codes are visible in the Web client."""


def require(ok, code='invalid'):
    if not ok:
        raise Refused(code)


def slug(remote):
    match = re.fullmatch(r'(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)('
                         + REPO + r')/?', remote, re.I)
    require(match, 'origin')
    name = match[1].removesuffix('.git')
    require(name.split('/')[1] not in ('', '.', '..'), 'origin')
    return name.lower()


def repository(projects, project):
    repo = Repository(projects.root, projects.get(project))
    def read(*args):
        return (repo.git(*args, optional=True) or b'').decode().strip()
    name = slug(read('config', '--local', '--get', 'remote.origin.url'))
    branch = read('symbolic-ref', '--short', '-q', 'HEAD')
    sha = read('rev-parse', '--verify', 'HEAD')
    require(branch and re.fullmatch('[a-f0-9]{40}', sha), 'branch')
    username = read('config', '--get', 'user.name')
    email = read('config', '--get', 'user.email')
    return dict(project=project, repo=name, branch=branch, sha=sha,
                configuredAuthor=f'{username} <{email}>' if username and email else '',
                author=read('log', '-1', '--format=%an <%ae>', 'HEAD'))


def gh(*args):
    # Ignore ambient account overrides. No shell, URL overrides, or active login fallback.
    env = {k: v for k, v in os.environ.items() if k in (
        'HOME', 'PATH', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SYSTEMROOT',
        'XDG_CONFIG_HOME', 'GH_CONFIG_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR')}
    env['GH_PROMPT_DISABLED'] = '1'
    result = subprocess.run(['gh', 'auth', *args], cwd=Path.home(), env=env,
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, timeout=15)
    require(result.returncode == 0, 'auth')
    return result.stdout.decode().strip()


def discover():
    data = json.loads(gh('status', '--hostname', 'github.com', '--json', 'hosts'))
    return [dict(id='gh:' + item['login'].lower(), login=item['login'], name='GitHub CLI')
            for item in data['hosts'].get('github.com', [])
            if re.fullmatch(LOGIN, item.get('login', '')) and item.get('state') == 'success']


def api(token, path, payload=None):
    connection = HTTPSConnection('api.github.com', timeout=15)
    try:
        headers = {'Authorization': 'Bearer ' + token, 'User-Agent': 'FlagQAI-Workspace',
                   'Content-Type': 'application/json', 'Accept': 'application/vnd.github+json'}
        connection.request('GET' if payload is None else 'POST', path,
                           None if payload is None else json.dumps(payload).encode(), headers)
        response = connection.getresponse()
        require(response.status == (200 if payload is None else 201),
                'auth' if response.status in (401, 403) else 'github')
        return json.loads(response.read(2 * 1024 * 1024))
    finally:
        connection.close()


class GitHub:
    def __init__(self, projects, credentials):
        self.projects = projects
        self.credentials = credentials
        self.pending = {}
        self.lock = threading.Lock()

    def accounts(self):
        # GitHub PATs are opt-in system records. Resolve the expected login from
        # the account name and never use arbitrary environment references.
        rows = self.credentials.request({})['vault']['accounts']
        return [dict(id='pat:' + a['id'], login=a['name'], name='PAT') for a in rows
                if a['platform'] == 'GitHub' and a['category'] == 'git'
                and a['auth'] == 'GitHub PAT' and re.fullmatch(LOGIN, a['name'])
                and any(f['key'] == 'token' and f['saved'] and f['secret'] for f in a['fields'])]

    def identity(self, identity):
        require(isinstance(identity, str), 'auth')
        if identity.startswith('gh:'):
            login = identity[3:]
            require(re.fullmatch(LOGIN, login), 'auth')
            token = gh('token', '--hostname', 'github.com', '--user', login)
        else:
            account = next((a for a in self.accounts() if a['id'] == identity), None)
            require(account, 'auth')
            login = account['login']
            token = self.credentials.github_token(identity[4:], login)
        require(token and re.fullmatch('[a-zA-Z0-9_]+', token), 'auth')
        user = api(token, '/user')
        require(user['login'].lower() == login.lower(), 'mismatch')
        return login, user['id'], token

    def verify(self, data):
        current = repository(self.projects, data['project'])
        require(current == data.get('context'), 'changed')
        repo, head = current['repo'], current['branch']
        base, title, body = data.get('base'), data.get('title'), data.get('body')
        require(isinstance(base, str) and re.fullmatch(r'[a-zA-Z0-9_][a-zA-Z0-9_./-]{0,199}', base)
                and '..' not in base and head != base and '..' not in head
                and isinstance(title, str) and 0 < len(title.strip()) <= 256
                and isinstance(body, str) and len(body) <= 60000)
        login, user, token = self.identity(data.get('identity'))
        prefix = '/repos/' + repo
        remote = api(token, prefix + '/branches/' + quote(head, safe=''))
        require(remote['name'] == head and remote['commit']['sha'] == current['sha'], 'unpublished')
        return login, user, token, prefix + '/pulls', dict(title=title, body=body, head=head,
                                                           base=base, draft=True)

    def transport(self, data):
        identity = data.get('identity')
        require(isinstance(identity, str), 'auth')
        fingerprint = data.get('fingerprint')
        if not fingerprint:
            return self.identity(identity)
        require(isinstance(fingerprint, str) and re.fullmatch(r'SHA256:[A-Za-z0-9+/]{43}', fingerprint), 'ssh')
        if identity.startswith(('gh:', 'ssh:')):
            login = identity.split(':', 1)[1]
        else:
            login = next((a['login'] for a in self.accounts() if a['id'] == identity), '')
        require(re.fullmatch(LOGIN, login), 'auth')
        try:
            github_transport.check_ssh(fingerprint, login)
        except Exception:
            raise Refused('ssh') from None
        return login, (login.lower(), fingerprint), None

    def browse(self, data):
        current = repository(self.projects, data['project'])
        require(current == data.get('context'), 'changed')
        kind = data.get('kind')
        routes = {'PR': ('pulls', 'pull'), 'CI': ('actions/runs', 'actions/runs'),
                  'Issues': ('issues', 'issues'), 'Releases': ('releases', 'releases/tag')}
        require(kind in routes)
        _, _, token = self.identity(data.get('identity'))
        endpoint, page = routes[kind]
        repo = current['repo']
        result = api(token, '/repos/' + repo + '/' + endpoint + '?per_page=20')
        entries = result['workflow_runs'] if kind == 'CI' else result
        links = []
        for item in entries:
            if kind == 'Issues' and 'pull_request' in item:
                continue
            if kind == 'CI':
                name = str(item.get('name')) + ' · ' + str(item.get('conclusion') or item.get('status'))
                key = str(item['id'])
            elif kind == 'Releases':
                key = item['tag_name']
                name = item.get('name') or key
            else:
                key = str(item['number'])
                name = '#' + key + ' ' + item['title']
            if key not in ('', '.', '..'):
                links.append(dict(label=name[:200], url='https://github.com/' + repo + '/' + page + '/' + quote(key, safe='')))
        return {'links': links}

    def request(self, data):
        require(isinstance(data, dict))
        action = data.get('action')
        if action == 'context':
            return repository(self.projects, data['project'])
        if action == 'accounts':
            return {'accounts': self.accounts()}
        if action == 'discover':
            return {'accounts': discover()}
        if action == 'keys':
            return {'keys': list(github_transport.public_keys())}
        if action == 'check':
            return {'login': self.transport(data)[0]}
        if action == 'browse':
            return self.browse(data)
        if action in ('review', 'reviewPush'):
            if action == 'reviewPush':
                current = repository(self.projects, data['project'])
                require(current == data.get('context'), 'changed')
                require(re.fullmatch(r'[a-zA-Z0-9_][a-zA-Z0-9_./-]{0,199}', current['branch']))
                login, user, _ = self.transport(data)
            else:
                login, user, _, _, _ = self.verify(data)
            nonce = secrets.token_urlsafe(32)
            now = time.monotonic()
            with self.lock:
                self.pending = {k: v for k, v in self.pending.items() if v[0] > now}
                require(len(self.pending) < 32, 'busy')
                self.pending[nonce] = (now + 180, user, data)
            return dict(login=login, ticket=nonce)
        require(action in ('push', 'create'))
        with self.lock:
            pending = self.pending.pop(data.get('ticket'), None)
        require(pending and pending[0] > time.monotonic(), 'expired')
        _, expected, plan = pending
        require((plan['action'] == 'reviewPush') == (action == 'push'), 'expired')
        if action == 'push':
            current = repository(self.projects, plan['project'])
            require(current == plan['context'], 'changed')
            login, user, token = self.transport(plan)
            require(user == expected, 'mismatch')
            try:
                github_transport.publish(self.projects, current, login, token, plan.get('fingerprint'))
            except Exception:
                raise Refused('push') from None
            return dict(login=login)
        login, user, token, path, payload = self.verify(plan)
        require(user == expected, 'mismatch')
        try:
            result = api(token, path, payload)
            number = result['number']
            require(type(number) is int and number > 0 and result['user']['id'] == user)
        except Exception:
            # Never retry an uncertain write, even under the same identity.
            raise Refused('uncertain') from None
        return dict(number=number, login=login, repo=plan['context']['repo'], identity=plan['identity'])
