"""Explicitly managed OpenSSH masters for one local workbench process."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading


class WorkspaceSSH:
    def __init__(self):
        self._lock = threading.Lock()
        self._directory = None
        self._forwards = {}
        self._closed = False
        self._paths = {}

    def path(self, node_id, config):
        # A user SSH alias, port, identity or saved node change must not
        # inherit an existing authentication context from another binding.
        if os.name != 'posix':
            return None
        binding = json.dumps([node_id, config], sort_keys=True).encode()
        name = hashlib.sha256(binding).hexdigest()[:32]
        with self._lock:
            if self._closed:
                raise ValueError('Workspace service is closing.')
            if self._directory is None:
                try:
                    # Short, private 0700 path for macOS sockaddr_un (including
                    # OpenSSH's temporary suffix while publishing a master).
                    self._directory = tempfile.mkdtemp(prefix='fq-ssh-', dir='/tmp')
                except OSError:
                    return None
            path = os.path.join(self._directory, name)
            self._paths.setdefault(node_id, set()).add(path)
            return path

    def forward(self, node_id, config, request):
        path = self.path(node_id, config)
        method = request.get('method')
        if not path or method not in ('list','start','stop'):
            raise ValueError('OpenSSH connection sharing is required.')
        with self._lock:
            try:
                inode = os.stat(path).st_ino
            except OSError:
                self._forwards.pop(path, None)
                raise ValueError('SSH transport unavailable. Refresh the remote folder first.')
            if self._forwards.get(path, (None,))[0] != inode:
                self._forwards[path] = (inode, {})
            ports = self._forwards[path][1]
            if method != 'list':
                local, remote = request.get('local'), request.get('remote')
                if any(type(p) is not int or not 1024 <= p <= 65535 for p in (local, remote)):
                    raise ValueError('Enter ports between 1024 and 65535.')
                if method == 'start' and (local in ports or len(ports)>=12):
                    raise ValueError('Choose a free local port or stop another forward.')
                if method == 'stop' and ports.get(local) != remote:
                    raise ValueError('This forward is no longer registered.')
                cmd = ['ssh','-F','/dev/null','-S',path,'-O','forward' if method=='start' else 'cancel',
                       '-L',f'127.0.0.1:{local}:127.0.0.1:{remote}','localhost']
                try:
                    r = subprocess.run(cmd, stdin=subprocess.DEVNULL,capture_output=True,timeout=4)
                except subprocess.TimeoutExpired:
                    raise ValueError('SSH forward timed out. Verify the connection.')
                if r.returncode:
                    raise ValueError(r.stderr.decode(errors='replace')[-500:] or 'SSH forward unavailable.')
                if method == 'start':
                    ports[local] = remote
                else:
                    ports.pop(local)
            return {'ports':[dict(local=k,remote=v) for k,v in sorted(ports.items())]}

    def connected(self, node_id):
        with self._lock:
            return any(Path(path).is_socket() for path in self._paths.get(node_id, ()))

    @staticmethod
    def _exit(path):
        if not Path(path).is_socket():
            return
        try:
            result = subprocess.run(['ssh', '-F', '/dev/null', '-S', str(path),
                                     '-O', 'exit', 'localhost'], timeout=3,
                                    stdin=subprocess.DEVNULL, capture_output=True)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise ValueError('SSH disconnect could not be confirmed. Retry.') from exc
        if result.returncode and Path(path).is_socket():
            raise ValueError('SSH disconnect could not be confirmed. Retry.')

    def disconnect(self, node_id):
        with self._lock:
            paths = tuple(self._paths.get(node_id, ()))
        for path in paths:
            self._exit(path)
        with self._lock:
            self._paths.pop(node_id, None)
            for path in paths:
                self._forwards.pop(path, None)

    def close(self):
        with self._lock:
            self._closed = True
            directory, self._directory = self._directory, None
        if not directory:
            return
        for path in Path(directory).iterdir():
            try:
                self._exit(path)
            except ValueError:
                # Keep the private socket reachable if shutdown was not confirmed.
                continue
        try:
            os.rmdir(directory)
        except OSError:
            pass
