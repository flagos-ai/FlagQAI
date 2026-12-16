"""Remote workspaces are independent from the selected compute environment."""
import base64
import json
import os
from pathlib import Path
import re
import secrets
import shlex
import subprocess
import threading

from .ssh_mux import WorkspaceSSH


class RemoteFiles:
    def __init__(self, environments):
        self.environments = environments
        self.ssh = WorkspaceSSH()
        self.sessions = {}
        self.lock = threading.Lock()
        self.pending = {}
        self.disconnecting = set()
        self.slots = threading.BoundedSemaphore(4)

    @staticmethod
    def exchange(config, request, control_path=None):
        worker = Path(__file__).with_name('remote_file_worker.py').read_bytes()
        if request['action'] in ('metrics', 'git', 'python'):
            worker = Path(__file__).with_name('remote_tools.py').read_bytes() + b'\n' + worker
        code = base64.b64encode(worker).decode()
        driver = "import base64;exec(compile(base64.b64decode('%s'),'<remote-files>','exec'))" % code
        identity = config.get('ssh_identity')
        mux = (['-S', control_path, '-o', 'ControlMaster=auto', '-o', 'ControlPersist=yes',
                '-o', 'ServerAliveInterval=10', '-o', 'ServerAliveCountMax=2']
               if control_path else [])
        command = ['ssh', '-T', *mux, '-p', str(config['ssh_port']),
                   *(['-i', os.path.expanduser(identity)] if identity else []),
                   '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
                   '-o', 'ConnectTimeout=10', '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no',
                   '-o', 'ClearAllForwardings=yes', '--', config['ssh_target'],
                   shlex.quote(config['remote_python']) + ' -I -c ' + shlex.quote(driver)]
        try:
            result = subprocess.run(command, input=json.dumps(request).encode() + b'\n', capture_output=True, timeout=130 if request['action'] == 'exec' else 25)
        except subprocess.TimeoutExpired:
            if request['action'] in ('run', 'exec'):
                raise ValueError('SSH timed out. Check the host before repeating the command.')
            if request['action'] == 'save':
                raise ValueError('SSH timed out. Verify the remote file before retrying a save.')
            raise ValueError('SSH timed out. Check the connection and retry.')
        if result.returncode:
            raise ValueError('SSH: ' + (result.stderr[-600:].decode(errors='replace').strip()
                                        or 'Check SSH access and the remote Python 3 executable.'))
        if len(result.stdout) > 8 * 1024 * 1024:
            raise ValueError('Remote response too large.')
        response = json.loads(result.stdout)
        if not isinstance(response, dict):
            raise ValueError('Invalid remote file response.')
        return response

    def request(self, data):
        if not isinstance(data, dict) or data.get('action') not in ('metrics','git','python','ports','open', 'sync', 'list', 'read', 'save', 'run', 'search', 'create', 'exec'):
            raise ValueError('Unknown remote file action.')
        # Reserve a node before looking up the binding. Disconnect never
        # races a save or lets a late file request recreate a closed socket.
        with self.lock:
            if data['action'] == 'open':
                node_id = data.get('node_id')
            else:
                session = data.get('session')
                binding = self.sessions.get(session) if isinstance(session, str) else None
                if not binding:
                    raise ValueError('Remote session expired. Reopen the folder.')
                node_id = binding[0]
            if not isinstance(node_id, str) or node_id in self.disconnecting:
                raise ValueError('Select an available SSH node.')
            if not self.slots.acquire(blocking=False):
                raise ValueError('Remote workspace busy. Retry shortly.')
            self.pending[node_id] = self.pending.get(node_id, 0) + 1
        try:
            return self._request(data)
        finally:
            with self.lock:
                self.pending[node_id] -= 1
                if not self.pending[node_id]:
                    del self.pending[node_id]
                self.slots.release()

    def disconnect(self, node_id, terminals):
        if not isinstance(node_id, str):
            raise ValueError('Select a saved SSH node.')
        with self.lock:
            if node_id in self.pending or node_id in self.disconnecting:
                raise ValueError('SSH operation in progress. Retry disconnect when it finishes.')
            self.disconnecting.add(node_id)
            sessions = {key for key, binding in self.sessions.items() if binding[0] == node_id}
        try:
            terminals.disconnect(sessions)
            self.ssh.disconnect(node_id)
            with self.lock:
                for key in sessions:
                    self.sessions.pop(key, None)
            return {'disconnected': True}
        finally:
            with self.lock:
                self.disconnecting.discard(node_id)

    def _request(self, data):
        action = data['action']
        session = data.get('session')
        if action == 'open':
            node_id = data.get('node_id')
            root = data.get('root')
            if not isinstance(root, str) or not root.strip() or not root.isprintable() or len(root) > 4096:
                raise ValueError('Enter a remote folder.')
            payload = {'action': action, 'root': root}
        else:
            node_id, config, root, identity = self.binding(session)
            path = data.get('path')
            if not isinstance(path, str) or len(path) > 4096 or (not path and action not in ('list', 'search', 'exec', 'sync','metrics','git','ports')):
                raise ValueError('Invalid file path.')
            payload = dict(action=action, path=path, root=root, identity=identity)
            if action == 'ports':
                return self.ssh.forward(node_id, config, data)
            if action == 'git':
                for key in ('method','message','branch'):
                    value = data.get(key,'')
                    if not isinstance(value,str) or len(value)>4096 or '\x00' in value:
                        raise ValueError('Invalid Git argument.')
                    payload[key] = value
                payload['staged'] = data.get('staged') is True
            if action == 'python':
                source = data.get('source')
                if (not path.endswith('.py') or not isinstance(source,str) or len(source.encode())>512*1024
                        or data.get('method') not in ('diagnostics','complete','hover','definition')
                        or any(type(data.get(k)) is not int or not 0 <= data[k] <= 524288 for k in ('line','column'))):
                    raise ValueError('Invalid Python analysis request.')
                payload.update(source=source,method=data['method'],line=data['line'],column=data['column'])
            if action == 'sync':
                for key, limit in [('files', 12), ('folders', 8)]:
                    items = data.get(key)
                    if not isinstance(items, dict) or len(items) > limit:
                        raise ValueError('Invalid sync batch.')
                    for name, version in items.items():
                        if (not isinstance(name, str) or len(name) > 4096 or
                                not isinstance(version, str) or len(version) > 64):
                            raise ValueError('Invalid sync entry.')
                    payload[key] = items
            if action in ('save', 'run'):
                version = data.get('version')
                if not isinstance(version, str) or not re.fullmatch('[a-f0-9]{64}', version):
                    raise ValueError('A file version is required.')
                payload['version'] = version
            if action == 'search':
                query = data.get('query')
                if not isinstance(query, str) or not query.strip() or len(query) > 128:
                    raise ValueError('Provide a short search string.')
                payload['query'] = query
            if action in ('run', 'exec'):
                argv = data.get('argv')
                if (not isinstance(argv, list) or not 1 <= len(argv) <= 48 or
                        not all(isinstance(arg, str) and arg.isprintable() for arg in argv) or
                        not argv[0].strip() or sum(map(len, argv)) > 4096):
                    raise ValueError('Provide a short, printable command argument list.')
                payload['argv'] = argv
            if action in ('save', 'create'):
                source = data.get('source')
                if not isinstance(source, str) or len(source.encode()) > 1024 * 1024:
                    raise ValueError('File exceeds 1 MiB.')
                payload['source'] = source
        if action == 'open':
            node, config = self.node_config(node_id)
        result = self.exchange(config, payload, self.ssh.path(node_id, config))
        if action == 'open' and 'error' not in result:
            session = secrets.token_urlsafe(24)
            with self.lock:
                if len(self.sessions) >= 128:
                    self.sessions.pop(next(iter(self.sessions)))
                self.sessions[session] = (node_id, config, result['root'], result.pop('identity'))
            result.update(session=session, name=node['name'])
        return result

    def node_config(self, node_id):
        node = next((n for n in self.environments.registry()['nodes'] if n['id'] == node_id), None)
        if not node or node['config']['transport'] != 'ssh':
            raise ValueError('Select a saved SSH node.')
        return node, node['config']

    def binding(self, session):
        with self.lock:
            binding = self.sessions.get(session) if isinstance(session, str) else None
            if binding and binding[0] in self.disconnecting:
                raise ValueError('SSH node is disconnecting.')
        if not binding:
            raise ValueError('Remote session expired. Reopen the folder.')
        node_id, previous, root, identity = binding
        if self.node_config(node_id)[1] != previous:
            raise ValueError('Node settings changed. Reopen the remote folder.')
        return binding
