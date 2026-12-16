"""Project-scoped Git review and revision-checked source checkpoints."""
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import time
import zlib
from . import turn_reviews

from .projects import ProjectConflict, TEXT_LIMIT, digest, directory, parts, read_at


class GitUnavailable(ValueError):
    pass


class Repository:
    def __init__(self, workspace, project):
        self.root = Path(project['root'])
        expected = workspace.joinpath(*parts(project['path'], root=True))
        if self.root != expected or self.root.resolve() != expected:
            raise ValueError('Project directory changed. Reopen the project.')
        self.workspace = workspace
        top = self.git('rev-parse', '--show-toplevel', optional=True)
        if not top:
            raise GitUnavailable('No Git repository in this project.')
        try:
            self.prefix = self.root.relative_to(Path(top.decode().strip()))
            Path(top.decode().strip()).relative_to(workspace)
            for flag in ('--git-dir', '--git-common-dir'):
                location = self.git('rev-parse', flag).decode().strip()
                (self.root / location).resolve().relative_to(workspace)
        except ValueError:
            raise GitUnavailable('The repository root is outside this workspace.')

    def git(self, *args, optional=False):
        env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
        env.update(GIT_TERMINAL_PROMPT='0', GIT_CEILING_DIRECTORIES=str(self.workspace.parent),
                   GIT_OPTIONAL_LOCKS='0', GIT_NO_LAZY_FETCH='1')
        try:
            result = subprocess.run(['git', '--no-pager', '--literal-pathspecs',
                                     '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null',
                                     '-C', str(self.root), *args], env=env, stdin=subprocess.DEVNULL,
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=12)
        except (OSError, subprocess.TimeoutExpired) as error:
            raise GitUnavailable('Git unavailable or timed out.') from error
        if result.returncode:
            if optional:
                return None
            raise GitUnavailable('Git could not complete this operation. Check the index and refresh.')
        return result.stdout

    def blob(self, ref, path):
        spec = ref + ':' + (self.prefix / path).as_posix()
        size = self.git('cat-file', '-s', spec, optional=True)
        if size is None or int(size) > TEXT_LIMIT:
            raise GitUnavailable('Missing or oversized Git source.')
        raw = self.git('cat-file', 'blob', spec)
        if b'\0' in raw:
            raise GitUnavailable('Binary source.')
        return raw.decode('utf8')

    def changes(self, sources):
        head = self.git('rev-parse', '--verify', 'HEAD', optional=True)
        branch = self.git('symbolic-ref', '--short', '-q', 'HEAD', optional=True)
        result = dict(branch=(branch or b'Detached HEAD').decode().strip(),
                      head=head.decode().strip() if head else '', changes=[], skipped=0)
        entries = self.git('status', '--porcelain=v1', '-z', '--untracked-files=all',
                           '--no-renames', '--', '.').split(b'\0')
        for entry in entries:
            if not entry:
                continue
            try:
                path = Path(entry[3:].decode()).relative_to(self.prefix).as_posix()
                parts(path)
                if not path.lower().endswith(('.py', '.qasm')) or len(result['changes']) >= 128:
                    raise ValueError()
                x, y = entry[:2].decode()
                if x+y == '??':
                    x, y = ' ', '?'
                elif x not in ' AMD' or y not in ' MD' or x+y in ('DD', 'AA'):
                    raise ValueError()
                working = sources.get(path)
                if working is None and y != 'D' and x != 'D':
                    raise ValueError()
                staged = None if x == 'D' or y == '?' else self.blob('', path)
                base = None if x == 'A' or y == '?' else self.blob('HEAD', path) if x != ' ' else staged
                if x != ' ':
                    result['changes'].append(dict(path=path, area='Staged', status=x, before=base, after=staged))
                if y != ' ':
                    result['changes'].append(dict(path=path, area='Changes', status=y, before=staged, after=working))
            except (UnicodeError, ValueError):
                result['skipped'] += 1
        result['token'] = digest(json.dumps(result, sort_keys=True).encode())
        return result

    def update(self, status, data):
        if data.get('token') != status['token']:
            raise ProjectConflict('Git or disk contents changed. Refresh and review again.')
        stage = data['action'] == 'stage'
        allowed = {f['path'] for f in status['changes'] if f['area'] == ('Changes' if stage else 'Staged')}
        paths = data.get('paths')
        if not isinstance(paths, list) or not 1 <= len(paths) <= 128 or not all(isinstance(p, str) and p in allowed for p in paths):
            raise ValueError('Choose files from one change group.')
        if stage:
            self.git('add', '-A', '--', *paths)
        elif status['head']:
            self.git('restore', '--staged', '--', *paths)
        else:
            self.git('update-index', '--force-remove', '--', *paths)


class SourceControl:
    def __init__(self, reviews):
        self.reviews = reviews
        self.projects = reviews.projects
        self.path = reviews.path
        with sqlite3.connect(self.path) as db:
            turn_reviews.initialize(db)
            db.execute('''CREATE TABLE IF NOT EXISTS source_points (
                id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT, label TEXT,
                stamp INTEGER, files INTEGER, contents BLOB)''')

    def save(self, identity, label, sources):
        if not isinstance(label, str) or not 1 <= len(label.strip()) <= 80:
            raise ValueError('Enter a checkpoint name up to 80 characters.')
        content = zlib.compress(json.dumps(sources, ensure_ascii=False).encode())
        with sqlite3.connect(self.path) as db:
            db.execute('INSERT INTO source_points(project,label,stamp,files,contents) VALUES(?,?,?,?,?)',
                       (identity, label.strip(), time.time_ns()//1000000, len(sources), content))
            db.execute('DELETE FROM source_points WHERE project=? AND id NOT IN '
                       '(SELECT id FROM source_points WHERE project=? ORDER BY id DESC LIMIT 20)',
                       (identity, identity))

    def restore(self, identity, sources, target, paths, label='Before restore'):
        # Validate the whole selection before changing any file. Every write rechecks its revision.
        valid = {path for path in target if target[path] != sources.get(path)}
        if (not isinstance(paths, list) or not paths or len(paths) > 128
                or not all(isinstance(p, str) for p in paths)
                or len(set(paths)) != len(paths) or not set(paths) <= valid):
            raise ValueError('Choose changed files from this checkpoint.')
        self.save(identity, label, sources)
        written = []
        try:
            with sqlite3.connect(self.path) as db:
                for path in paths:
                    expected = digest(sources[path].encode()) if path in sources else None
                    # Only a task or chat undo can supply a tombstone for a newly created file.
                    if target[path] is None:
                        with self.projects.parent(identity, path) as (_, fd, name):
                            if digest(read_at(fd, name, TEXT_LIMIT)) != expected:
                                raise ProjectConflict('New file changed before undo: ' + path)
                            os.unlink(name, dir_fd=fd)
                        written.append(dict(path=path, revision=None))
                        db.execute('DELETE FROM heads WHERE id=?', ('project:'+identity+':'+path,))
                        continue
                    item = self.projects.write(identity, path, target[path], expected)
                    if item['source'] != target[path]:
                        raise ProjectConflict('Concurrent change to '+path)
                    written.append(dict(item, expected=expected or ''))
                    self.reviews.observe(db, item, True)
        except Exception:
            failed = []
            for item in reversed(written):
                path = item['path']
                try:
                    if path in sources:
                        self.projects.write(identity, path, sources[path], item['revision'])
                    else:
                        with self.projects.parent(identity, path) as (_, fd, name):
                            if digest(read_at(fd, name, TEXT_LIMIT)) != item['revision']:
                                raise ProjectConflict(path)
                            os.unlink(name, dir_fd=fd)
                except (ValueError, OSError):
                    failed.append(path)
            if failed:
                raise ProjectConflict('Concurrent changes retained. Inspect '+', '.join(failed))
            raise
        return written

    def handle(self, identity, data):
        action = data.get('action')
        with self.projects.lock:
            tree = self.projects.tree(identity, sources=True)
            sources = tree['sources']
            incomplete = bool(tree['errors'] or tree['truncated'])
            if isinstance(action, str) and action.startswith("turn-"):
                return turn_reviews.handle(self, identity, data, sources, incomplete)
            if action in ('save', 'restore', 'save-drafts'):
                if incomplete:
                    raise ValueError('Incomplete project scan. Resolve file limits before saving or restoring.')
                if tree['snapshot_hash'] != data.get('hash'):
                    raise ProjectConflict('Project changed. Refresh the comparison before continuing.')
            if action == 'save-drafts':
                files = data.get('files')
                if not isinstance(files, list) or not 1 <= len(files) <= 128:
                    raise ValueError('Choose up to 128 project drafts.')
                target = {}
                for item in files:
                    path, source = item.get('path'), item.get('source')
                    if path not in sources or digest(sources[path].encode()) != item.get('revision'):
                        raise ProjectConflict('A project file changed. Refresh before saving.')
                    if path in target or not isinstance(source, str) or len(source.encode()) > TEXT_LIMIT:
                        raise ValueError('Invalid source or repeated path.')
                    target[path] = source
                return {'files': self.restore(identity, sources, target, list(target), 'Before saving drafts')}
            if action == 'save':
                self.save(identity, data.get('label'), sources)
                return {'ok': True}
            if action in ('preview', 'restore'):
                with sqlite3.connect(self.path) as db:
                    row = db.execute('SELECT contents FROM source_points WHERE project=? AND id=?',
                                     (identity, data.get('point'))).fetchone()
                if not row:
                    raise ProjectConflict('Checkpoint no longer available. Refresh.')
                target = json.loads(zlib.decompress(row[0]))
                if action == 'restore':
                    return {'files': self.restore(identity, sources, target, data.get('paths'))}
                return dict(hash=tree['snapshot_hash'], incomplete=incomplete,
                            preserved=sorted(set(sources)-set(target)),
                            changes=[dict(path=p, area='Restore', status='M' if p in sources else 'A',
                                          before=sources.get(p), after=t)
                                     for p,t in target.items() if sources.get(p) != t])
            if action not in ('status', 'stage', 'unstage'):
                raise ValueError('Unknown source control operation.')
            try:
                repo = Repository(self.projects.root, tree)
                git = repo.changes(sources)
                if action != 'status':
                    repo.update(git, data)
                    return {'ok': True}
            except GitUnavailable as error:
                if action != 'status':
                    raise
                git = {'reason': str(error), 'changes': []}
            with sqlite3.connect(self.path) as db:
                db.row_factory = sqlite3.Row
                points = [dict(r) for r in db.execute(
                    'SELECT id,label,stamp,files FROM source_points WHERE project=? ORDER BY id DESC', (identity,))]
            return dict(hash=tree['snapshot_hash'], incomplete=incomplete, points=points, git=git)
