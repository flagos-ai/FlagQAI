"""Source-only local launcher. Reuses the native Harness; never submits a prompt."""
import argparse
import json
import os
from pathlib import Path
import shlex
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from dataclasses import replace

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).parent / 'local'))
from workspace_server.config import WorkspaceSettings
from workspace_server.runtime import agent_status, native_cli


def port(value):
    result = int(value)
    if not 1 <= result <= 65535:
        raise ValueError('Ports must be between 1 and 65535.')
    return result


def available_port(excluded):
    for _ in range(10):
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            number = sock.getsockname()[1]
            if number not in excluded:
                return number
    raise RuntimeError('No free loopback port available.')


def session_view(package):
    if 'FQ_AGENT_SESSION_VIEW' in os.environ:
        return ROOT / os.environ['FQ_AGENT_SESSION_VIEW']
    return (package or ROOT / 'apps/cli') / 'lib/types/dsh-adapter/web-session-view.js'


class NativeAgent:
    """Supervise only our own process. Never replay a conversation or a request."""
    def __init__(self, package, number, children):
        self.command = [shutil.which('node'), str(package / 'bin/flagqai.js'), 'serve', '--port', str(number)]
        self.number = number
        self.children = children
        self.child = None
        self.healthy_since = None
        self.retries = 0
        self.deadline = None
        self.next_start = 0
        self.disabled = False

    def tick(self):
        now = time.monotonic()
        if self.disabled:
            return
        if self.child is not None:
            if self.child.poll() is None:
                if self.deadline is None:
                    if self.healthy_since is not None and now - self.healthy_since >= 60:
                        if agent_status(self.number) == 'ready':
                            self.retries = 0
                        self.healthy_since = None
                    return
                if agent_status(self.number) == 'ready':
                    self.deadline = None
                    self.healthy_since = now if self.retries else None
                    print('[OK] Native Agent ready.', flush=True)
                    return
                if now < self.deadline:
                    return
                stop_owned([self.child])
            self.children.remove(self.child)
            self.child = None
            if self.retries >= 3:
                self.disabled = True
                print('[WARN] Agent restart limit reached. Editing remains available.', flush=True)
                return
            self.next_start = now + 2 ** self.retries
            self.retries += 1
            print('[WARN] Agent stopped. Retrying %s/3.' % self.retries, flush=True)
        if now < self.next_start:
            return
        if agent_status(self.number) != 'offline':
            self.disabled = True
            print('[WARN] Agent port occupied. No process was replaced.', flush=True)
            return
        try:
            self.child = subprocess.Popen(self.command, cwd=ROOT, start_new_session=(os.name == 'posix'))
        except OSError as error:
            self.disabled = True
            print('[WARN] Cannot start native Agent: %s' % error, flush=True)
            return
        self.children.append(self.child)
        self.deadline = now + 30


def sdk_status(command, remote_python=None):
    probe = 'import json,flagquantum as fq,torch; print(json.dumps({"version":fq.__version__,"save_load":callable(getattr(fq,"save",None)) and callable(getattr(fq,"load",None))}))'
    try:
        invocation = command + ([shlex.quote(remote_python) + ' -c ' + shlex.quote(probe)]
                                if remote_python else [probe])
        result = subprocess.run(invocation, capture_output=True, text=True, timeout=20)
        data = json.loads(result.stdout.strip().splitlines()[-1])
        return 'FlagQuantum %s; save/load %s' % (data['version'], 'ready' if data['save_load'] else 'unavailable')
    except (OSError, subprocess.TimeoutExpired, ValueError, IndexError, KeyError):
        return None


def discover_agents():
    """Honor explicit executable paths and ignore relative PATH entries."""
    path = os.pathsep.join(item for item in os.get_exec_path() if os.path.isabs(item))
    result = {}
    for name in ('codex', 'claude'):
        key = 'FQ_' + name.upper() + '_EXECUTABLE'
        candidate = os.environ.get(key) or name
        binary = shutil.which(candidate, path=path)
        if binary:
            result[key] = os.path.abspath(binary)
    return result


def start_external(settings, binaries, children):
    """Wait for the child that actually bound the port, never another listener."""
    fixed = settings.external_agent_port
    if not binaries and fixed is None:
        return None
    owned = []
    try:
        with tempfile.TemporaryDirectory(prefix='flagqai-agents-') as folder:
            command = [shutil.which('node'), str(ROOT / 'packages/agent-runtimes/serve.mjs'),
                       '--ready-dir', folder]
            env = dict(os.environ, **binaries, FQ_EXTERNAL_AGENT_PORT=str(fixed or 0))
            env['FQ_AGENT_SESSION_VIEW'] = str(session_view(native_cli(ROOT)[0]))
            child = subprocess.Popen(command, env=env, cwd=ROOT, start_new_session=(os.name == 'posix'))
            owned.append(child)
            deadline = time.monotonic() + 10
            while child.poll() is None and time.monotonic() < deadline:
                ready = next(Path(folder).glob('ready-*'), None)
                if ready:
                    actual = port(ready.name[6:])
                    if actual in (settings.port, settings.harness_port) or (fixed and fixed != actual):
                        raise RuntimeError('Unexpected external Agent port.')
                    children.append(child)
                    owned.clear()
                    return actual
                time.sleep(.05)
            raise RuntimeError('External Agent service did not become ready.')
    except (OSError, ValueError, RuntimeError) as error:
        if fixed is not None:
            raise RuntimeError('Cannot start configured external Agent service on port %s.' % fixed) from error
        print('[WARN] External Agent startup failed. Continuing with DSH only.', file=sys.stderr)
        return None
    finally:
        stop_owned(owned)


def preflight(settings, *, no_agent=False, probe=False, binaries=None, runtime=None):
    checks = []
    try:
        free = shutil.disk_usage(ROOT).free // (1024 ** 2)
        if free < 1024:
            checks.append(('WARN', 'Low disk space (%s MiB free). Free space before installing dependencies.' % free))
    except OSError:
        pass
    if runtime is None:
        runtime = {}
    def add(level, text):
        checks.append((level, text))
        if level == 'ERROR':
            runtime['fatal'] = True
    def dependency_error(text):
        checks.append(('ERROR', text))
        runtime['missing'] = True
    if sys.version_info < (3, 9): add('ERROR', 'Python 3.9+ is required.')
    else: add('OK', 'Python %s' % sys.version.split()[0])
    built = settings.web_root / 'assets/app.mjs'
    if built.is_file(): add('OK', 'Built Web assets found.')
    else: add('ERROR', 'Web assets missing. Run pnpm web:install && pnpm web:build.')
    if no_agent:
        add('INFO', 'Agent startup disabled; workbench editing and compute remain available.')
    else:
        package, source = native_cli(ROOT)
        if binaries is not None:
            found = ', '.join(label for key, label in (
                ('FQ_CODEX_EXECUTABLE', 'Codex'), ('FQ_CLAUDE_EXECUTABLE', 'Claude Code'))
                if key in binaries)
            if found or settings.external_agent_port:
                add('INFO', 'External Agent executables: %s. Service port: %s.' %
                    (found or 'none', settings.external_agent_port or 'automatic'))
                if not session_view(package).is_file():
                    add('WARN', 'External Agent session adapter missing. Run pnpm cli:install && pnpm cli:build.')
            else:
                add('INFO', 'No Codex or Claude Code executable found. Using DSH only.')
        node = shutil.which('node')
        if not node: dependency_error('Node.js 24+ is required for the native Agent service.')
        else:
            try:
                version = subprocess.check_output([node, '--version'], text=True, timeout=3)
                if int(version.strip().lstrip('v').split('.')[0]) < 24:
                    dependency_error('Node.js 24+ is required for this Web development entry.')
                else: add('OK', 'Node.js ' + version.strip())
            except (OSError, ValueError, subprocess.SubprocessError):
                dependency_error('Cannot determine Node.js version.')
        status = agent_status(settings.harness_port)
        if status == 'ready': add('OK', 'Native Agent service available on loopback port %s.' % settings.harness_port)
        elif status == 'offline':
            if not package:
                dependency_error('Native CLI unavailable (%s). Run pnpm cli:install && pnpm cli:build.' % source)
            else: add('INFO', 'Native Agent will use the %s CLI on port %s; no model prompt is sent.' % (source, settings.harness_port))
        elif status == 'incompatible':
            add('ERROR', 'Incompatible Agent protocol. Update the CLI or choose FQ_HARNESS_PORT.')
        else: add('ERROR', 'Agent port %s is occupied by an incompatible service or has no backend. Inspect it; it will not be replaced.' % settings.harness_port)
    if settings.compute_transport == 'ssh':
        if not shutil.which('ssh'): add('WARN', 'SSH executable missing; remote compute is unavailable.')
        elif not settings.ssh_target: add('WARN', 'Set FQ_SSH_TARGET (or ignored local settings) before using SSH compute.')
        elif probe:
            command = ['ssh', '-T', '-p', str(settings.ssh_port), '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8',
                       '-o', 'StrictHostKeyChecking=yes', '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '--', settings.ssh_target]
            # Pass one quoted remote command; never interpolate configuration as shell code.
            check = sdk_status(command, remote_python=settings.remote_python or 'python3')
            if check: add('OK', 'Remote Python: ' + check)
            else: add('WARN', 'Remote SDK probe failed. Check SSH access and remote_python; no packages were installed.')
        else: add('INFO', 'SSH configured. pnpm web:doctor --probe checks access and the SDK without running a circuit.')
    elif settings.compute_transport == 'local':
        status = sdk_status([settings.local_python or sys.executable, '-c'])
        runtime['local'] = bool(status)
        add('OK' if status else 'WARN', 'Local compute: ' + (status or 'FlagQuantum/PyTorch unavailable; set FQ_LOCAL_PYTHON.'))
    else: add('ERROR', 'FQ_COMPUTE_TRANSPORT must be local or ssh.')
    reader = sdk_status([settings.experiment_python or settings.local_python or sys.executable, '-c'])
    add('OK' if reader and reader.endswith('ready') else 'WARN', 'Local .fqx reader: ' + (reader or 'unavailable; set FQ_EXPERIMENT_PYTHON to a FlagQuantum save/load environment.'))
    return checks


def stop_owned(children):
    for child in reversed(children):
        if child.poll() is None:
            if os.name == 'posix':
                try: os.killpg(child.pid, signal.SIGTERM)
                except ProcessLookupError: pass
            else: child.terminate()
    for child in reversed(children):
        try: child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            if os.name == 'posix':
                try: os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError: pass
            else: child.kill()
            child.wait()


def supervise_web(env, children, manager):
    """Only announce a bound child. Keep the same origin across crash recovery."""
    number = env['FQ_PORT']
    retries = 0
    while True:
        with tempfile.TemporaryDirectory(prefix='flagqai-web-') as directory:
            web = subprocess.Popen([sys.executable, str(Path(__file__).with_name('serve.py'))],
                                   cwd=ROOT, env=dict(env, FQ_WEB_READY_DIR=directory),
                                   start_new_session=(os.name == 'posix'))
            children.append(web)
            marker = Path(directory) / f'{web.pid}-{number}'
            started = time.monotonic()
            ready = None
            while web.poll() is None:
                if ready is None:
                    if marker.exists():
                        ready = time.monotonic()
                        print(f'Open http://127.0.0.1:{number}. Ctrl-C stops only services started by this launcher.', flush=True)
                    elif time.monotonic() - started >= 30:
                        raise RuntimeError(f'Web startup timed out on port {number}.')
                if manager:
                    manager.tick()
                time.sleep(.5 if ready is not None else .1)
            children.remove(web)
        if not web.returncode or web.returncode in (-signal.SIGINT, -signal.SIGTERM):
            return web.returncode
        if ready is None:
            raise RuntimeError(f'Web failed to start on port {number}. Check FQ_PORT and the startup log.')
        if time.monotonic() - ready >= 60:
            retries = 0
        if retries >= 3:
            raise RuntimeError('Web restart limit reached.')
        retries += 1
        print(f'[WARN] Web stopped. Retrying {retries}/3.', flush=True)
        time.sleep(2 ** (retries - 1))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Check readiness without starting services.')
    parser.add_argument('--probe', action='store_true', help='Also test configured SSH access and SDK import; no circuit or model call.')
    parser.add_argument('--no-agent', action='store_true', help='Start only the Web workbench.')
    parser.add_argument('--no-external-agent', action='store_true', help='Keep DSH and disable Codex and Claude Code.')
    args = parser.parse_args()
    try:
        settings = WorkspaceSettings.from_root(ROOT)
        port(settings.port); port(settings.harness_port); port(settings.ssh_port)
        if settings.external_agent_port is not None:
            port(settings.external_agent_port)
            if settings.external_agent_port in (settings.port, settings.harness_port):
                raise ValueError('The external Agent port must be distinct from the workbench and Harness ports.')
        if settings.port == settings.harness_port:
            raise ValueError('FQ_PORT and FQ_HARNESS_PORT must be different.')
    except (OSError, ValueError, TypeError) as error:
        parser.error(str(error))
    binaries = None if args.no_agent or args.no_external_agent else discover_agents()
    if not args.no_agent and 'FQ_HARNESS_PORT' not in os.environ and agent_status(settings.harness_port) not in ('ready', 'offline'):
        settings = replace(settings, harness_port=available_port({settings.port, settings.external_agent_port}))
        print('[WARN] Default Agent port unavailable. Using %s.' % settings.harness_port)
    runtime = {}
    checks = preflight(settings, no_agent=args.no_agent, probe=args.probe, binaries=binaries, runtime=runtime)
    for level, message in checks:
        if not args.check and runtime.get('missing') and not runtime.get('fatal') and level == 'ERROR':
            level = 'WARN'
        print('[%s] %s' % (level, message), flush=True)
    if runtime.get('fatal'):
        return 1
    if not args.check and runtime.get('missing'):
        print('[WARN] Starting the editor without launching Agent services.', flush=True)
        binaries = None
    with socket.socket() as check:
        check.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try: check.bind(('127.0.0.1', settings.port))
        except OSError:
            if 'FQ_PORT' in os.environ:
                print('Web port %s is in use. Choose another FQ_PORT.' % settings.port)
                return 1
            settings = replace(settings, port=available_port({settings.harness_port, settings.external_agent_port}))
            print('[WARN] Default Web port unavailable. Using %s.' % settings.port)
    if args.check:
        return int(bool(runtime.get('missing')))
    children = []
    stopping = False
    def interrupted(_signal, _frame):
        # A package manager can relay a signal already sent to our group.
        nonlocal stopping
        if not stopping:
            stopping = True
            raise KeyboardInterrupt
    for name in ('SIGINT', 'SIGTERM'): signal.signal(getattr(signal, name), interrupted)
    try:
        manager = None
        mode = 'disabled' if args.no_agent else 'existing'
        if not args.no_agent and agent_status(settings.harness_port) == 'offline':
            package, mode = native_cli(ROOT)
            if runtime.get('missing') and package:
                mode = 'node'
            elif package:
                manager = NativeAgent(package, settings.harness_port, children)
                manager.tick()
        web_env = dict(os.environ, FQ_PORT=str(settings.port), FQ_HARNESS_PORT=str(settings.harness_port),
                       FQ_RUNTIME_MODE=mode)
        web_env.pop('FQ_RUNTIME_LOCAL_SDK', None)
        if 'local' in runtime:
            web_env['FQ_RUNTIME_LOCAL_SDK'] = 'yes' if runtime['local'] else 'no'
        web_env.pop('FQ_EXTERNAL_AGENT_PORT', None)
        if binaries is not None:
            external = start_external(settings, binaries, children)
            if external:
                web_env['FQ_EXTERNAL_AGENT_PORT'] = str(external)
        return supervise_web(web_env, children, manager)
    except KeyboardInterrupt:
        return 0
    except (OSError, RuntimeError) as error:
        print(str(error), file=sys.stderr); return 1
    finally:
        stopping = True
        stop_owned(children)


if __name__ == '__main__':
    raise SystemExit(main())
