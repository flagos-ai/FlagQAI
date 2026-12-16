"""Fixed SSH worker. Only JSON data travels on stdin. Requires POSIX Python 3."""
import contextlib
import fcntl
import hashlib
import json
import os
import secrets
import stat
import sys

LIMIT = 1024 * 1024
DIRECTORY = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


def valid(part):
    return (isinstance(part, str) and part not in ('', '.', '..') and
            '/' not in part and part.isprintable() and len(part.encode()) <= 255)


@contextlib.contextmanager
def directory(root, parts):
    fd = os.dup(root) if isinstance(root, int) else os.open(root, DIRECTORY)
    try:
        for part in parts:
            child = os.open(part, DIRECTORY, dir_fd=fd)
            os.close(fd)
            fd = child
        yield fd
    finally:
        os.close(fd)


def listing(fd):
    entries = []
    with os.scandir(fd) as items:
        for item in items:
            if not valid(item.name) or item.is_symlink():
                continue
            folder = item.is_dir(follow_symlinks=False)
            if not folder and not item.is_file(follow_symlinks=False):
                continue
            entries.append({'name': item.name, 'directory': folder})
            if len(entries) > 2000:
                raise ValueError('Directory has more than 2,000 entries. Open a narrower folder.')
    return sorted(entries, key=lambda e: (not e['directory'], e['name'].casefold()))


def read(fd, name):
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(name, flags, dir_fd=fd), 'rb') as stream:
        meta = os.fstat(stream.fileno())
        if not stat.S_ISREG(meta.st_mode) or meta.st_size > LIMIT:
            raise ValueError('Only regular text files up to 1 MiB can be opened.')
        raw = stream.read(LIMIT + 1)
    if len(raw) > LIMIT or b'\0' in raw:
        raise ValueError('Only UTF-8 text files up to 1 MiB can be opened.')
    return meta, {'source': raw.decode('utf-8'), 'version': hashlib.sha256(raw).hexdigest()}


def save(fd, name, request):
    raw = request['source'].encode('utf-8')
    if len(raw) > LIMIT or b'\0' in raw:
        raise ValueError('Only UTF-8 text files up to 1 MiB can be saved.')
    fcntl.flock(fd, fcntl.LOCK_EX)
    meta, current = read(fd, name)
    if current['version'] != request['version']:
        return {'conflict': True, 'error': 'Remote file changed. Your draft has been retained.'}
    if meta.st_nlink != 1 or meta.st_uid != os.geteuid() or not meta.st_mode & stat.S_IWUSR:
        raise ValueError('Save requires a writable, single-link file owned by the SSH user.')
    tmp = '.fq-' + secrets.token_hex(16)
    handle = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=fd)
    try:
        with os.fdopen(handle, 'wb') as out:
            out.write(raw)
            out.flush()
            os.fchmod(out.fileno(), meta.st_mode & 0o777)
            os.fsync(out.fileno())
        latest = os.stat(name, dir_fd=fd, follow_symlinks=False)
        if not os.path.samestat(meta, latest) or latest.st_ctime_ns != meta.st_ctime_ns:
            return {'conflict': True, 'error': 'Remote file changed during save.'}
        os.replace(tmp, name, src_dir_fd=fd, dst_dir_fd=fd)
    finally:
        try:
            os.unlink(tmp, dir_fd=fd)
        except FileNotFoundError:
            pass
    return {'version': hashlib.sha256(raw).hexdigest()}


def execute(base, argv, timeout=15, limit=32768):
    """Bound foreground checks without running user data through a local shell."""
    import selectors
    import signal
    import subprocess
    import time

    os.fchdir(base)
    output = bytearray()
    reason = None
    end = time.monotonic() + timeout
    with subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          env={**os.environ, 'PWD': os.getcwd()},
                          stderr=subprocess.STDOUT, start_new_session=True) as process:
        try:
            with selectors.DefaultSelector() as poll:
                poll.register(process.stdout, selectors.EVENT_READ)
                while True:
                    remaining = end - time.monotonic()
                    if remaining <= 0 or not poll.select(remaining):
                        reason = 'timeout'
                        break
                    block = os.read(process.stdout.fileno(), 8192)
                    if not block:
                        try:
                            process.wait(timeout=max(0, end - time.monotonic()))
                        except subprocess.TimeoutExpired:
                            reason = 'timeout'
                        break
                    output.extend(block)
                    if len(output) > limit:
                        reason = 'output-limit'
                        break
        finally:
            if reason or process.poll() is None:
                with contextlib.suppress(ProcessLookupError):
                    os.killpg(process.pid, signal.SIGKILL)
            process.wait()
    return {'output': bytes(output[:limit]).decode('utf-8', errors='replace'),
            'exit': process.returncode, 'stopped': reason}


def search(base, query):
    """Bounded, project-relative literal search. Return paths, never snippets."""
    import time
    end = time.monotonic() + 5
    queue = [[]]
    matches = []
    scanned = 0
    remaining = 8 * 1024 * 1024
    needle = query.casefold()
    while queue:
        parts = queue.pop(0)
        try:
            with directory(base, parts) as fd, os.scandir(fd) as items:
                for item in items:
                    scanned += 1
                    if scanned > 5000 or time.monotonic() > end or len(matches) >= 50:
                        return dict(matches=matches, partial=True)
                    name = item.name
                    if not valid(name) or name.startswith('.') or name in ('node_modules', '__pycache__', 'venv'):
                        continue
                    if item.is_dir(follow_symlinks=False):
                        queue.append(parts + [name])
                        continue
                    if not item.is_file(follow_symlinks=False):
                        continue
                    path = '/'.join(parts + [name])
                    if needle in path.casefold():
                        matches.append(path)
                    elif remaining > 0 and name.lower().endswith(('.py', '.qasm', '.md', '.ts', '.js', '.cpp', '.rs', '.go', '.sh', '.c', '.h')):
                        try:
                            size = item.stat(follow_symlinks=False).st_size
                            if size <= min(remaining, 128 * 1024):
                                remaining -= size
                                if needle in read(fd, name)[1]['source'].casefold():
                                    matches.append(path)
                        except (OSError, ValueError):
                            continue
        except OSError:
            continue
    return dict(matches=matches, partial=remaining <= 0)


def create(fd, name, source):
    raw = source.encode('utf-8')
    if len(raw) > LIMIT or b'\0' in raw:
        raise ValueError('Only UTF-8 text files up to 1 MiB can be created.')
    tmp = '.fq-' + secrets.token_hex(16)
    handle = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=fd)
    try:
        with os.fdopen(handle, 'wb') as out:
            out.write(raw)
            out.flush()
            os.fsync(out.fileno())
        try:
            os.link(tmp, name, src_dir_fd=fd, dst_dir_fd=fd, follow_symlinks=False)
        except FileExistsError:
            return dict(conflict=True, error='File already exists. Read it before editing.')
    finally:
        os.unlink(tmp, dir_fd=fd)
    return dict(version=hashlib.sha256(raw).hexdigest())


def synchronize(base, request):
    # Compare versions on the node. Bound the reply even for dense trees.
    result = {'files': [], 'folders': []}
    budget = 6 * 1024 * 1024
    for kind in ('files', 'folders'):
        for path, version in request[kind].items():
            parts = path.split('/') if path else []
            if not all(valid(p) for p in parts) or (not parts and kind == 'files'):
                raise ValueError('Invalid project path.')
            try:
                if kind == 'files':
                    with directory(base, parts[:-1]) as fd:
                        item = read(fd, parts[-1])[1]
                else:
                    with directory(base, parts) as fd:
                        entries = listing(fd)
                    item = dict(entries=entries, version=hashlib.sha256(json.dumps(entries).encode()).hexdigest())
                if item['version'] == version:
                    continue
            except (OSError, ValueError) as exc:
                item = {'error': str(exc)}
            item['path'] = path
            size = len(json.dumps(item))
            if size > budget:
                result['partial'] = True
                continue
            budget -= size
            result[kind].append(item)
    return result


def run(request):
    action = request['action']
    root = os.path.realpath(os.path.expanduser(request['root']))
    path = request.get('path', '')
    parts = path.split('/') if path else []
    if not all(valid(p) for p in parts):
        raise ValueError('Invalid project path.')
    if action == 'open':
        with directory(root, []) as fd:
            info = os.fstat(fd)
            return {'developer_tools': True, 'sync': True, 'root': root, 'privileged': os.geteuid() == 0, 'identity': [info.st_dev, info.st_ino], 'entries': listing(fd)}
    with directory(root, []) as base:
        info = os.fstat(base)
        if root != request['root'] or [info.st_dev, info.st_ino] != request['identity']:
            raise ValueError('Project moved. Reopen the remote folder.')
        if action in ('git','python','metrics'):
            os.fchdir(base)
            if action == 'git':
                return git_tool(request)
            if action == 'python':
                return intelligence(request)
            return metrics()
        if action == 'sync':
            return synchronize(base, request)
        if action == 'search':
            return search(base, request['query'])
        if action == 'exec':
            return execute(base, request['argv'], timeout=120)
        if action == 'list':
            with directory(base, parts) as fd:
                return {'entries': listing(fd)}
        with directory(base, parts[:-1]) as fd:
            if action == 'read':
                return read(fd, parts[-1])[1]
            if action == 'run':
                if read(fd, parts[-1])[1]['version'] != request['version']:
                    return {'conflict': True, 'error': 'Remote file changed. Reload before running.'}
                return execute(base, request['argv'])
            if action == 'create':
                return create(fd, parts[-1], request['source'])
            if action == 'save':
                return save(fd, parts[-1], request)
            raise ValueError('Unknown file operation.')


if __name__ == '__main__':
    try:
        # One JSON record per session. SSH gateways may delay EOF after stdin.
        result = run(json.loads(sys.stdin.readline()))
    except (OSError, ValueError, KeyError, TypeError) as error:
        result = {'error': str(error)}
    print(json.dumps(result))
