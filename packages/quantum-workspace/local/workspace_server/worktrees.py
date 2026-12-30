"""Detached Git checkouts owned by a single native chat."""
import json
import os
import tempfile
from pathlib import Path
import sqlite3
from uuid import uuid4

from .projects import ProjectConflict, TEXT_LIMIT, digest, directory, parts, read_at


def initialize(db):
    db.execute('''CREATE TABLE IF NOT EXISTS agent_worktrees (
        cwd TEXT PRIMARY KEY, project TEXT NOT NULL, head TEXT NOT NULL,
        device INTEGER, inode INTEGER, session TEXT UNIQUE)''')
    if 'automatic' not in {row[1] for row in db.execute('PRAGMA table_info(agent_worktrees)')}:
        db.execute('ALTER TABLE agent_worktrees ADD COLUMN automatic INTEGER NOT NULL DEFAULT 0')


def create(control, project, repo, *, automatic=False):
    if repo.prefix.parts or not (repo.root / '.git').is_dir() or (repo.root / '.git').is_symlink():
        raise ValueError('Open the root of a Git repository with a local .git directory.')
    head = repo.git('rev-parse', '--verify', 'HEAD', optional=True)
    if not head:
        raise ValueError('Create a Git commit before starting an isolated chat.')
    head = head.decode().strip()
    # Keep managed checkouts out of status, the project tree and source snapshots.
    parent = repo.root / '.git' / 'flagqai-worktrees'
    parent.mkdir(mode=0o700, exist_ok=True)
    if parent.resolve() != parent:
        raise ValueError('Invalid worktree directory.')
    path = parent / uuid4().hex
    repo.git('worktree', 'add', '--quiet', '--detach', str(path), head)
    try:
        stat = path.stat()
        with sqlite3.connect(control.path) as db:
            db.execute('INSERT INTO agent_worktrees(cwd,project,head,device,inode,automatic) VALUES(?,?,?,?,?,?)',
                       (str(path), project, head, stat.st_dev, stat.st_ino, automatic))
    except Exception:
        repo.git('worktree', 'remove', str(path), optional=True)
        raise
    return dict(cwd=str(path), head=head)


def checked(control, row):
    cwd, project, head, dev, ino = row[:5]
    path = Path(cwd)
    root = Path(control.projects.get(project)['root'])
    if path.parent != root / '.git' / 'flagqai-worktrees' or path.resolve() != path:
        raise ProjectConflict('Worktree path changed.')
    stat = path.stat()
    if (stat.st_dev, stat.st_ino) != (dev, ino):
        raise ProjectConflict('Worktree replaced. Reopen the original checkout.')
    return path.relative_to(control.projects.root).parts


def key(item):
    return json.dumps([item.get('backendId'), item.get('sessionId')], separators=(',', ':'), ensure_ascii=False)


def allowed(control, item, *, bind=False, catalog=False):
    if not isinstance(item, dict) or not isinstance(item.get('cwd'), str):
        return False
    try:
        with sqlite3.connect(control.path) as db:
            row = db.execute('SELECT * FROM agent_worktrees WHERE cwd=?', (item['cwd'],)).fetchone()
            if not row:
                return False
            if catalog and row[3] is None:
                return key(item) == row[5]
            checked(control, row)
            if row[5] is not None:
                return key(item) == row[5]
            if not bind:
                return not item.get('sessionId')
            if not item.get('sessionId') or not item.get('backendId'):
                return False
            return db.execute('UPDATE agent_worktrees SET session=? WHERE cwd=? AND session IS NULL',
                              (key(item), item['cwd'])).rowcount == 1
    except (ValueError, OSError, sqlite3.Error, ProjectConflict):
        return False


def locations(control):
    with sqlite3.connect(control.path) as db:
        return dict(db.execute('SELECT cwd,project FROM agent_worktrees WHERE session IS NOT NULL'))


def lookup(db, control, project, session):
    row = db.execute('SELECT * FROM agent_worktrees WHERE session=?', (session,)).fetchone()
    if not row:
        return None
    if row[1] != project:
        raise ProjectConflict('This worktree belongs to another project.')
    return list(checked(control, row)), dict(head=row[2], name=Path(row[0]).name[:8])


def merged_copies(db, project, session, repo, path, status):
    """Only unstaged edits matching both the accepted turn and the main file."""
    from .turn_reviews import unpack
    blocked = 'Worktree has local, untracked, ignored or hidden changes. No files removed.'
    entries = status.rstrip(b'\0').split(b'\0')
    if len(entries) > 128 or any(not line.startswith(b' M ') for line in entries):
        raise ProjectConflict(blocked)
    if repo.git('-C', str(path), 'diff', '--no-ext-diff', '--summary'):
        raise ProjectConflict(blocked)
    latest = {}
    for (blob,) in db.execute("SELECT contents FROM chat_turns WHERE project=? AND session=? "
                              "AND status='reviewed' ORDER BY rowid DESC", (project, session)):
        saved = unpack(blob)
        for change in saved['changes']:
            name = change['path']
            if name not in latest:
                latest[name] = change['after'] if saved.get('merged', {}).get(name) == change['after'] else None
    copies = {}
    for line in entries:
        name = line[3:].decode()
        if latest.get(name) is None:
            raise ProjectConflict(blocked)
        values = parts(name)
        expected = latest[name].encode()
        for root in (repo.root, path):
            with directory(root, values[:-1]) as fd:
                if read_at(fd, values[-1], TEXT_LIMIT) != expected:
                    raise ProjectConflict(blocked)
        copies[name] = expected
    return copies


def remove_checkout(repo, path, copies):
    # Park verified duplicates until Git accepts a normal, non-forced removal.
    # Never overwrite a new file racing the checkout or delete an unexpected backup.
    if not copies:
        repo.git('worktree', 'remove', str(path))
        return
    backup = Path(tempfile.mkdtemp(prefix='release-', dir=path.parent))
    try:
        for name, expected in copies.items():
            values = parts(name)
            with directory(path, values[:-1]) as fd, directory(backup, values[:-1], create=True) as dest:
                leaf = values[-1]
                os.rename(leaf, leaf, src_dir_fd=fd, dst_dir_fd=dest)
                if read_at(dest, leaf, TEXT_LIMIT) != expected:
                    raise ProjectConflict('Checkout changed during release.')
        repo.git('-C', str(path), 'checkout-index', '--', *copies)
        if repo.git('-C', str(path), 'status', '--porcelain=v1', '-z', '--ignored', '--untracked-files=all'):
            raise ProjectConflict('Checkout changed during release.')
        repo.git('worktree', 'remove', str(path))
        for name, expected in copies.items():
            values = parts(name)
            with directory(backup, values[:-1]) as fd:
                if read_at(fd, values[-1], TEXT_LIMIT) != expected:
                    raise ProjectConflict('Backup changed during release.')
                os.unlink(values[-1], dir_fd=fd)
        for root, _, _ in os.walk(backup, topdown=False):
            os.rmdir(root)
    except Exception as error:
        raise ProjectConflict('Release interrupted. Inspect the preserved files in ' + str(backup)) from error


def release(control, project, item, catalog, *, preview=False):
    """Reclaim only an unchanged detached checkout, retaining its resume identity."""
    from .source_control import Repository
    with control.projects.lock, sqlite3.connect(control.path) as db:
        db.execute('BEGIN IMMEDIATE')
        row = db.execute('SELECT * FROM agent_worktrees WHERE project=? AND session=?',
                         (project, key(item))).fetchone()
        if not row or row[0] != item.get('cwd') or row[3] is None:
            raise ProjectConflict('No matching checkout to release.')
        checked(control, row)
        cwd, _, head, _, _, session, automatic = row
        if item.get('automatic') is True and not automatic:
            if preview:
                return dict(eligible=False)
            raise ProjectConflict('Manually created worktrees require explicit release.')
        matches = [entry for entry in catalog if entry.get('cwd') == cwd]
        if len(matches) != 1 or key(matches[0]) != session or (
                not preview and (matches[0].get('availability') != 'available' or matches[0].get('resourceId'))):
            raise ProjectConflict('The worktree is in use or its session could not be verified.')
        if db.execute("SELECT 1 FROM chat_turns WHERE project=? AND session=? AND status IN ('pending','review')",
                      (project, session)).fetchone():
            raise ProjectConflict('Finish reviewing all changes before releasing the worktree.')
        repo = Repository(control.projects.root, control.projects.get(project))
        path = Path(cwd)
        if (not (path / '.git').is_file() or (path / '.git').is_symlink() or
                repo.git('-C', cwd, 'rev-parse', '--show-toplevel').decode().strip() != cwd or
                repo.git('-C', cwd, 'rev-parse', 'HEAD').decode().strip() != head or
                repo.git('-C', cwd, 'symbolic-ref', '-q', 'HEAD', optional=True) is not None):
            raise ProjectConflict('The checkout or its commit changed.')
        status = repo.git('-C', cwd, 'status', '--porcelain=v1', '-z', '--ignored', '--untracked-files=all',
                          '--ignore-submodules=none')
        if ((status and item.get('automatic')) or any(not line.startswith(b'H ') for line in
                repo.git('-C', cwd, 'ls-files', '-v', '-z').split(b'\0') if line)):
            raise ProjectConflict('Worktree has local, untracked, ignored or hidden changes. No files removed.')
        copies = merged_copies(db, project, session, repo, path, status) if status else {}
        if copies:
            token = digest(json.dumps([cwd, session, [(p, digest(v)) for p, v in copies.items()]]).encode())
            if preview:
                return dict(eligible=True, merged=list(copies), token=token)
            if item.get('confirmedMerge') != token:
                raise ProjectConflict('Review merged files again before releasing.')
        if not preview:
            repo.git('update-ref', 'refs/flagqai/archived/' + path.name, head)
            checked(control, row)
            remove_checkout(repo, path, copies)
            db.execute('UPDATE agent_worktrees SET device=NULL,inode=NULL WHERE cwd=?', (cwd,))
        return dict(eligible=True)


def restore(control, item):
    from .source_control import Repository
    with control.projects.lock, sqlite3.connect(control.path) as db:
        db.execute('BEGIN IMMEDIATE')
        row = db.execute('SELECT * FROM agent_worktrees WHERE cwd=? AND session=? AND device IS NULL',
                         (item.get('cwd'), key(item))).fetchone()
        if not row:
            return
        cwd, project, head = row[:3]
        path = Path(cwd)
        repo = Repository(control.projects.root, control.projects.get(project))
        if (path.parent != repo.root / '.git' / 'flagqai-worktrees' or path.resolve() != path
                or path.is_symlink() or path.exists()):
            raise ProjectConflict('Cannot restore a replaced worktree.')
        repo.git('worktree', 'add', '--quiet', '--detach', cwd, head)
        stat = path.stat()
        db.execute('UPDATE agent_worktrees SET device=?,inode=? WHERE cwd=?', (stat.st_dev, stat.st_ino, cwd))
        repo.git('update-ref', '-d', 'refs/flagqai/archived/' + path.name, head, optional=True)
