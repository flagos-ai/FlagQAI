"""Disk changes between submission and turn.end, scoped to a native conversation."""
import json
import os
import sqlite3
import time
import zlib

from .project_tasks import change
from . import worktrees
from .projects import (DOCUMENT_EXTENSIONS, DOCUMENT_LIMIT, IGNORED, TEXT_LIMIT, ProjectConflict,
                       digest, directory, extension, parts, read_at)


MAX_PENDING_TURNS = 8
TURN_ENTRY_LIMIT = 32768
TURN_FILE_LIMIT = 16384
TURN_BYTE_LIMIT = 48 * 1024 * 1024


def capture(projects, root, *, index=None, baseline=None):
    """Collect checkpoint sources, or change flags when comparing with a baseline.

    A stat match skips unchanged files during advisory polling only. The final
    checkpoint and merge always read the actual contents.
    """
    sources = {}
    folders = [[]]
    visited = total = 0
    while folders:
        folder = folders.pop()
        with directory(projects.root, root + folder) as fd, os.scandir(fd) as entries:
            for item in entries:
                name = item.name
                if name.startswith('.') or name in IGNORED:
                    continue
                visited += 1
                if visited > TURN_ENTRY_LIMIT:
                    raise ValueError(f'Chat checkpoint exceeds {TURN_ENTRY_LIMIT:,} entries. Open a smaller folder.')
                if item.is_dir(follow_symlinks=False):
                    folders.append(folder + [name])
                    continue
                if extension(name) not in ('.py', '.qasm') + DOCUMENT_EXTENSIONS or not item.is_file(follow_symlinks=False):
                    continue
                path = '/'.join(folder + [name])
                parts(path)
                path.encode('utf-8')
                if len(sources) >= TURN_FILE_LIMIT:
                    raise ValueError(f'Chat checkpoint exceeds {TURN_FILE_LIMIT:,} source files. Open a smaller folder.')
                try:
                    if index is not None or baseline is not None:
                        stat = item.stat(follow_symlinks=False)
                        signature = [stat.st_ino, stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size]
                        if baseline is not None:
                            previous = baseline.get(path)
                            if not previous or signature == previous[:4]:
                                sources[path] = not previous
                                continue
                    raw = read_at(fd, name, DOCUMENT_LIMIT)
                    if index is not None:
                        index[path] = [*signature, digest(raw)]
                    if baseline is not None:
                        sources[path] = digest(raw) != previous[4]
                        total += len(raw)
                        if total > TURN_BYTE_LIMIT:
                            raise ValueError('Live change scan limit exceeded.')
                        continue
                    if b'\0' in raw:
                        raise ValueError('Binary content cannot be reviewed.')
                    total += len(raw)
                    if total > TURN_BYTE_LIMIT:
                        raise ValueError(f'Chat checkpoint exceeds {TURN_BYTE_LIMIT // (1024 ** 2)} MiB. Open a smaller folder.')
                    # Oversized sources are guards only. Never send them to the
                    # diff editor or mistake a size transition for creation/deletion.
                    sources[path] = (raw.decode('utf-8') if len(raw) <= TEXT_LIMIT
                                     else {'digest': digest(raw)})
                except (ValueError, OSError) as error:
                    raise ValueError(f'{path}: {error}') from error
    return sources


def pack(value, *, level=-1):
    return zlib.compress(json.dumps(value, ensure_ascii=False).encode(), level)


def unpack(blob):
    return json.loads(zlib.decompress(blob))


def describe(path, before, after):
    item = change(path, before, after or '')
    item['after'] = after
    old, new = (before or '').splitlines(), (after or '').splitlines()
    item['removed'] = sum(max(0, min(len(old), b)-a) for a,b,_,_ in item['ranges'])
    item['added'] = sum(max(0, min(len(new), d)-c) for _,_,c,d in item['ranges'])
    return item


def decide(item, picks):
    if (not isinstance(picks, list) or len(picks) != len(item['ranges'])
            or any(type(k) is not bool for k in picks)):
        raise ValueError('Decide every block before applying.')
    if all(picks):
        return item['after']
    if not any(picks):
        return item['before']
    lines = item['before'].split('\n')
    new = item['after'].split('\n')
    for keep, (a,b,c,d) in reversed(list(zip(picks, item['ranges']))):
        if keep:
            lines[a:b] = new[c:d]
    result = '\n'.join(lines)
    if len(result.encode()) > TEXT_LIMIT:
        raise ValueError('Selected changes exceed 32 KiB.')
    return result


def block_picks(snapshot):
    return [[row.get(str(j), True) for j in range(len(item['ranges']))]
            for item, row in zip(snapshot['changes'], snapshot['blocks'])]


def review_block(control, db, key, status, snapshot, data):
    """Record one decision against the original diff, touching only its source file."""
    if (snapshot.get('origin') or status != data.get('status')
            or status not in ('review', 'reviewed')
            or snapshot.get('blockVersion') != data.get('blockVersion')
            or (status == 'reviewed' and 'blocks' not in snapshot)):
        raise ProjectConflict('Review changed. Reopen Changes.')
    changes = snapshot['changes']
    i, j, keep = data.get('file'), data.get('block'), data.get('keep')
    if (type(i) is not int or not 0 <= i < len(changes) or type(j) is not int
            or not 0 <= j < len(changes[i]['ranges']) or 'keep' not in data
            or (keep is not None and type(keep) is not bool)):
        raise ValueError('Choose one change block.')
    item = changes[i]
    path = item['path']
    if path != data.get('path') or extension(path) not in ('.py', '.qasm') or item['after'] is None:
        raise ValueError('Open this file in Changes.')
    blocks = snapshot.setdefault('blocks', [{} for _ in changes])
    row = blocks[i]
    if (str(j) in row) != (keep is None):
        raise ProjectConflict('Decision changed. Reopen Changes.')
    expected = decide(item, block_picks(snapshot)[i])
    disk = control.projects.read(key[0], path)
    if expected != disk['source'] or disk['revision'] != data.get('revision'):
        raise ProjectConflict('Later edits detected. Open Changes.')
    if keep is None:
        del row[str(j)]
    else:
        row[str(j)] = keep
    picks = block_picks(snapshot)
    selected = decide(item, picks[i])
    if selected is None:
        raise ProjectConflict('Review file deletion in Changes.')
    revision = disk['revision']
    if selected != expected:
        disk = control.projects.write(key[0], path, selected, revision)
        if disk['source'] != selected:
            raise ProjectConflict('Later edits detected. Open Changes.')
    control.reviews.observe(db, disk, True)
    done = all(len(r) == len(c['ranges']) for r, c in zip(blocks, changes))
    status = 'reviewed' if done else 'review'
    snapshot['blockVersion'] = os.urandom(16).hex()
    snapshot['picks'] = picks if done else None
    db.execute('UPDATE chat_turns SET status=?,contents=? WHERE project=? AND session=? AND message=?',
               (status, pack(snapshot), *key))
    return dict(file=dict(disk, expected=revision), status=status,
                blocks=blocks, blockVersion=snapshot['blockVersion'])


def merge_later(base, disk, selected):
    """Combine disjoint line edits against the same snapshot, never infer file identity."""
    if selected == base:
        return disk
    if None in (base, disk, selected):
        raise ProjectConflict('File created or deleted.')
    edits = []
    for source in (disk, selected):
        lines = source.split('\n')
        for a, b, c, d in change('', base, source)['ranges']:
            edits.append((a, b, lines[c:d]))
    edits.sort()
    result = base.split('\n')
    boundary = len(result) + 1
    for a, b, lines in reversed(edits):
        if b > boundary or a == boundary:
            raise ProjectConflict('Overlapping edits.')
        result[a:b] = lines
        boundary = a
    merged = '\n'.join(result)
    if len(merged.encode()) > TEXT_LIMIT:
        raise ProjectConflict('Merged file too large.')
    return merged


def initialize(db):
    db.execute('''CREATE TABLE IF NOT EXISTS chat_turns (
        project TEXT, session TEXT, message TEXT, stamp INTEGER, status TEXT,
        contents BLOB, PRIMARY KEY(project,session,message))''')

    if 'path_index' not in {col[1] for col in db.execute('PRAGMA table_info(chat_turns)')}:
        db.execute('ALTER TABLE chat_turns ADD COLUMN path_index BLOB')


def overlaps(control, project, root, sessions):
    if not isinstance(sessions, list) or not 2 <= len(sessions) <= 64 or any(
            not isinstance(s, str) or not 0 < len(s) <= 512 for s in sessions):
        raise ValueError('Choose between 2 and 64 conversations.')
    owners = {}
    pending = False
    incomplete = False
    with sqlite3.connect(control.path) as db:
        for session in dict.fromkeys(sessions):
            rows = db.execute(
                "SELECT status,path_index,CASE WHEN path_index IS NULL AND status='review' THEN contents END "
                "FROM chat_turns WHERE project=? AND session=? AND (status='review' OR "
                "(status='pending' AND rowid=(SELECT MAX(rowid) FROM chat_turns WHERE project=? AND session=?)))",
                (project, session, project, session)).fetchall()
            paths = set()
            for status, blob, legacy in rows:
                if status == 'review':
                    paths.update(unpack(blob) if blob else (c['path'] for c in unpack(legacy)['changes']))
                else:
                    pending = True
                    if not blob:
                        incomplete = True
                        continue
                    try:
                        checkout = worktrees.lookup(db, control, project, session)
                        before = unpack(blob)
                        live = capture(control.projects, checkout[0] if checkout else root, baseline=before)
                        paths.update(before.keys() - live.keys())
                        paths.update(path for path, changed in live.items() if changed)
                    except (OSError, ValueError):
                        incomplete = True
            isolated = db.execute('SELECT 1 FROM agent_worktrees WHERE project=? AND session=?',
                                  (project, session)).fetchone()
            for path in paths:
                owners.setdefault(path, {})[session] = session if isolated else None
    # A single write can appear in every checkpoint sharing a directory.
    shared = [dict(path=path, sessions=sorted(items)) for path, items in sorted(owners.items())
              if len(set(items.values())) > 1]
    return dict(files=shared[:128], pending=pending, incomplete=incomplete or len(shared) > 128)


def shared_writers(db, project, session):
    return db.execute(
        "SELECT t.session,t.message,t.stamp FROM chat_turns t WHERE t.project=? AND t.session!=? "
        "AND t.status='pending' AND NOT EXISTS (SELECT 1 FROM agent_worktrees w "
        "WHERE w.project=t.project AND w.session=t.session) ORDER BY t.session", (project, session)).fetchall()


def syntax_check(changes):
    checked = 0
    for item in changes:
        if not item['path'].endswith('.py') or item['after'] is None:
            continue
        checked += 1
        try:
            compile(item['after'], item['path'], 'exec', dont_inherit=True)
        except (SyntaxError, ValueError, RecursionError, OverflowError) as error:
            return dict(path=item['path'], line=getattr(error, 'lineno', None),
                        error=str(error)[:240])
    return dict(passed=checked) if checked else None


def check_capacity(db, project, session=None):
    # Never evict another chat's live preimage to admit a new writer.
    count = db.execute(
        "SELECT COUNT(DISTINCT session) FROM chat_turns WHERE project=? AND status='pending' AND session!=?",
        (project, session or '')).fetchone()[0]
    if count >= MAX_PENDING_TURNS:
        raise ProjectConflict(f'{MAX_PENDING_TURNS} edits are pending. Finish a project task before starting another.')


def restore_range(control, db, root, key, data):
    """Reverse matching edits in memory before any write, newest first."""
    project, session, message = key
    if db.execute("SELECT 1 FROM chat_turns WHERE project=? AND status='pending'", (project,)).fetchone():
        raise ProjectConflict('Finish pending project edits before restoring.')
    rows = db.execute(
        "SELECT message,status,contents FROM chat_turns WHERE project=? AND session=? "
        "AND rowid >= (SELECT rowid FROM chat_turns WHERE project=? AND session=? AND message=?) "
        "AND status!='restored' ORDER BY rowid DESC", (*key[:2], *key))
    sources = capture(control.projects, root)
    target, versions = {}, []
    for name, status, blob in rows:
        saved = unpack(blob)
        if saved.get('origin'):
            raise ProjectConflict('Use Undo merge for an isolated chat.')
        versions.append((name, status, digest(blob)))
        prior = block_picks(saved) if 'blocks' in saved else saved.get('picks')
        for i, item in enumerate(saved['changes']):
            path = item['path']
            expected = decide(item, prior[i]) if prior else item['after']
            if expected == item['before']:
                continue
            if target.get(path, sources.get(path)) != expected:
                raise ProjectConflict('Later edits detected in '+path+'. No files changed.')
            target[path] = item['before']
    if not versions or versions[-1][0] != message:
        raise ProjectConflict('Checkpoint changed. Reopen Changes.')
    paths = sorted(p for p in target if target[p] != sources.get(p))
    if len(paths) > 128:
        raise ValueError('Restore fewer turns at a time.')
    token = digest(json.dumps([key, versions]).encode())
    if data['action'] == 'turn-preview-range':
        return dict(token=token, count=len(versions), paths=paths, removed=[p for p in paths if target[p] is None])
    if data.get('token') != token:
        raise ProjectConflict('Checkpoint changed. Preview the restore again.')
    editable = {p: text for p, text in sources.items() if isinstance(text, str)}
    written = control.restore(project, editable, target, paths, 'Before chat rollback') if paths else []
    db.executemany("UPDATE chat_turns SET status='restored' WHERE project=? AND session=? AND message=?",
                   [(*key[:2], name) for name, _, _ in versions])
    return dict(files=written, status='restored', changes=saved['changes'])


def handle(control, project, data):
    root = parts(control.projects.get(project)['path'], root=True)
    action = data['action']
    if action == 'turn-overlaps':
        return overlaps(control, project, root, data.get('sessions'))
    if action == 'turn-overview':
        sessions = data.get('sessions')
        if not isinstance(sessions, list) or not 0 < len(sessions) <= 32 or any(
                not isinstance(s, str) or not 0 < len(s) <= 512 for s in sessions):
            raise ValueError('Choose up to 32 chats.')
        # Read only the latest saved diff per chat. Pending snapshots can be
        # large and contain the entire checkout, so exclude them in SQL.
        summaries = []
        with sqlite3.connect(control.path) as db:
            for chat in dict.fromkeys(sessions):
                row = db.execute(
                    "SELECT message,status,CASE WHEN status!='pending' THEN contents END "
                    "FROM chat_turns WHERE project=? AND session=? ORDER BY rowid DESC LIMIT 1",
                    (project, chat)).fetchone()
                if not row:
                    continue
                message, status, blob = row
                summary = dict(session=chat, message=message, status=status)
                if blob is not None:
                    saved = unpack(blob)
                    summary['paths'] = [item['path'] for item in saved['changes']]
                    if saved.get('origin'):
                        summary['worktree'] = saved['origin']['name']
                        if status == 'reviewed':
                            summary['status'] = 'merged' if saved['original'] != saved['merged'] else 'unchanged'
                summaries.append(summary)
        return dict(summaries=summaries)
    session = data.get('session')
    message = data.get('message')
    if not isinstance(session, str) or not 0 < len(session) <= 512:
        raise ValueError('Choose a chat.')
    key = project, session, message
    where = ' WHERE project=? AND session=? AND message=?'
    with sqlite3.connect(control.path) as db:
        if action == 'turn-list':
            turns = []
            for message, stamp, status, contents in db.execute(
                    "SELECT message,stamp,status,contents FROM chat_turns WHERE project=? AND session=? "
                    "AND status!='pending' ORDER BY rowid DESC", key[:2]):
                item = dict(message=message, stamp=stamp, status=status)
                if status == 'review':
                    saved = unpack(contents)
                    if saved.get('syntax') and 'blocks' not in saved:
                        item['syntax'] = saved['syntax']
                    item['paths'] = [c['path'] for c in saved['changes']]
                    if 'blocks' in saved:
                        item['pendingPaths'] = [c['path'] for c, r in zip(saved['changes'], saved['blocks'])
                                                if len(r) < len(c['ranges'])]
                turns.append(item)
            latest = db.execute(
                'SELECT message,status FROM chat_turns WHERE project=? AND session=? ORDER BY rowid DESC LIMIT 1',
                key[:2]).fetchone()
            return dict(turns=turns, pending=latest[0] if latest and latest[1] == 'pending' else None)
        if not isinstance(message, str) or not 0 < len(message) <= 128:
            raise ValueError('Invalid chat message.')
        if action in ('turn-preview-range', 'turn-restore-range'):
            return restore_range(control, db, root, key, data)
        if action == 'turn-show' and data.get('pathsOnly') is True:
            row = db.execute("SELECT contents FROM chat_turns"+where+" AND status!='pending'", key).fetchone()
            return dict(paths=[item['path'] for item in unpack(row[0])['changes']] if row else [])
        row = db.execute('SELECT status,contents FROM chat_turns'+where, key).fetchone()
        if action == 'turn-show' and row and row[0] != 'pending':
            saved = unpack(row[1])
            saved.pop('original', None)
            saved.pop('merged', None)
            return dict(status=row[0], **saved)
        if action in ('turn-begin', 'turn-finish'):
            checkout = worktrees.lookup(db, control, project, session)
            if checkout:
                root, origin = checkout
            else:
                origin = None
        if action == 'turn-begin':
            if not row:
                check_capacity(db, project, session)
                if not origin and data.get('guardShared') is True:
                    writers = shared_writers(db, project, session)
                    token = digest(json.dumps([project, session, writers]).encode())
                    if writers and data.get('confirmedWriters') != token:
                        return dict(shared=token, count=len(writers))
                # Sending waits for this temporary snapshot. Compress it for speed.
                index = {}
                sources = capture(control.projects, root, index=index)
                db.execute("INSERT INTO chat_turns VALUES(?,?,?,?,'pending',?,?)",
                           (*key, time.time_ns()//1000000, pack({'sources': sources, 'origin': origin}, level=1),
                            pack(index, level=1)))
                # Only supersede an abandoned checkpoint in this same session.
                db.execute("DELETE FROM chat_turns WHERE project=? AND session=? AND status='pending' AND message!=?",
                           key)
            return {}
        if action == 'turn-finish' and data.get('recover') is True:
            # A reconnect can race the live finish or arrive after a later turn.
            # Never include later work in a recovered checkpoint.
            latest = db.execute(
                'SELECT message FROM chat_turns WHERE project=? AND session=? ORDER BY rowid DESC LIMIT 1',
                key[:2]).fetchone()
            if not row or latest != (message,):
                return {}
        if not row:
            raise ProjectConflict('Checkpoint unavailable. Refresh changes.')
        status, blob = row
        if action == 'turn-finish':
            if status != 'pending':
                return {}
            # Another tab may settle or review this checkpoint during capture.
            where += " AND status='pending'"
            saved = unpack(blob)
            if saved.get('origin') != origin:
                raise ProjectConflict('The checkpoint belongs to another checkout.')
            before = saved.get('sources', saved)
            sources = capture(control.projects, root)
            # A pending checkpoint from an older server never captured documents.
            if 'sources' not in saved:
                sources = {p: text for p, text in sources.items() if extension(p) not in DOCUMENT_EXTENSIONS}
            paths = sorted(p for p in before.keys() | sources.keys() if before.get(p) != sources.get(p))
            if len(paths) > 128:
                raise ValueError('More than 128 source files changed. Review the changes on disk.')
            for path in paths:
                if isinstance(before.get(path), dict) or isinstance(sources.get(path), dict):
                    raise ValueError(f'{path} changed beyond the 32 KiB review limit. Review this turn on disk.')
            changes = [describe(p, before.get(p), sources.get(p)) for p in paths]
            if not changes:
                db.execute('DELETE FROM chat_turns'+where, key)
                return {}
            db.execute("UPDATE chat_turns SET status='review', contents=?,path_index=?"+where,
                       (pack(dict(changes=changes, origin=origin, syntax=syntax_check(changes))), pack(paths), *key))
            db.execute("DELETE FROM chat_turns WHERE project=? AND status!='pending' AND rowid NOT IN "
                       "(SELECT rowid FROM chat_turns WHERE project=? AND status!='pending' ORDER BY rowid DESC LIMIT 20)",
                       (project, project))
            return {}
        if action == 'turn-block' and status != 'pending':
            return review_block(control, db, key, status, unpack(blob), data)
        if action not in ('turn-apply', 'turn-restore', 'turn-undo') or status == 'pending':
            raise ValueError('Invalid review operation.')
        if (status != data.get('status') or status == 'restored'
                or (action == 'turn-apply' and status != 'review')
                or (action == 'turn-undo' and status != 'reviewed')):
            raise ProjectConflict('Review changed. Reopen Changes.')
        snapshot = unpack(blob)
        if snapshot.get('blockVersion') != data.get('blockVersion'):
            raise ProjectConflict('Review changed. Reopen Changes.')
        sources = capture(control.projects, root)
        changes = snapshot['changes']
        prior = block_picks(snapshot) if 'blocks' in snapshot else snapshot.get('picks')
        origin = snapshot.get('origin')
        if origin and shared_writers(db, project, session):
            raise ProjectConflict('Another chat is editing the main project. Finish its turn before merging or undoing.')
        if origin and action == 'turn-restore':
            raise ProjectConflict('Use Undo merge for an isolated chat.')
        resolutions = data.get('resolutions', {})
        if not isinstance(resolutions, dict):
            raise ValueError('Invalid conflict decisions.')
        picks = data.get('picks') if action == 'turn-apply' else [[False]*len(c['ranges']) for c in changes]
        if not isinstance(picks, list) or len(picks) != len(changes):
            raise ValueError('Review every file.')
        if action == 'turn-undo':
            picks = [[True]*len(c['ranges']) for c in changes]
        target = {}
        conflicts = []
        revisions = {}
        for i, item in enumerate(changes):
            path = item['path']
            expected = decide(item, prior[i]) if prior else item['after']
            disk = sources.get(path)
            selected = decide(item, picks[i])
            if origin:
                # An isolated turn has not written to the main checkout.
                # Undo reverses only the actual merge, including manual choices.
                if action == 'turn-undo':
                    expected = snapshot['merged'][path]
                    selected = snapshot['original'][path]
                else:
                    expected = item['before']
            if isinstance(disk, dict):
                raise ProjectConflict('Later edits detected in '+path+'. No files changed.')
            revisions[path] = digest(disk.encode()) if disk is not None else None
            target[path] = selected
            if origin and (disk == selected or expected == selected):
                target[path] = disk
                continue
            if disk == expected:
                continue
            if data.get('compare') is not True:
                raise ProjectConflict('Later edits detected in '+path+'. No files changed.')
            conflict = dict(path=path, expected=expected, disk=disk)
            try:
                target[path] = merge_later(expected, disk, selected)
                conflict['merged'] = target[path]
            except ProjectConflict:
                conflict['blocked'] = True
                if origin:
                    conflict['selected'] = selected
                    choice = resolutions.get(path)
                    if 'revisions' in data and choice in ('disk', 'selected'):
                        target[path] = disk if choice == 'disk' else selected
                        conflict['blocked'] = False
            conflicts.append(conflict)
        if 'revisions' in data and data['revisions'] != revisions:
            raise ProjectConflict('Files changed again. Compare again before applying.')
        if conflicts and ('revisions' not in data or any(c.get('blocked') for c in conflicts)):
            return dict(conflicts=conflicts, revisions=revisions)
        paths = [p for p in target if sources.get(p) != target[p]]
        # Validate kept files too before the first write. Return their original
        # revisions to editors which have not observed the external edits yet.
        kept = []
        for item in changes:
            path = item['path']
            if path in paths or target[path] is None:
                continue
            file = control.projects.read(project, path, document=extension(path) in DOCUMENT_EXTENSIONS)
            if file['source'] != target[path]:
                raise ProjectConflict('Concurrent edit to '+path)
            kept.append(dict(file, expected=digest((item['before'] or '').encode())))
        editable = {p: text for p, text in sources.items() if isinstance(text, str)}
        written = control.restore(project, editable, target, paths, 'Before chat review') if paths else []
        for file in kept:
            if extension(file['path']) not in DOCUMENT_EXTENSIONS:
                control.reviews.observe(db, file, True)
        written.extend(kept)
        for path, source in target.items():
            if source is None:
                db.execute('DELETE FROM heads WHERE id=?', ('project:'+project+':'+path,))
        state = {'turn-restore': 'restored', 'turn-apply': 'reviewed', 'turn-undo': 'review'}[action]
        if action == 'turn-undo':
            picks = None
        result = dict(changes=changes, picks=picks, origin=origin)
        stored = dict(result)
        if origin and action == 'turn-apply':
            stored.update(original={path: sources.get(path) for path in target}, merged=target)
        db.execute('UPDATE chat_turns SET status=?,contents=?'+where, (state, pack(stored), *key))
        return dict(files=written, status=state, **result)
