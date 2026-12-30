"""Bounded projects beneath the configured Agent workspace; no arbitrary paths."""
from contextlib import contextmanager
from collections import OrderedDict
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import threading

from .job_store import SQLiteJobStore

TEXT_LIMIT = 32768
DOCUMENT_LIMIT = 2 * 1024 * 1024
DOCUMENT_EXTENSIONS = ('.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
                  '.css', '.html', '.md', '.rs', '.go', '.c', '.h', '.cpp', '.hpp')

BUNDLE_LIMIT = 512 * 1024
FILE_LIMIT = 64
IGNORED = {'node_modules', 'vendor', '__pycache__', 'venv', 'dist', 'build', 'site-packages'}


class ProjectConflict(ValueError):
    pass


def parts(path, root=False):
    if root and path == '.': return []
    if not isinstance(path, str) or not path or len(path) > 240 or '\\' in path or ':' in path:
        raise ValueError('Use a project-relative path.')
    values = path.split('/')
    if any(not value or value.startswith('.') or value in IGNORED or any(ord(c) < 32 for c in value) for value in values):
        raise ValueError('Hidden, parent, dependency and empty path components are not allowed.')
    return values


def extension(path):
    return Path(path).suffix.lower()


@contextmanager
def directory(root, values, create=False):
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        for value in values:
            if create:
                try: os.mkdir(value, 0o700, dir_fd=fd)
                except FileExistsError: pass
            child = os.open(value, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            os.close(fd); fd = child
        yield fd
    finally: os.close(fd)


def read_at(parent, name, limit):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    with os.fdopen(fd, 'rb') as stream:
        before = os.fstat(stream.fileno())
        if not stat.S_ISREG(before.st_mode) or before.st_size > limit:
            if limit == DOCUMENT_LIMIT:
                raise ValueError('Open a regular UTF-8 document no larger than 2 MiB.')
            raise ValueError('Use a bounded regular file (text: 32 KiB; .fqx: 16 MiB).')
        content = stream.read(limit + 1)
        after = os.fstat(stream.fileno())
        if len(content) > limit or (before.st_mtime_ns, before.st_size) != (after.st_mtime_ns, after.st_size):
            raise ProjectConflict('The file is changing. Refresh before continuing.')
    return content


def digest(content): return hashlib.sha256(content).hexdigest()


def manifest_hash(files):
    return digest(json.dumps(sorted((path, digest(source.encode())) for path, source in files.items()), separators=(',', ':')).encode())


_CHOOSE_FOLDER = """
on run argv
    try
        activate
        set startFolder to POSIX file (item 1 of argv) as alias
        set picked to choose folder with prompt (item 2 of argv) default location startFolder
        return POSIX path of picked
    on error number -128
        return ""
    end try
end run
"""


class Projects:
    native_picker = sys.platform == 'darwin' and Path('/usr/bin/osascript').is_file()


    def __init__(self, settings):
        self.root = Path(settings.agent_cwd or settings.web_root.parent).resolve()
        self.store = SQLiteJobStore(settings.database_path.with_suffix('.projects.sqlite3'))
        self.store.initialize()
        self.trash = SQLiteJobStore(settings.database_path.with_suffix('.trash.sqlite3'))
        self.trash.initialize()
        self.lock = threading.RLock()
        self.picker_lock = threading.Lock()
        # Only the explorer uses these caches. Execution and writes independently
        # verify every byte against the project snapshot or expected revision.
        self._index_lock = threading.Lock()
        self._directories = OrderedDict()
        self._observed = OrderedDict()
        self._document_versions = OrderedDict()
        self._entry_count = 0
        self.backups = settings.database_path.parent / 'project-file-versions'

    def list(self):
        return {'workspace_root': str(self.root), 'projects': [project for project in self.store.list()
                if project['id'] == digest((str(self.root) + '\0' + project['path']).encode())[:32]]}

    def pick_folder(self, path):
        """Ask the local user for a directory, without registering or opening it."""
        values = parts(path, root=True)
        if not self.native_picker or not self.picker_lock.acquire(blocking=False):
            raise ValueError('Folder picker unavailable.')
        try:
            with directory(self.root, values):
                start = self.root.joinpath(*values)
            result = subprocess.run(
                ['/usr/bin/osascript', '-e', _CHOOSE_FOLDER, str(start), f'FlagQAI — {self.root.name}'],
                capture_output=True, encoding='utf-8', timeout=180, check=True)
            chosen = result.stdout.removesuffix('\n')
            if not chosen:
                return {'path': None}
            try:
                relative = Path(chosen).relative_to(self.root).as_posix()
            except ValueError:
                return {'outside': True}
            with directory(self.root, parts(relative, root=True)):
                return {'path': relative}
        except (subprocess.SubprocessError, OSError):
            raise ValueError('Cannot select this folder.') from None
        finally:
            self.picker_lock.release()

    def folders(self, path):
        """Read one level without registering a project or following links."""
        values = parts(path, root=True)
        names = []
        truncated = False
        with directory(self.root, values) as fd, os.scandir(fd) as entries:
            for index, entry in enumerate(entries):
                if index >= 4096 or len(names) >= 256:
                    truncated = True
                    break
                try:
                    candidate = '/'.join([*values, entry.name])
                    parts(candidate)
                    candidate.encode('utf-8')
                    if entry.is_dir(follow_symlinks=False):
                        names.append(entry.name)
                except (OSError, ValueError):
                    continue
        return {'folders': sorted(names, key=str.casefold), 'truncated': truncated}

    def open(self, path, create=False, *, exclusive=False):
        if isinstance(path, str) and Path(path).is_absolute():
            try: path = str(Path(path).relative_to(self.root))
            except ValueError: raise ValueError('Choose a project inside the configured Agent workspace: ' + str(self.root))
        values = parts(path, root=True)
        if create and exclusive:
            if not values:
                raise ProjectConflict('Folder already exists.')
            with directory(self.root, values[:-1], create=True) as parent:
                try:
                    os.mkdir(values[-1], 0o700, dir_fd=parent)
                except FileExistsError:
                    raise ProjectConflict('Folder already exists.')
        with directory(self.root, values, create and not exclusive): pass
        identity = digest((str(self.root) + '\0' + path).encode())[:32]
        project = {'status': 'opened', 'id': identity, 'path': path, 'name': values[-1] if values else self.root.name,
                   'root': str(self.root.joinpath(*values))}
        self.store.put(project)
        return self.tree(identity)

    def get(self, identity):
        if not isinstance(identity, str) or len(identity) != 32 or any(c not in '0123456789abcdef' for c in identity):
            raise ValueError('Invalid project identifier.')
        project = self.store.get(identity)
        if not project: raise FileNotFoundError('Open this project before accessing its files.')
        parts(project['path'], root=True)
        if identity != digest((str(self.root) + '\0' + project['path']).encode())[:32]:
            raise ValueError('This project belongs to a different configured workspace.')
        return project

    def parent(self, identity, path, create=False, *, document=False):
        return self._parent(self.get(identity), path, create, document=document)

    @contextmanager
    def _parent(self, project, path, create=False, *, document=False):
        values = parts(path)
        if document:
            if extension(path) not in DOCUMENT_EXTENSIONS + ('.py', '.qasm'):
                raise ValueError('Choose a supported text document.')
        elif extension(path) not in ('.py', '.qasm', '.fqx'):
            raise ValueError('Project files support .py, .qasm and read-only .fqx archives.')
        with directory(self.root, parts(project['path'], root=True) + values[:-1], create) as fd:
            yield project, fd, values[-1]

    def read(self, identity, path, *, document=False, revision=None):
        return self._read(self.get(identity), path, document, revision)

    def search_files(self, identity, paths, *, documents=False, bounded=False):
        project = self.get(identity)
        files, skipped, size = [], [], 0
        for path in paths:
            try:
                file = self._read(project, path, documents)
                files.append(file)
                size += len(file['source'].encode('utf8'))
            except (ValueError, OSError, ProjectConflict):
                skipped.append(path)
            if bounded and size >= DOCUMENT_LIMIT:
                break
        return dict(files=files, skipped=skipped)

    def _read(self, project, path, document, revision=None):
        identity = project['id']
        if extension(path) == '.fqx': raise ValueError('Open .fqx files in Quantum; archives are read-only.')
        with self._parent(project, path, document=document) as (project, fd, name):
            content = read_at(fd, name, DOCUMENT_LIMIT if document else TEXT_LIMIT)
            current = digest(content)
            if current == revision:
                return {'revision': current}
            if document and b'\0' in content:
                raise ValueError('Binary files cannot be edited.')
        return {'id': 'project:' + identity + ':' + path, 'path': path,
                'source': content.decode('utf-8'), 'revision': current,
                'project': {'id': identity, 'path': path},
                'workspace_path': '/'.join(p for p in (project['path'] if project['path'] != '.' else '', path) if p)}

    def create_document(self, identity, path, source):
        if (not isinstance(path, str) or extension(path) not in DOCUMENT_EXTENSIONS
                or not isinstance(source, str) or '\0' in source or len(source.encode()) > DOCUMENT_LIMIT):
            raise ValueError('Choose a supported UTF-8 document up to 2 MiB.')
        with self.lock, self.parent(identity, path, create=True, document=True) as (_, fd, name):
            try:
                target = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=fd)
            except FileExistsError:
                raise ProjectConflict('The file already exists. Open it before editing.')
            with os.fdopen(target, 'wb') as output:
                output.write(source.encode())
            return self.read(identity, path, document=True)

    def write(self, identity, path, source, expected_revision=None, *, document=False):
        if document:
            if (not isinstance(expected_revision, str) or not expected_revision or
                    not isinstance(source, str) or '\0' in source or len(source.encode()) > DOCUMENT_LIMIT):
                raise ValueError('Open an existing UTF-8 document of up to 2 MiB before saving.')
        elif not isinstance(source, str) or len(source.encode()) > TEXT_LIMIT or extension(path) not in ('.py', '.qasm'):
            raise ValueError('Save a .py or .qasm UTF-8 file no larger than 32 KiB.')
        content = source.encode()
        with self.lock, self.parent(identity, path, create=expected_revision is None, document=document) as (_, fd, name):
            if expected_revision is None:
                try: target = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=fd)
                except FileExistsError: raise ProjectConflict('The file already exists. Open it before editing.')
                with os.fdopen(target, 'wb') as output: output.write(content)
            else:
                limit = DOCUMENT_LIMIT if document else TEXT_LIMIT
                previous = read_at(fd, name, limit)
                if document:
                    previous.decode('utf8')
                    if b'\0' in previous:
                        raise ValueError('Binary files cannot be edited.')
                    mode = os.stat(name, dir_fd=fd, follow_symlinks=False).st_mode & 0o777
                if digest(previous) != expected_revision:
                    raise ProjectConflict('The disk file changed. Review incoming changes before saving.')
                # Retain every overwritten disk revision as a recoverable local copy.
                self.backups.mkdir(parents=True, exist_ok=True)
                backup = self.backups / (identity + '-' + digest(path.encode()) + '-' + digest(previous))
                if not backup.exists(): backup.write_bytes(previous)
                temporary = '.save-' + os.urandom(16).hex()
                target = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=fd)
                try:
                    with os.fdopen(target, 'wb') as output:
                        if document: os.fchmod(output.fileno(), mode)
                        output.write(content); output.flush(); os.fsync(output.fileno())
                    if digest(read_at(fd, name, limit)) != expected_revision:
                        raise ProjectConflict('The disk file changed during save. Your draft is retained.')
                    os.replace(temporary, name, src_dir_fd=fd, dst_dir_fd=fd)
                finally:
                    try: os.unlink(temporary, dir_fd=fd)
                    except FileNotFoundError: pass
        return self.read(identity, path, document=document)

    def file_action(self, identity, data):
        """Move source files without replacing a destination, or park them for undo."""
        action, path, target = data.get('action'), data.get('path'), data.get('target')
        revision = data.get('expected_revision')
        if action == 'mkdir':
            project = self.get(identity)
            values = parts(path)
            with self.lock, directory(self.root, parts(project['path'], root=True) + values[:-1], create=True) as parent:
                try:
                    os.mkdir(values[-1], 0o700, dir_fd=parent)
                except FileExistsError:
                    raise ProjectConflict('Folder already exists.')
            return {'path': path}
        if action == 'list':
            self.get(identity)
            return {'files': [dict(path=row['path'], token=row['id'], revision=row['revision'])
                              for row in self.trash.list(None) if row['project'] == identity]}
        if action not in ('move', 'trash', 'restore') or not isinstance(path, str) or extension(path) not in ('.py', '.qasm') + DOCUMENT_EXTENSIONS:
            raise ValueError('Choose a supported text file.')
        document = extension(path) in DOCUMENT_EXTENSIONS
        limit = DOCUMENT_LIMIT if document else TEXT_LIMIT
        if not isinstance(revision, str) or len(revision) != 64:
            raise ProjectConflict('Refresh before changing files.')
        if action == 'move' and (not isinstance(target, str) or target == path or extension(target) != extension(path)):
            raise ValueError('Choose a different path with the same extension.')
        with self.lock:
            if action == 'restore':
                token = data.get('token')
                item = self.trash.get(token) if isinstance(token, str) else None
                if (not item or item['project'] != identity or item['path'] != path
                        or item['revision'] != revision):
                    raise ProjectConflict('This recovery record is unavailable.')
                file = (self.create_document if document else self.write)(identity, path, item['source'])
                self.trash.delete(token)
                return {'file': file}
            with self.parent(identity, path, document=document) as (_, parent, name):
                if action == 'move':
                    with self.parent(identity, target, create=True, document=document) as (_, dest, leaf):
                        self._move_source(parent, name, dest, leaf, revision, limit)
                    return {'file': self.read(identity, target, document=document)}
                raw = read_at(parent, name, limit)
                if b'\0' in raw:
                    raise ValueError('Binary files cannot be edited.')
                if digest(raw) != revision:
                    raise ProjectConflict('File changed on disk. Review it before continuing.')
                # Commit the recovery copy first, including when the client loses its receipt.
                token = os.urandom(16).hex()
                self.trash.put(dict(id=token, project=identity, path=path, source=raw.decode('utf-8'),
                                    revision=revision))
                if read_at(parent, name, limit) != raw:
                    raise ProjectConflict('The file changed during deletion. A recovery copy was kept.')
                os.unlink(name, dir_fd=parent)
                return {'token': token}

    @staticmethod
    def _move_source(parent, name, dest, leaf, revision, limit):
        content = read_at(parent, name, limit)
        content.decode('utf-8')
        if b'\0' in content: raise ValueError('Binary files cannot be edited.')
        if digest(content) != revision:
            raise ProjectConflict('File changed on disk. Review it before continuing.')
        # Atomic exclusive destination creation, including when another editor races us.
        try:
            os.link(name, leaf, src_dir_fd=parent, dst_dir_fd=dest, follow_symlinks=False)
        except FileExistsError:
            raise ProjectConflict('A file already exists at the destination.')
        src = os.stat(name, dir_fd=parent, follow_symlinks=False)
        dst = os.stat(leaf, dir_fd=dest, follow_symlinks=False)
        if (not stat.S_ISREG(src.st_mode) or not os.path.samestat(src, dst)
                or digest(read_at(dest, leaf, limit)) != revision):
            raise ProjectConflict('File changed during move. Review both locations.')
        os.unlink(name, dir_fd=parent)

    @staticmethod
    def _stamp(info):
        return info.st_dev, info.st_ino, info.st_mtime_ns, info.st_ctime_ns, info.st_size

    def _children(self, identity, folder, fd):
        key = (identity, folder)
        stamp = self._stamp(os.fstat(fd))
        with self._index_lock:
            previous = self._directories.get(key)
            if previous and previous[0] == stamp:
                self._directories.move_to_end(key)
                return previous[1]
        folders, files = [], []
        with os.scandir(fd) as entries:
            for entry in entries:
                name = entry.name
                if name.startswith('.') or name in IGNORED: continue
                path = folder + '/' + name if folder else name
                try:
                    parts(path)
                    path.encode('utf8')
                    if entry.is_dir(follow_symlinks=False):
                        folders.append(path)
                    elif extension(name) in ('.py', '.qasm', '.fqx') + DOCUMENT_EXTENSIONS and entry.is_file(follow_symlinks=False):
                        files.append(path)
                except (FileNotFoundError, ValueError):
                    continue
        listing = (sorted(folders, key=str.casefold), sorted(files, key=str.casefold))
        if self._stamp(os.fstat(fd)) == stamp:
            with self._index_lock:
                old = self._directories.pop(key, None)
                if old: self._entry_count -= sum(map(len, old[1]))
                self._directories[key] = stamp, listing
                self._entry_count += len(folders) + len(files)
                while self._entry_count > 200000 or len(self._directories) > 8192:
                    _, (_, removed) = self._directories.popitem(last=False)
                    self._entry_count -= sum(map(len, removed))
        return listing

    def _document_entry(self, identity, fd, path, info):
        item = dict(path=path, size=info.st_size, kind='document')
        if info.st_size > DOCUMENT_LIMIT:
            return item
        key = identity, path, self._stamp(info)
        with self._index_lock:
            if key in self._document_versions:
                return self._document_versions[key]
        try:
            raw = read_at(fd, path.rsplit('/', 1)[-1], DOCUMENT_LIMIT)
            raw.decode('utf8')
            if b'\0' not in raw:
                item['revision'] = digest(raw)
        except (OSError, ValueError):
            pass
        with self._index_lock:
            self._document_versions[key] = item
            if len(self._document_versions) > 2048:
                self._document_versions.popitem(last=False)
        return item

    def _explorer_file(self, identity, fd, path):
        name = path.rsplit('/', 1)[-1]
        info = os.stat(name, dir_fd=fd, follow_symlinks=False)
        if not stat.S_ISREG(info.st_mode): return None
        if extension(name) in DOCUMENT_EXTENSIONS:
            return self._document_entry(identity, fd, path, info)
        artifact = extension(name) == '.fqx'
        item = dict(path=path, size=info.st_size, kind='artifact' if artifact else 'source')
        if artifact or info.st_size > TEXT_LIMIT: return item
        _, item['revision'] = self._observe_source(identity, path, fd, name, info)
        return item

    def _observe_source(self, identity, path, fd, name, info):
        key = (identity, path)
        stamp = self._stamp(info)
        with self._index_lock:
            cached = self._observed.get(key)
            if cached and cached[0] == stamp:
                self._observed.move_to_end(key)
                return cached[1]
        raw = read_at(fd, name, TEXT_LIMIT)
        result = raw.decode('utf-8'), digest(raw)
        with self._index_lock:
            self._observed[key] = stamp, result
            if len(self._observed) > 512:
                self._observed.popitem(last=False)
        return result

    def browse(self, identity, folder='', limit=100, query='', version='', names=False,
               offset=0, reveal=''):
        """A shallow listing, or a names-only index for explicit file searches."""
        project = self.get(identity)
        root = parts(project['path'], root=True)
        local = parts(folder) if folder else []
        limit = max(1, min(int(limit), 100000))
        offset = max(0, int(offset))
        query = query.strip().casefold()
        if names == "local":
            with directory(self.root, root + local) as fd:
                folders, files = self._children(identity, folder, fd)
                return dict(paths=folders + files)
        if query or names:
            queue, paths, errors = [''], [], []
            for prefix in queue:
                try:
                    with directory(self.root, root + (parts(prefix) if prefix else [])) as fd:
                        children, files = self._children(identity, prefix, fd)
                        queue.extend(children)
                        paths.extend(p for p in files if query in p.casefold())
                except OSError:
                    errors.append(prefix)
                if len(queue) + len(paths) > 200000:
                    raise ValueError('Open a smaller folder to search more than 200000 paths.')
            if names: return dict(paths=paths, errors=errors)
            folders, files = [], paths
        else:
            with directory(self.root, root + local) as fd:
                folders, files = self._children(identity, folder, fd)
            errors = []
        total = len(folders) + len(files)
        if offset >= total:
            offset = 0
        end = offset + limit
        shown = folders[offset:end]
        visible = files[max(0, offset - len(folders)):max(0, end - len(folders))]
        # Reveal only an enumerated child. Never open a supplied path directly.
        if reveal and not query:
            if reveal not in shown and reveal in folders:
                shown.append(reveal)
            elif reveal not in visible and reveal in files:
                visible.append(reveal)
        result = dict(folders=shown, files=[], total=total, offset=offset, errors=errors)
        with directory(self.root, root + local) as fd:
            for path in visible:
                try:
                    if query:
                        with directory(self.root, root + parts(path)[:-1]) as parent:
                            item = self._explorer_file(identity, parent, path)
                    else:
                        item = self._explorer_file(identity, fd, path)
                    if item: result['files'].append(item)
                except (ValueError, OSError, ProjectConflict):
                    result['files'].append(dict(path=path, kind='source', size=0))
        current = digest(json.dumps(result, separators=(',', ':')).encode())
        return {'version': current} if version == current else dict(result, version=current)

    def tree(self, identity, sources=False, *, observe=False):
        project = self.get(identity)
        files, content, errors, folders = [], {}, [], []
        pending_documents = {}
        visited = 0
        truncated = False
        def scan(fd, prefix=''):
            nonlocal visited, truncated
            for name in sorted(os.listdir(fd)):
                if name.startswith('.') or name in IGNORED: continue
                visited += 1
                if visited > 1024 or len(files) >= 128:
                    truncated = True; return
                path = prefix + name
                info = os.stat(name, dir_fd=fd, follow_symlinks=False)
                if stat.S_ISDIR(info.st_mode):
                    folders.append(path)
                elif not sources and stat.S_ISREG(info.st_mode) and extension(path) in DOCUMENT_EXTENSIONS:
                    try:
                        parts(path)
                        path.encode('utf8')
                    except ValueError:
                        continue
                    pending_documents.setdefault(prefix, []).append((path, info))
                elif stat.S_ISREG(info.st_mode) and extension(path) in ('.py', '.qasm', '.fqx'):
                    item = {'path': path, 'size': info.st_size, 'kind': 'artifact' if extension(path) == '.fqx' else 'source'}
                    if item['kind'] == 'source':
                        try:
                            if observe:
                                content[path], item['revision'] = self._observe_source(identity, path, fd, name, info)
                            else:
                                raw = read_at(fd, name, TEXT_LIMIT)
                                content[path] = raw.decode('utf-8'); item['revision'] = digest(raw)
                        except (ValueError, OSError) as error: errors.append(path + ': ' + str(error))
                    files.append(item)
        # Visit shallow entries first so a large dependency tree cannot hide
        # its siblings. Reopen each component without following symlinks.
        root = parts(project['path'], root=True)
        with directory(self.root, root) as fd:
            scan(fd)
        cursor = 0
        while not truncated and cursor < len(folders):
            path = folders[cursor]
            cursor += 1
            try:
                with directory(self.root, root + path.split('/')) as fd:
                    scan(fd, path + '/')
            except OSError:
                errors.append(path + ': unavailable directory')
        files.sort(key=lambda item: item['path'])
        result = {**project, 'files': files, 'folders': folders, 'snapshot_hash': manifest_hash(content), 'truncated': truncated, 'errors': errors}
        if sources: result['sources'] = content
        elif pending_documents and not truncated:
            # A truncated tree uses shallow listings. Avoid reading and hashing
            # documents that would be discarded from its initial snapshot.
            documents = []
            for prefix, entries in pending_documents.items():
                try:
                    with directory(self.root, root + (prefix[:-1].split('/') if prefix else [])) as fd:
                        for path, info in entries:
                            documents.append(self._document_entry(identity, fd, path, info))
                except OSError:
                    errors.append(prefix + ': unavailable directory')
            result['documents'] = documents
        return result

    def snapshot(self, identity, entry, source=None, expected_revision=None, expected_hash=None):
        parts(entry)
        if extension(entry) != '.py': raise ValueError('Choose a Python entry file.')
        tree = self.tree(identity, sources=True)
        files = tree.pop('sources')
        scoped = tree['truncated'] or bool(tree['errors']) or len(files) > FILE_LIMIT or sum(len(s.encode()) for s in files.values()) > BUNDLE_LIMIT
        if scoped:
            # A reviewed whole-project hash must never authorize a partial run.
            if not expected_revision or expected_hash is not None or tree['path'].startswith('notebook-copies/'):
                raise ValueError('Use a smaller project: at most 64 readable source files and 512 KiB of text.')
            from .project_inputs import entry_inputs
            files = entry_inputs(self, identity, entry, source, expected_revision)
            tree['snapshot_hash'] = manifest_hash(files)
        if entry not in files: raise FileNotFoundError('Python entry file not found.')
        if expected_revision is not None and digest(files[entry].encode()) != expected_revision:
            raise ProjectConflict('The entry file changed on disk. Review incoming changes before running.')
        if expected_hash is not None and tree['snapshot_hash'] != expected_hash:
            raise ProjectConflict('Project inputs changed. Inspect the project again before running.')
        disk_hash = tree['snapshot_hash']
        if source is not None:
            if not isinstance(source, str) or len(source.encode()) > TEXT_LIMIT: raise ValueError('Entry draft exceeds 32 KiB.')
            files[entry] = source
        if sum(len(text.encode()) for text in files.values()) > BUNDLE_LIMIT: raise ValueError('Project input snapshot exceeds 512 KiB.')
        return {'files': files, 'entry': entry, 'project': {
            'id': identity, 'name': tree['name'], 'path': tree['path'], 'entry': entry,
            **({'scope': 'imports'} if scoped else {}),
            'disk_hash': disk_hash, 'snapshot_hash': manifest_hash(files),
            'files': [{'path': path, 'sha256': digest(text.encode())} for path, text in sorted(files.items())]}}

    def artifact(self, identity, path, experiments):
        if extension(path) != '.fqx': raise ValueError('Select a .fqx archive.')
        with self.parent(identity, path) as (_, fd, name): content = read_at(fd, name, 16 * 1024 * 1024)
        return experiments.import_file(content, name)
