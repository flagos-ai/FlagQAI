"""Project-scoped Git review and revision-checked source checkpoints."""
from difflib import SequenceMatcher
import io
import json
import os
import re
import tempfile
from pathlib import Path
import sqlite3
import subprocess
import time
import zlib
from . import turn_reviews, worktrees

from .projects import DOCUMENT_LIMIT, DOCUMENT_EXTENSIONS, ProjectConflict, TEXT_LIMIT, digest, directory, extension, parts, read_at


GIT_EXTENSIONS = ('.py', '.qasm') + DOCUMENT_EXTENSIONS
GIT_PATH_LIMIT = 256
GIT_BLOB_BATCH = 8 * 1024 * 1024


def review_text(raw, compact):
    if b'\0' in raw:
        raise ValueError('Binary source.')
    text = raw.decode('utf8')
    if compact and len(raw) > TEXT_LIMIT:
        return {'digest': digest(raw)}
    return text


def review_revision(row):
    def version(value):
        if isinstance(value, dict):
            return value['digest']
        return None if value is None else digest(value.encode())
    return digest(json.dumps([row['path'], row['area'], row['status'],
                              version(row['before']), version(row['after'])]).encode())


class GitUnavailable(ValueError):
    pass


def git_lines(source):
    # Git only splits on LF. Keep CRs and the absence of a final newline.
    lines = source.split('\n')
    return [s + '\n' for s in lines[:-1]] + ([lines[-1]] if lines[-1] else [])


def line_ranges(before, after):
    old, new = git_lines(before), git_lines(after)
    return [[a, b, c, d] for kind, a, b, c, d in
            SequenceMatcher(None, old, new).get_opcodes() if kind != 'equal']


def select_lines(row, selection, stage):
    # Negative numbers refer to red lines, positive numbers to green lines.
    if not isinstance(selection, list) or not selection or not all(type(n) is int for n in selection):
        raise ValueError('Choose changed lines.')
    wanted = set(selection)
    if len(wanted) != len(selection):
        raise ValueError('Duplicate line.')
    old, new = git_lines(row['before']), git_lines(row['after'])
    keep, offset = [], 0
    for a, b, c, d in row['ranges']:
        keep.extend(old[offset:a])
        for i in range(a, b):
            if (-(i+1) in wanted) != stage:
                keep.append(old[i])
            wanted.discard(-(i+1))
        for j in range(c, d):
            if (j+1 in wanted) == stage:
                keep.append(new[j])
            wanted.discard(j+1)
        offset = b
    keep.extend(old[offset:])
    if wanted or any(not line.endswith('\n') for line in keep[:-1]):
        raise ValueError('Choose changed lines, including both sides of a final newline change.')
    text = ''.join(keep)
    if len(text.encode()) > DOCUMENT_LIMIT:
        raise ValueError('Selected lines exceed the source size limit.')
    return text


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

    def git(self, *args, optional=False, payload=None):
        env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
        env.update(GIT_TERMINAL_PROMPT='0', GIT_CEILING_DIRECTORIES=str(self.workspace.parent),
                   GIT_OPTIONAL_LOCKS='0', GIT_NO_LAZY_FETCH='1')
        try:
            result = subprocess.run(['git', '--no-pager', '--literal-pathspecs',
                                     '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null',
                                     '-C', str(self.root), *args], env=env, input=payload,
                                    stdin=subprocess.DEVNULL if payload is None else None,
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=12)
        except (OSError, subprocess.TimeoutExpired) as error:
            raise GitUnavailable('Git unavailable or timed out.') from error
        if result.returncode and not (args[:2] == ('diff', '--no-index') and result.returncode == 1):
            if optional:
                return None
            raise GitUnavailable('Git could not complete this operation. Check the index and refresh.')
        return result.stdout

    def blobs(self, keys, compact=False):
        """Check immutable IDs and sizes before reading bounded batches."""
        if not keys:
            return {}
        specs = ''.join(ref + ':' + (self.prefix / path).as_posix() + '\n' for ref, path in keys)
        meta = self.git('cat-file', '--batch-check', payload=specs.encode()).split(b'\n')
        bounded, result, size = {}, {}, 0
        for key, item in zip(keys, meta):
            fields = item.split()
            if len(fields) != 3 or fields[1] != b'blob' or not fields[2].isdigit():
                continue
            length = int(fields[2])
            if length > DOCUMENT_LIMIT:
                continue
            if size + length > GIT_BLOB_BATCH:
                result.update(self.read_batch(bounded, compact))
                bounded, size = {}, 0
            bounded[key] = fields[0]
            size += length
        if bounded:
            result.update(self.read_batch(bounded, compact))
        return result

    def read_batch(self, bounded, compact):
        # Use the immutable IDs checked above even if the index changes.
        payload = b''.join(oid + b'\n' for oid in bounded.values())
        stream = io.BytesIO(self.git('cat-file', '--batch', payload=payload))
        result = {}
        for key, oid in bounded.items():
            header = stream.readline().split()
            if len(header) != 3 or header[:2] != [oid, b'blob']:
                raise GitUnavailable('Git contents changed. Refresh the comparison.')
            raw = stream.read(int(header[2]))
            if stream.read(1) != b'\n':
                raise GitUnavailable('Incomplete Git comparison. Refresh.')
            try:
                result[key] = review_text(raw, compact)
            except ValueError:
                pass
        return result

    def changes(self, sources, only=None):
        head = self.git('rev-parse', '--verify', 'HEAD', optional=True)
        branch = self.git('symbolic-ref', '--short', '-q', 'HEAD', optional=True)
        result = dict(branch=(branch or b'Detached HEAD').decode().strip(),
                      head=head.decode().strip() if head else '', changes=[], skipped=0)
        entries = self.git('status', '--porcelain=v1', '-z', '--untracked-files=all',
                           '--no-renames', '--', only or '.').split(b'\0')
        pending, keys = [], []
        for entry in entries:
            if not entry:
                continue
            try:
                path = Path(entry[3:].decode()).relative_to(self.prefix).as_posix()
                if only and path != only:
                    continue
                parts(path)
                if not path.lower().endswith(GIT_EXTENSIONS) or len(pending) >= GIT_PATH_LIMIT:
                    raise ValueError()
                x, y = entry[:2].decode()
                if x+y == '??':
                    x, y = ' ', '?'
                elif x+y != ' A' and (x not in ' AMD' or y not in ' MD' or x+y in ('DD', 'AA')):
                    raise ValueError()
                working = sources.get(path)
                if working is None and y not in (' ', 'D'):
                    # The execution manifest may not include this changed file.
                    values = parts(path)
                    with directory(self.workspace, list(self.root.relative_to(self.workspace).parts) + values[:-1]) as fd:
                        working = review_text(read_at(fd, values[-1], DOCUMENT_LIMIT), only is None)
                if working is not None and '\0' in working:
                    raise ValueError()
                pending.append((path, x, y, working))
                if x != 'D' and y not in ('?', 'A'):
                    keys.append(('', path))
                if x in 'MD':
                    keys.append(('HEAD', path))
            except (OSError, ValueError):
                result['skipped'] += 1
        blobs = self.blobs(keys, compact=only is None)
        for path, x, y, working in pending:
            try:
                staged = None if x == 'D' or y in ('?', 'A') else blobs['', path]
                base = None if x == 'A' else blobs['HEAD', path] if x in 'MD' else staged
                if x != ' ':
                    result['changes'].append(dict(path=path, area='Staged', status=x, before=base, after=staged))
                if y != ' ':
                    result['changes'].append(dict(path=path, area='Changes', status=y, before=staged, after=working))
            except KeyError:
                result['skipped'] += 1
        for row in result['changes']:
            if isinstance(row['before'], dict) or isinstance(row['after'], dict):
                row['deferred'] = review_revision(row)
                for side in ('before', 'after'):
                    if row[side] is not None:
                        row[side] = ''
            elif not only and row['status'] == 'M' and row['before'] != row['after']:
                row['ranges'] = line_ranges(row['before'], row['after'])
        if not only:
            result['token'] = digest(json.dumps(result, sort_keys=True).encode())
        return result

    def large_ranges(self, before, after):
        # Git handles repetitive inputs without SequenceMatcher's quadratic
        # worst case. Compare the exact reviewed bytes, not mutable paths.
        with tempfile.TemporaryDirectory(prefix='fq-diff-') as folder:
            left, right = Path(folder) / 'before', Path(folder) / 'after'
            left.write_bytes(before.encode())
            right.write_bytes(after.encode())
            patch = self.git('diff', '--no-index', '--no-color', '--no-ext-diff', '--no-textconv',
                             '--text', '--histogram', '--unified=0', '--inter-hunk-context=0',
                             '--', str(left), str(right))
        ranges = []
        for match in re.finditer(rb'^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@', patch, re.M):
            a, n, b, m = (int(x or b'1') for x in match.groups())
            a -= int(n > 0)
            b -= int(m > 0)
            ranges.append([a, a+n, b, b+m])
        if not ranges:
            raise GitUnavailable('Cannot compare these revisions. Refresh the comparison.')
        return ranges

    def detail(self, path, area, revision):
        parts(path)
        if area not in ('Changes', 'Staged') or not path.lower().endswith(GIT_EXTENSIONS):
            raise ValueError('Choose a supported Git change.')
        for row in self.changes({}, only=path)['changes']:
            if row['area'] == area and review_revision(row) == revision:
                if row['status'] == 'M' and row['before'] != row['after']:
                    row['ranges'] = self.large_ranges(row['before'], row['after'])
                return row
        raise ProjectConflict('Git or disk contents changed. Refresh and review again.')

    def update(self, status, data):
        if data.get('token') != status['token']:
            raise ProjectConflict('Git or disk contents changed. Refresh and review again.')
        stage = data['action'] == 'stage'
        allowed = {f['path'] for f in status['changes'] if f['area'] == ('Changes' if stage else 'Staged')}
        paths = data.get('paths')
        if not isinstance(paths, list) or not 1 <= len(paths) <= GIT_PATH_LIMIT or not all(isinstance(p, str) and p in allowed for p in paths):
            raise ValueError('Choose files from one change group.')
        if 'lines' in data:
            area = 'Changes' if stage else 'Staged'
            row = next(r for r in status['changes'] if r['path'] == paths[0] and r['area'] == area)
            if row.get('deferred'):
                row = self.detail(row['path'], area, row['deferred'])
            if len(paths) != 1 or not row.get('ranges'):
                raise ValueError('Choose one modified text file.')
            self.update_lines(row, data['lines'], stage)
        elif stage:
            self.git('add', '-A', '--', *paths)
        elif status['head']:
            self.git('restore', '--staged', '--', *paths)
        else:
            self.git('update-index', '--force-remove', '--', *paths)

    def update_lines(self, row, selection, stage):
        path = row['path']
        current = row['before'] if stage else row['after']
        target = select_lines(row, selection, stage)
        if current == target:
            raise ValueError('The selected lines leave the index unchanged.')
        mode = self.git('ls-files', '--stage', '-z', '--', path).split(b' ', 1)[0]
        if mode not in (b'100644', b'100755'):
            raise ValueError('Choose a tracked regular file.')
        if stage:
            # Never partially stage raw text when Git would transform it.
            content = row['after'].encode()
            converted = self.git('hash-object', '--path=' + path, '--stdin', payload=content)
            raw = self.git('hash-object', '--no-filters', '--stdin', payload=content)
            if converted != raw:
                raise ValueError('Git converts this file. Stage the whole file instead.')
        # A complete preimage lets Git verify the index under its own lock.
        # No patch content or file headers are accepted from the client.
        def side(prefix, lines):
            return ''.join(prefix + line + ('' if line.endswith('\n') else '\n\\ No newline at end of file\n')
                           for line in lines)
        old, new = git_lines(current), git_lines(target)
        left, right = (json.dumps(p + (self.prefix / path).as_posix(), ensure_ascii=False) for p in ('a/', 'b/'))
        patch = (f'diff --git {left} {right}\n--- {left}\n+++ {right}\n'
                 f'@@ -{int(bool(old))},{len(old)} +{int(bool(new))},{len(new)} @@\n'
                 + side('-', old) + side('+', new))
        self.git('apply', '--cached', '--whitespace=nowarn', '-', payload=patch.encode())
        if self.blobs([('', path)]).get(('', path)) != target:
            raise ProjectConflict('The index changed. Refresh to review the staged lines.')


class SourceControl:
    def __init__(self, reviews):
        self.reviews = reviews
        self.projects = reviews.projects
        self.path = reviews.path
        with sqlite3.connect(self.path) as db:
            turn_reviews.initialize(db)
            worktrees.initialize(db)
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
        # Source points are used by the Python/QASM editor only. Chat reviews
        # keep their own before/after images for ordinary documents.
        self.save(identity, label, {p: v for p, v in sources.items() if extension(p) not in DOCUMENT_EXTENSIONS})

        def write(path, text, revision):
            if extension(path) not in DOCUMENT_EXTENSIONS:
                return self.projects.write(identity, path, text, revision)
            if revision is None:
                return self.projects.create_document(identity, path, text)
            return self.projects.write(identity, path, text, revision, document=True)

        written = []
        try:
            with sqlite3.connect(self.path) as db:
                for path in paths:
                    expected = digest(sources[path].encode()) if path in sources else None
                    # Only a task or chat undo can supply a tombstone for a newly created file.
                    if target[path] is None:
                        with self.projects.parent(identity, path, document=extension(path) in DOCUMENT_EXTENSIONS) as (_, fd, name):
                            if digest(read_at(fd, name, TEXT_LIMIT)) != expected:
                                raise ProjectConflict('New file changed before undo: ' + path)
                            os.unlink(name, dir_fd=fd)
                        written.append(dict(path=path, revision=None))
                        db.execute('DELETE FROM heads WHERE id=?', ('project:'+identity+':'+path,))
                        continue
                    item = write(path, target[path], expected)
                    if item['source'] != target[path]:
                        raise ProjectConflict('Concurrent change to '+path)
                    written.append(dict(item, expected=expected or ''))
                    if extension(path) not in DOCUMENT_EXTENSIONS:
                        self.reviews.observe(db, item, True)
        except Exception:
            failed = []
            for item in reversed(written):
                path = item['path']
                try:
                    if path in sources:
                        write(path, sources[path], item['revision'])
                    else:
                        with self.projects.parent(identity, path, document=extension(path) in DOCUMENT_EXTENSIONS) as (_, fd, name):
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
        # Advisory scans never write or authorize a merge. Keep editor saves
        # responsive while walking multiple independent checkouts.
        if action == 'turn-overlaps':
            return turn_reviews.handle(self, identity, data)
        with self.projects.lock:
            if action == 'worktree-create':
                project = self.projects.get(identity)
                automatic = data.get('automatic') is True
                if automatic and not os.path.lexists(Path(project['root']) / '.git'):
                    return dict(cwd=None)
                with sqlite3.connect(self.path) as db:
                    turn_reviews.check_capacity(db, identity)
                return worktrees.create(self, identity, Repository(self.projects.root, project), automatic=automatic)
            if action == 'diff':
                repo = Repository(self.projects.root, self.projects.get(identity))
                return repo.detail(data.get('path'), data.get('area'), data.get('revision'))
            if isinstance(action, str) and action.startswith("turn-"):
                return turn_reviews.handle(self, identity, data)
            tree = self.projects.tree(identity, sources=True)
            sources = tree['sources']
            incomplete = bool(tree['errors'] or tree['truncated'])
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
