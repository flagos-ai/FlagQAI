"""Disk changes between submission and turn.end, scoped to a native conversation."""
import json
import sqlite3
import time
import zlib

from .project_tasks import change
from .projects import ProjectConflict, digest, TEXT_LIMIT


def pack(value):
    return zlib.compress(json.dumps(value, ensure_ascii=False).encode())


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


def initialize(db):
    db.execute('''CREATE TABLE IF NOT EXISTS chat_turns (
        project TEXT, session TEXT, message TEXT, stamp INTEGER, status TEXT,
        contents BLOB, PRIMARY KEY(project,session,message))''')


def handle(control, project, data, sources, incomplete):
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
            return dict(turns=turns)
        if not isinstance(message, str) or not 0 < len(message) <= 128:
            raise ValueError('Invalid chat message.')
        row = db.execute('SELECT status,contents FROM chat_turns'+where, key).fetchone()
        if action == 'turn-show' and row and row[0] != 'pending':
            return dict(status=row[0], **unpack(row[1]))
        if incomplete:
            raise ValueError('Incomplete project scan. Check file sizes and permissions.')
        if action == 'turn-begin':
            if not row:
                db.execute("INSERT INTO chat_turns VALUES(?,?,?,?,'pending',?)",
                           (*key, time.time_ns()//1000000, pack(sources)))
                db.execute("DELETE FROM chat_turns WHERE project=? AND status='pending' AND rowid NOT IN "
                           "(SELECT rowid FROM chat_turns WHERE project=? AND status='pending' ORDER BY rowid DESC LIMIT 8)",
                           (project, project))
            return {}
        if not row:
            raise ProjectConflict('Checkpoint unavailable. Refresh changes.')
        status, blob = row
        if action == 'turn-finish':
            if status != 'pending':
                return {}
            before = unpack(blob)
            changes = [describe(p, before.get(p), sources.get(p))
                       for p in sorted(before.keys() | sources.keys()) if before.get(p) != sources.get(p)]
            if not changes:
                db.execute('DELETE FROM chat_turns'+where, key)
                return {}
            db.execute("UPDATE chat_turns SET status='review', contents=?"+where,
                       (pack(dict(changes=changes)), *key))
            db.execute("DELETE FROM chat_turns WHERE project=? AND status!='pending' AND rowid NOT IN "
                       "(SELECT rowid FROM chat_turns WHERE project=? AND status!='pending' ORDER BY rowid DESC LIMIT 20)",
                       (project, project))
            return {}
        if action not in ('turn-apply', 'turn-restore') or status == 'pending':
            raise ValueError('Invalid review operation.')
        if status != data.get('status') or status == 'restored' or (action == 'turn-apply' and status != 'review'):
            raise ProjectConflict('Review changed. Reopen Changes.')
        snapshot = unpack(blob)
        changes = snapshot['changes']
        prior = snapshot.get('picks')
        picks = data.get('picks') if action == 'turn-apply' else [[False]*len(c['ranges']) for c in changes]
        if not isinstance(picks, list) or len(picks) != len(changes):
            raise ValueError('Review every file.')
        target = {}
        for i, item in enumerate(changes):
            path = item['path']
            expected = decide(item, prior[i]) if prior else item['after']
            if sources.get(path) != expected:
                raise ProjectConflict('Later edits detected in '+path+'. No files changed.')
            target[path] = decide(item, picks[i])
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
        written = control.restore(project, sources, target, paths, 'Before chat review') if paths else []
        for file in kept:
            control.reviews.observe(db, file, True)
        written.extend(kept)
        for path, source in target.items():
            if source is None:
                db.execute('DELETE FROM heads WHERE id=?', ('project:'+project+':'+path,))
        state = 'restored' if action == 'turn-restore' else 'reviewed'
        db.execute('UPDATE chat_turns SET status=?,contents=?'+where,
                   (state, pack(dict(changes=changes, picks=picks)), *key))
        return dict(files=written, status=state, changes=changes, picks=picks)
