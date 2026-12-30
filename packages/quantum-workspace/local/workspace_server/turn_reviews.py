"""Disk changes between submission and turn.end, scoped to a native conversation."""
import json
import os
import sqlite3
import time
import zlib

from .project_tasks import change
from .projects import (DOCUMENT_LIMIT, IGNORED, TEXT_LIMIT, ProjectConflict,
                       digest, directory, extension, parts, read_at)


TURN_ENTRY_LIMIT = 16384
TURN_FILE_LIMIT = 4096
TURN_BYTE_LIMIT = 8 * 1024 * 1024


def capture(projects, root):
    """Collect bounded sources independently of the paginated explorer."""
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
                    raise ValueError('Chat checkpoint exceeds 16,384 entries. Open a smaller folder.')
                if item.is_dir(follow_symlinks=False):
                    folders.append(folder + [name])
                    continue
                if extension(name) not in ('.py', '.qasm') or not item.is_file(follow_symlinks=False):
                    continue
                path = '/'.join(folder + [name])
                parts(path)
                path.encode('utf-8')
                if len(sources) >= TURN_FILE_LIMIT:
                    raise ValueError('Chat checkpoint exceeds 4,096 source files. Open a smaller folder.')
                try:
                    raw = read_at(fd, name, DOCUMENT_LIMIT)
                    total += len(raw)
                    if total > TURN_BYTE_LIMIT:
                        raise ValueError('Chat checkpoint exceeds 8 MiB. Open a smaller folder.')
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


def handle(control, project, data):
    root = parts(control.projects.get(project)['path'], root=True)
    action = data['action']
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
                    item['paths'] = [c['path'] for c in unpack(contents)['changes']]
                turns.append(item)
            latest = db.execute(
                'SELECT message,status FROM chat_turns WHERE project=? AND session=? ORDER BY rowid DESC LIMIT 1',
                key[:2]).fetchone()
            return dict(turns=turns, pending=latest[0] if latest and latest[1] == 'pending' else None)
        if not isinstance(message, str) or not 0 < len(message) <= 128:
            raise ValueError('Invalid chat message.')
        row = db.execute('SELECT status,contents FROM chat_turns'+where, key).fetchone()
        if action == 'turn-show' and row and row[0] != 'pending':
            return dict(status=row[0], **unpack(row[1]))
        if action == 'turn-begin':
            if not row:
                # Sending waits for this temporary snapshot. Compress it for speed.
                sources = capture(control.projects, root)
                db.execute("INSERT INTO chat_turns VALUES(?,?,?,?,'pending',?)",
                           (*key, time.time_ns()//1000000, pack(sources, level=1)))
                db.execute("DELETE FROM chat_turns WHERE project=? AND status='pending' AND rowid NOT IN "
                           "(SELECT rowid FROM chat_turns WHERE project=? AND status='pending' ORDER BY rowid DESC LIMIT 8)",
                           (project, project))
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
            before = unpack(blob)
            sources = capture(control.projects, root)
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
            db.execute("UPDATE chat_turns SET status='review', contents=?"+where,
                       (pack(dict(changes=changes)), *key))
            db.execute("DELETE FROM chat_turns WHERE project=? AND status!='pending' AND rowid NOT IN "
                       "(SELECT rowid FROM chat_turns WHERE project=? AND status!='pending' ORDER BY rowid DESC LIMIT 20)",
                       (project, project))
            return {}
        if action not in ('turn-apply', 'turn-restore', 'turn-undo') or status == 'pending':
            raise ValueError('Invalid review operation.')
        if (status != data.get('status') or status == 'restored'
                or (action == 'turn-apply' and status != 'review')
                or (action == 'turn-undo' and status != 'reviewed')):
            raise ProjectConflict('Review changed. Reopen Changes.')
        sources = capture(control.projects, root)
        snapshot = unpack(blob)
        changes = snapshot['changes']
        prior = snapshot.get('picks')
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
            if isinstance(disk, dict):
                raise ProjectConflict('Later edits detected in '+path+'. No files changed.')
            revisions[path] = digest(disk.encode()) if disk is not None else None
            target[path] = selected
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
            file = control.projects.read(project, path)
            if file['source'] != target[path]:
                raise ProjectConflict('Concurrent edit to '+path)
            kept.append(dict(file, expected=digest((item['before'] or '').encode())))
        editable = {p: text for p, text in sources.items() if isinstance(text, str)}
        written = control.restore(project, editable, target, paths, 'Before chat review') if paths else []
        for file in kept:
            control.reviews.observe(db, file, True)
        written.extend(kept)
        for path, source in target.items():
            if source is None:
                db.execute('DELETE FROM heads WHERE id=?', ('project:'+project+':'+path,))
        state = {'turn-restore': 'restored', 'turn-apply': 'reviewed', 'turn-undo': 'review'}[action]
        if action == 'turn-undo':
            picks = None
        db.execute('UPDATE chat_turns SET status=?,contents=?'+where,
                   (state, pack(dict(changes=changes, picks=picks)), *key))
        return dict(files=written, status=state, changes=changes, picks=picks)
