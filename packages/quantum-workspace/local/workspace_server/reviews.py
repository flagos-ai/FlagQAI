"""Record observed file revisions and apply reviewed edits using optimistic checks."""
import os
import sqlite3
import time
from .editor_files import read_model, model_directory
from .projects import ProjectConflict, TEXT_LIMIT, digest, read_at


class Reviews:
    def __init__(self, settings, projects):
        self.projects = projects
        self.path = settings.database_path.with_suffix('.reviews.sqlite3')
        with sqlite3.connect(self.path) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS versions (
                    id TEXT, revision TEXT, source TEXT, stamp INTEGER,
                    PRIMARY KEY(id,revision));
                CREATE TABLE IF NOT EXISTS heads (
                    id TEXT PRIMARY KEY, base TEXT, latest TEXT, generation INTEGER);
            """)

    def read(self, key):
        if key.startswith('project:'):
            _, project, path = key.split(':', 2)
            return self.projects.read(project, path)
        return read_model(self.projects.root, key)

    def observe(self, db, item, accepted=False):
        key, revision = item['id'], item['revision']
        head = db.execute('SELECT base,latest,generation FROM heads WHERE id=?', (key,)).fetchone()
        base = revision if not head or accepted else head[0]
        if not head or (base, revision) != head[:2]:
            db.execute('INSERT OR REPLACE INTO versions VALUES (?,?,?,?)',
                       (key, revision, item['source'], time.time_ns()//1000000))
            db.execute('INSERT OR REPLACE INTO heads VALUES (?,?,?,?)',
                       (key, base, revision, head[2]+1 if head else 1))
            db.execute("""DELETE FROM versions WHERE id=? AND revision!=? AND revision NOT IN
                        (SELECT revision FROM versions WHERE id=? ORDER BY stamp DESC,rowid DESC LIMIT 40)""",
                       (key, base, key))
        return base

    def save(self, project, data):
        with self.projects.lock, sqlite3.connect(self.path) as db:
            if data.get('expected_revision') is not None:
                self.observe(db, self.projects.read(project, data.get('path')))
            item = self.projects.write(project, data.get('path'), data.get('source'), data.get('expected_revision'))
            self.observe(db, item, True)
            return item

    def watch(self, project=None, model=None, detail=None):
        files = []
        with self.projects.lock, sqlite3.connect(self.path) as db:
            if project:
                tree = self.projects.tree(project, sources=True, observe=True)
                for path, source in tree['sources'].items():
                    files.append(dict(id='project:'+project+':'+path, path=path,
                                      revision=digest(source.encode()), source=source))
            if model:
                files.append(read_model(self.projects.root, model))
            result = []
            for item in files:
                key = item['id']
                base = self.observe(db, item)
                generation = db.execute('SELECT generation FROM heads WHERE id=?',(key,)).fetchone()[0]
                row = dict(id=key, path=item['path'].split('/')[-1] if not key.startswith('project:') else item['path'],
                           revision=item['revision'], base=base, generation=generation)
                if base != item['revision'] or detail == key:
                    row['before'] = self.version(db, key, base)
                    row['after'] = item['source']
                if detail == key:
                    row['versions'] = [dict(revision=r,stamp=t,source=s) for r,t,s in db.execute(
                        'SELECT revision,stamp,source FROM versions WHERE id=? ORDER BY stamp DESC,rowid DESC',(key,))]
                result.append(row)
            return result

    @staticmethod
    def version(db, key, revision):
        row = db.execute('SELECT source FROM versions WHERE id=? AND revision=?',(key,revision)).fetchone()
        if not row:
            raise ProjectConflict('Version unavailable. Refresh the comparison.')
        return row[0]

    def write(self, item, source):
        if item['source'] == source:
            current = self.read(item['id'])
            if current['revision'] != item['revision']:
                raise ProjectConflict('File changed during review.')
            return current
        if 'project' in item:
            return self.projects.write(item['project']['id'], item['path'], source, item['revision'])
        name = item['id']
        with model_directory(self.projects.root) as fd:
            temporary = '.review-' + os.urandom(16).hex()
            target = os.open(temporary, os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW, 0o600, dir_fd=fd)
            try:
                with os.fdopen(target, 'wb') as out:
                    out.write(source.encode())
                    out.flush()
                    os.fsync(out.fileno())
                if digest(read_at(fd, name, TEXT_LIMIT)) != item['revision']:
                    raise ProjectConflict('Shared model changed during review.')
                os.replace(temporary, name, src_dir_fd=fd, dst_dir_fd=fd)
            finally:
                try: os.unlink(temporary, dir_fd=fd)
                except FileNotFoundError: pass
        return self.read(name)

    def apply(self, changes):
        if not isinstance(changes, list) or not 1 <= len(changes) <= 128:
            raise ValueError('Select up to 128 files.')
        with self.projects.lock, sqlite3.connect(self.path) as db:
            ready, written, seen = [], [], set()
            for change in changes:
                if not isinstance(change,dict) or not isinstance(change.get('id'),str):
                    raise ValueError('Invalid file selection.')
                key = change['id']
                item = self.read(key)
                path = item.get('workspace_path',item['path'])
                if path in seen: raise ValueError('Duplicate file.')
                seen.add(path)
                head = db.execute('SELECT base,latest,generation FROM heads WHERE id=?',(key,)).fetchone()
                if (not head or head != (change.get('base'), change.get('revision'), change.get('generation'))
                        or head[1] != item['revision']):
                    raise ProjectConflict('File changed since review. Refresh before applying.')
                if 'restore' in change:
                    source = self.version(db,key,change['restore'])
                elif change.get('decision') == 'accept':
                    source = item['source']
                elif change.get('decision') == 'reject':
                    source = self.version(db,key,head[0])
                else:
                    source = change.get('source')
                if not isinstance(source,str) or len(source.encode()) > TEXT_LIMIT:
                    raise ValueError('Invalid reviewed source or file exceeds 32 KiB.')
                ready.append((item,source))
            try:
                for item,source in ready:
                    result = self.write(item,source)
                    if result['source'] != source:
                        raise ProjectConflict('File changed during review.')
                    written.append((item,result))
                    self.observe(db,result,True)
                db.commit()
            except Exception:
                conflicts = []
                for old,new in reversed(written):
                    if old['revision'] == new['revision']: continue
                    try: self.write(new,old['source'])
                    except (ValueError,OSError): conflicts.append(old['path'])
                if conflicts:
                    raise ProjectConflict('Check concurrent edits in '+', '.join(conflicts))
                raise
            return [result for _,result in written]
