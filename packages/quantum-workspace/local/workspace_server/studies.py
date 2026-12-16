"""Workspace-owned, bounded parallel studies with durable round checkpoints."""
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import threading
import time
import uuid

WORKER = Path(__file__).resolve().parents[3] / 'workspace-service' / 'study.mjs'
LIVE = ('running', 'pausing', 'cancelling')


class Studies:
    def __init__(self, settings):
        self.path = Path(settings.database_path).with_suffix('.studies.sqlite3')
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.cwd = str(Path(settings.agent_cwd or settings.web_root.parent).resolve())
        self.lock = threading.RLock()
        self.workers = {}
        self.pending = {}  # insertion order, including resumed studies
        self.capacity = 2
        with self.db() as db:
            db.execute('CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, data TEXT NOT NULL)')
            for key, raw in db.execute('SELECT id,data FROM tasks').fetchall():
                task = json.loads(raw)
                if task['status'] in (*LIVE, 'queued'):
                    task.update(status='cancelled' if task['status']=='cancelling' else 'paused',
                                label='Service interrupted · review before resuming')
                    db.execute('UPDATE tasks SET data=? WHERE id=?', (json.dumps(task), key))

    def db(self):
        return sqlite3.connect(self.path)

    def read(self, key=None):
        with self.lock, self.db() as db:
            if key:
                row = db.execute('SELECT data FROM tasks WHERE id=?', (key,)).fetchone()
                if not row:
                    raise KeyError(key)
                return json.loads(row[0])
            return [row for row in self.library() if not row['trashed'] and not row['archived']]

    def library(self):
        # Read only summary fields. Old records derive their links from archived
        # references or the initial request when a worker stopped before linking.
        with self.lock, self.db() as db:
            db.row_factory = sqlite3.Row
            rows = db.execute("""
                SELECT id, json_extract(data,'$.native') AS native,
                json_extract(data,'$.study.limits.rounds') AS rounds,
                json_extract(data,'$.study.limits.minutes') AS minutes,
                json_extract(data,'$.study.limits.tokens') AS tokens,
                json_extract(data,'$.study.used') AS used,
                json_array_length(data,'$.study.trials') AS completedRounds,
                json_extract(data,'$.elapsed') AS elapsed,
                json_extract(data,'$.study.group') AS "group",
                json_extract(data,'$.study.goal') AS goal, json_extract(data,'$.label') AS label,
                json_extract(data,'$.status') AS status, json_extract(data,'$.backend') AS backend,
                json_extract(data,'$.updated') AS updated, json_extract(data,'$.library') AS metadata,
                json_extract(data,'$.study.link.id') AS origin,
                json_extract(data,'$.study.link.mode') AS kind,
                json_extract(data,'$.study.replay.source') AS replay,
                substr(json_extract(data,'$.prompt'),1,2048) AS prompt
                FROM tasks ORDER BY rowid DESC""")
            positions = {key: i for i, key in enumerate(self.pending, 1)}
            result = []
            for row in rows:
                item = dict(row)
                meta = json.loads(item.pop('metadata') or '{}')
                prompt = item.pop('prompt') or ''
                replay = item.pop('replay')
                origin = item.pop('origin')
                parent = replay or origin
                if replay:
                    item['kind'] = 'replay'
                if not parent and prompt.startswith('flagqai.study.reproduce.v1\n'):
                    parent, item['kind'] = prompt.split('\n', 1)[1], 'replay'
                if not parent and prompt.startswith('flagqai.study.followup.v1\n'):
                    try:
                        request = json.loads(prompt.split('\n', 1)[1])
                        parent, item['kind'] = request.get('parent'), request.get('mode')
                    except (ValueError, AttributeError):
                        pass
                item.update(parent=parent if isinstance(parent,str) and re.fullmatch('[a-f0-9]{32}',parent) else None,
                            kind=item['kind'] or 'study', title=meta.get('title',''),
                            favorite=bool(meta.get('favorite')), archived=bool(meta.get('archived')),
                            trashed=bool(meta.get('trashed')))
                item.update(position=positions.get(item['id']), capacity=self.capacity)
                if item['kind']=='replay' or item['status'] not in (*LIVE,'queued'):
                    item.pop('native', None)
                result.append(item)
            return result

    def organize(self, key, data):
        with self.lock:
            task = self.read(key)
            meta = task.setdefault('library', {})
            action = data.get('action')
            if meta.get('trashed') and action != 'restore':
                raise ValueError('Restore the study first.')
            if action == 'rename':
                title = data.get('title')
                if not isinstance(title,str) or not 1 <= len(title.strip()) <= 120 or not title.isprintable():
                    raise ValueError('Enter a title of 1–120 characters.')
                meta['title'] = title.strip()
            elif action in ('favorite','unfavorite','archive','unarchive','trash','restore'):
                if action in ('archive','trash') and task['status'] in (*LIVE,'paused','queued'):
                    raise ValueError('Finish or cancel this study first.')
                field = {'favorite':'favorite','unfavorite':'favorite','archive':'archived',
                         'unarchive':'archived','trash':'trashed','restore':'trashed'}[action]
                meta[field] = action in ('favorite','archive','trash')
            else:
                raise ValueError('Unknown research action.')
            self.save(task)
            return meta

    def save(self, task):
        task['updated'] = int(time.time()*1000)
        with self.db() as db:
            db.execute('INSERT INTO tasks VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
                       (task['id'], json.dumps(task, ensure_ascii=False)))

    def change(self, port, data, key=None, action=None):
        with self.lock:
            if key:
                task = self.read(key)
                state = task['status']
                if (state == 'queued' and action in ('pause','cancel')) or (state == 'paused' and action == 'cancel'):
                    self.pending.pop(key, None)
                    task.update(status='paused' if action=='pause' else 'cancelled',
                                label='Paused in queue' if action=='pause' else 'Cancelled')
                    self.save(task)
                    self.dispatch()
                    return task
                if action in ('pause','cancel'):
                    if key not in self.workers or state not in ('running','pausing'):
                        raise ValueError('Study is not running.')
                    child, _ = self.workers[key]
                    try:
                        child.stdin.write(action+'\n')
                        child.stdin.flush()
                    except (BrokenPipeError, ValueError):
                        raise ValueError('Worker is finishing. Refresh the queue.')
                    task.update(status='pausing' if action=='pause' else 'cancelling',
                                label='Pausing after this step' if action=='pause' else 'Cancelling…')
                    self.save(task)
                    return task
                if action!='resume' or task['status']!='paused':
                    raise ValueError('Only paused studies can resume.')
            else:
                limits=data.get('limits')
                if not isinstance(limits,dict) or not all(type(limits.get(k)) is int and lo<=limits[k]<=hi
                        for k,lo,hi in [('rounds',1,10),('tokens',2000,48000),('minutes',1,30)]):
                    raise ValueError('Invalid study limits.')
                if not all(isinstance(data.get(k),str) and data[k].strip() for k in ('goal','session','native','prompt')):
                    raise ValueError('Missing goal or Agent session.')
                if data.get('backend') not in ('codex','dsh') or not re.fullmatch('[a-zA-Z0-9-]{1,180}',data['session']):
                    raise ValueError('Unsupported Agent.')
                key=uuid.uuid4().hex
                task=dict(id=key, session=data['session'], native=data['native'], backend=data['backend'],
                          prompt=data['prompt'], elapsed=0, study=dict(goal=data['goal'],group=key[:8],
                          limits=limits,used=0,trials=[],reason=''))
            node = os.environ.get('FQ_STUDY_NODE') or shutil.which('node')
            if not node or not WORKER.is_file():
                raise ValueError('Research requires the workspace Node runtime.')
            if len(self.pending) >= 64:
                raise ValueError('Research queue full. Wait or cancel a queued study.')
            task.update(status='queued', label='Queued')
            self.save(task)
            self.pending[key] = (node, port)
            self.dispatch()
            return self.read(key)

    def dispatch(self):
        # Called under lock. Skip busy conversations without blocking unrelated work.
        occupied = {lane for _, lane in self.workers.values() if lane}
        for key in list(self.pending):
            if len(self.workers) >= self.capacity:
                break
            task = self.read(key)
            replay = task['prompt'].startswith('flagqai.study.reproduce.v1\n')
            lane = None if replay else (task['backend'], task['native'])
            if key in self.workers or lane in occupied:
                continue
            node, port = self.pending.pop(key)
            child = None
            try:
                child = subprocess.Popen([node, str(WORKER), str(port)],
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                    encoding='utf-8', cwd=WORKER.parent)
                task.update(status='running', label='Preparing reproduction…' if replay else 'Connecting to Agent…')
                self.save(task)
                child.stdin.write(json.dumps(dict(task=task,cwd=self.cwd))+'\n')
                child.stdin.flush()
            except OSError:
                if child:
                    child.kill()
                    child.wait()
                    child.stdin.close()
                    child.stdout.close()
                task.update(status='failed', label='Unable to launch research worker')
                self.save(task)
                continue
            self.workers[key] = (child, lane)
            if lane:
                occupied.add(lane)
            threading.Thread(target=self.watch, args=(key,child), daemon=True).start()

    def watch(self, key, child):
        try:
            for line in child.stdout:
                update = json.loads(line)
                with self.lock:
                    task = self.read(key)
                    if task['status']=='cancelling' and update.get('status') in ('failed','paused'):
                        update.update(status='cancelled',label='Cancelled')
                    if task['status'] in ('pausing','cancelling') and not update.get('status'):
                        update.pop('label',None)
                    task.update(update)
                    self.save(task)
                    if 'status' in update:
                        break
        finally:
            child.stdin.close()
            child.stdout.close()
            child.wait()
            with self.lock:
                self.workers.pop(key, None)
                task = self.read(key)
                if task['status'] in LIVE:
                    task.update(status='cancelled' if task['status']=='cancelling' else 'paused',
                                label='Worker interrupted · review before resuming')
                    self.save(task)
                self.dispatch()
