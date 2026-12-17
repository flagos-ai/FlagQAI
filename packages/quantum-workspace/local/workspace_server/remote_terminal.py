"""One interactive SSH client per terminal. The HTTP stream owns its lifetime."""
import base64
import errno
import fcntl
import hashlib
import json
import os
import pty
import re
import secrets
import select
import shlex
import signal
import struct
import subprocess
import termios
import threading
import time
from pathlib import Path

from .model_bridge import ModelBridge, MARKER


def shell_command(binding, agent=None, bridge=None, control_path=None, persistent=False, debug=None):
    if agent not in (None, 'dsh', 'codex'):
        raise ValueError('Unsupported remote Agent.')
    _, config, root, identity = binding
    if debug is not None:
        if (agent or bridge or persistent or not isinstance(debug, dict)
                or not isinstance(debug.get('path'), str) or not debug['path'].endswith('.py')
                or len(debug['path']) > 4096 or any(x in ('','.','..') for x in debug['path'].split('/'))
                or not isinstance(debug.get('version'),str) or not re.fullmatch('[a-f0-9]{64}',debug['version'])
                or not isinstance(debug.get('lines'),list) or len(debug['lines'])>64
                or any(type(line) is not int or not 1<=line<=1048576 for line in debug['lines'])):
            raise ValueError('Choose a saved Python file and valid breakpoints.')
        debug = {k:debug[k] for k in ('path','version','lines')}
    # Keep directory names out of shell syntax. Verify the opened folder again
    # on the remote host before replacing Python with the user's interactive shell.
    script = """
import os, sys
os.chdir(%r)
s = os.stat('.')
if [s.st_dev, s.st_ino] != %r:
    sys.exit('Remote folder changed. Reopen the workspace.')
os.environ['PWD'] = os.getcwd()
debug = %r
if debug:
    import hashlib, stat
    source = os.path.join(os.getcwd(), debug['path'])
    if os.path.realpath(source) != source or not stat.S_ISREG(os.stat(source).st_mode):
        sys.exit("Choose a regular Python file in this folder.")
    with open(source, "rb") as handle:
        if hashlib.sha256(handle.read(1048577)).hexdigest() != debug['version']:
            sys.exit("Remote file changed. Reload before debugging.")
    args = [sys.executable, '-m', 'pdb']
    for line in debug['lines']:
        args.extend(['-c', 'break ' + str(line)])
    os.execv(sys.executable, args + [source])
agent = %r
if agent:
    import shutil
    home = os.path.expanduser('~')
    managed = os.path.join(home, '.local/share/flagqai/agents/bin')
    # Never resolve the launcher from the project or a relative PATH entry.
    paths = [managed, os.path.join(home, '.local/bin')]
    paths.extend(p for p in os.get_exec_path() if os.path.isabs(p))
    os.environ['PATH'] = os.pathsep.join(paths)
    binary = shutil.which(agent)
    if not binary:
        sys.exit(agent + ' is not installed on this node. Install it in ~/.local/bin or the SSH PATH.')
    %s
    os.execv(binary, [binary])
persistent = %r
if persistent:
    import shutil
    tmux = shutil.which('tmux', path=os.pathsep.join(p for p in os.get_exec_path() if os.path.isabs(p)))
    if not tmux:
        sys.exit('tmux unavailable. Use a regular SSH terminal or install tmux on this node.')
    os.execv(tmux, [tmux, 'new-session', '-A', '-s', persistent])
shell = os.environ.get('SHELL') or '/bin/sh'
os.execv(shell, [shell, '-i'])
""" % (root, identity, debug, agent, 'launch(binary, agent, %r)' % bridge.config if bridge else '',
       'fq-' + hashlib.sha256(repr((binding[0], root, identity)).encode()).hexdigest()[:24] if persistent else '')
    if bridge:
        script = Path(__file__).with_name('remote_model_bootstrap.py').read_text() + '\n' + script
        forward = ['-S', 'none', '-o', 'ExitOnForwardFailure=yes',
                   '-R', f'127.0.0.1:{bridge.port}:{bridge.socket}']
    else:
        forward = ['-o', 'ClearAllForwardings=yes']
        if control_path and not agent:
            # Borrow a live file transport. A missing socket falls back to
            # a standalone terminal so closing a PTY cannot own the master.
            forward += ['-S', control_path, '-o', 'ControlMaster=no', '-o', 'ControlPersist=no']
    code = base64.b64encode(script.encode()).decode()
    driver = "import base64;exec(base64.b64decode('%s'))" % code
    key = config.get('ssh_identity')
    return ['ssh', '-tt', '-e', 'none', '-p', str(config['ssh_port']),
            *(['-i', os.path.expanduser(key)] if key else []),
            '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
            '-o', 'ConnectTimeout=12', '-o', 'ServerAliveInterval=20',
            '-o', 'ServerAliveCountMax=3', *forward,
            '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '--', config['ssh_target'],
            shlex.quote(config['remote_python']) + ' -I -c ' + shlex.quote(driver)]


def dimensions(data):
    rows, cols = data.get('rows'), data.get('cols')
    if type(rows) is not int or type(cols) is not int or not (1 <= rows <= 512 and 2 <= cols <= 1024):
        raise ValueError('Invalid terminal dimensions.')
    return struct.pack('HHHH', rows, cols, 0, 0)


class Shell:
    def __init__(self, session, command, size, bridge=None):
        self.bridge = bridge
        self.session = session
        self.lock = threading.Lock()
        self.master, slave = pty.openpty()
        try:
            fcntl.ioctl(slave, termios.TIOCSWINSZ, size)
            os.set_blocking(self.master, False)
            self.process = subprocess.Popen(command, stdin=slave, stdout=slave, stderr=slave,
                env={**os.environ, 'TERM': 'xterm-256color'}, start_new_session=True)
        except Exception:
            os.close(self.master)
            raise
        finally:
            os.close(slave)

    def stop(self):
        with self.lock:
            if self.bridge:
                self.bridge.close()
                self.bridge = None
            if self.process.poll() is None:
                self.process.terminate()
                try:
                    self.process.wait(timeout=1)
                except subprocess.TimeoutExpired:
                    self.process.kill()
                    self.process.wait()

    def control(self, data):
        if data['action'] == 'close':
            self.stop()
            return
        with self.lock:
            if self.process.poll() is not None:
                raise ValueError('Shell exited.')
            if data['action'] == 'resize':
                fcntl.ioctl(self.master, termios.TIOCSWINSZ, dimensions(data))
                self.process.send_signal(signal.SIGWINCH)
                return
            if data['action'] != 'input' or not isinstance(data.get('text'), str):
                raise ValueError('Invalid terminal input.')
            if self.bridge and self.bridge.secret:
                raise ValueError('Agent is still connecting.')
            chunk = data['text'].encode()
            deadline = time.monotonic() + 3
            while chunk:
                remaining = deadline - time.monotonic()
                if remaining <= 0 or not select.select([], [self.master], [], remaining)[1]:
                    raise ValueError('Terminal input stalled.')
                chunk = chunk[os.write(self.master, chunk):]

    def events(self):
        pending = b''
        deadline = time.monotonic() + 30
        while True:
            if self.bridge and self.bridge.secret and time.monotonic() > deadline:
                yield {'output': base64.b64encode(b'SSH model forwarding unavailable.').decode()}
                break
            if select.select([self.master], [], [], 2)[0]:
                try:
                    raw = os.read(self.master, 32768)
                except BlockingIOError:
                    continue
                except OSError as error:
                    if error.errno != errno.EIO:
                        raise
                    break
                if not raw:
                    break
                with self.lock:
                    if self.bridge and self.bridge.secret:
                        pending = (pending + raw)[-8192:]
                        if MARKER not in pending:
                            continue
                        os.write(self.master, self.bridge.secret)
                        self.bridge.secret = None
                        pending = b''
                        continue
                yield {'output': base64.b64encode(raw).decode()}
            elif self.process.poll() is not None:
                break
            else:
                yield {}  # Detect disconnected browsers even when the shell is idle.
        if pending:
            yield {'output': base64.b64encode(pending).decode()}
        try:
            yield {'exit': self.process.wait(timeout=1)}
        except subprocess.TimeoutExpired:
            yield {'exit': -1}


class RemoteTerminals:
    def __init__(self, files):
        self.files = files
        self.lock = threading.Lock()
        self.active = {}
        self.closed = False

    def start(self, data):
        session = data.get('session')
        agent = data.get('agent')
        size = dimensions(data)
        with self.lock:
            binding = self.files.binding(session)
            if self.closed or len(self.active) >= 12 or sum(
                    s.session == session for s in self.active.values()) >= 3:
                raise ValueError('Terminal limit reached. Close an existing shell.')
            key = secrets.token_urlsafe(24)
            if data.get('debug') is not None and (agent or data.get('persistent') or 'localModel' in data):
                raise ValueError('Debug sessions cannot use a model or tmux.')
            bridge = ModelBridge(agent, data['localModel']) if 'localModel' in data else None
            try:
                if data.get('debug') is not None:
                    command = shell_command(binding, control_path=self.files.ssh.path(*binding[:2]), debug=data['debug'])
                elif data.get('persistent') is True:
                    if agent or bridge:
                        raise ValueError('Only plain terminals support tmux.')
                    command = shell_command(binding, control_path=self.files.ssh.path(*binding[:2]), persistent=True)
                elif agent or bridge:
                    command = shell_command(binding, agent, bridge) if bridge else shell_command(binding, agent)
                else:
                    command = shell_command(binding, control_path=self.files.ssh.path(*binding[:2]))
                self.active[key] = shell = Shell(session, command, size, bridge)
            except Exception:
                if bridge:
                    bridge.close()
                raise
            return key, shell

    def control(self, data):
        key = data.get('terminal')
        with self.lock:
            shell = self.active.get(key) if isinstance(key, str) else None
        if not shell or shell.session != data.get('session'):
            raise ValueError('Unknown terminal.')
        if data.get('action') != 'close':
            self.files.binding(shell.session)
        shell.control(data)

    def stream(self, handler, key, shell):
        try:
            handler.connection.settimeout(20)
            handler.send_response(200)
            handler.send_header('Content-Type', 'application/x-ndjson')
            handler.send_header('Connection', 'close')
            handler.send_header('X-Terminal-Id', key)
            handler.end_headers()
            handler.close_connection = True
            for event in shell.events():
                handler.wfile.write(json.dumps(event).encode() + b'\n')
        except OSError:
            pass
        finally:
            with self.lock:
                self.active.pop(key, None)
            shell.stop()
            os.close(shell.master)

    def disconnect(self, sessions):
        with self.lock:
            shells = [shell for shell in self.active.values() if shell.session in sessions]
        for shell in shells:
            shell.stop()

    def close(self):
        with self.lock:
            self.closed = True
            shells = list(self.active.values())
        for shell in shells:
            shell.stop()
