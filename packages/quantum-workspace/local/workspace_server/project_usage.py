"""Local accounting for Web chat turns. Never replay input or persist permission content."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection, HTTPException
import json
import re
import sqlite3
from threading import Event, Thread
import time

from .projects import ProjectConflict


def limits(value):
    if not isinstance(value, dict) or value.keys() - {'tokens', 'seconds', 'amount', 'currency'}:
        raise ValueError('Invalid project budget.')
    for key in ('tokens', 'seconds'):
        if key in value and (type(value[key]) is not int or not 0 < value[key] <= 2**53-1):
            raise ValueError('Expected a positive whole number.')
    if 'currency' in value or 'amount' in value:
        amount = value.get('amount')
        if (value.get('currency') not in ('USD', 'CNY') or type(amount) not in (int, float)
                or not 0 < amount <= 1e100):
            raise ValueError('Choose a positive amount in USD or CNY.')
    return value


def totals(db, project):
    row = db.execute('SELECT limits FROM chat_limits WHERE project=?', (project,)).fetchone()
    budget = json.loads(row[0]) if row else {}
    count, tokens, measured, elapsed, timed = db.execute(
        'SELECT COUNT(*), SUM(tokens), COUNT(tokens), SUM(elapsed), COUNT(elapsed) '
        'FROM chat_usage WHERE project=?', (project,)).fetchone()
    charges = [dict(currency=c, amount=v, estimated=bool(e), turns=n) for c, v, e, n in db.execute(
        'SELECT currency,SUM(amount),MAX(estimated),COUNT(*) FROM chat_usage '
        'WHERE project=? AND amount IS NOT NULL GROUP BY currency ORDER BY currency', (project,))]
    ratios = {}
    if budget.get('tokens') and measured:
        ratios['tokens'] = tokens / budget['tokens']
    if budget.get('seconds') and timed:
        ratios['seconds'] = elapsed / (budget['seconds'] * 1000)
    for charge in charges:
        if budget.get('currency') == charge['currency']:
            ratios[charge['currency']] = min(1e12, charge['amount'] / budget['amount'])
    metric = max(ratios, key=ratios.get, default=None)
    return dict(limits=budget, count=count, tokens=tokens, measured=measured, elapsed=elapsed, timed=timed,
                charges=charges, metric=metric, ratio=ratios.get(metric, 0))


def samples(usage):
    fields = [usage.get('input'), usage.get('output'), usage.get('cacheRead', 0), usage.get('cacheWrite', 0)]
    tokens = sum(fields) if all(type(n) is int and 0 <= n < 2**50 for n in fields) else None
    cost = usage.get('cost') or {}
    amount, currency = cost.get('amount'), cost.get('currency')
    if (type(amount) not in (float, int) or not 0 <= amount <= 1e100 or
            not isinstance(currency, str) or not re.fullmatch('[A-Z]{3}', currency) or
            cost.get('source') not in ('backend', 'estimate')):
        return tokens, None, None, None
    return tokens, amount, currency, cost['source'] == 'estimate'


def identity(session):
    return json.dumps([session['cwd'], session['backendId'], session['sessionId']], separators=(',', ':'))


class ProjectUsage:
    def __init__(self, path, settings):
        self.path = path
        self.settings = settings
        self.closed = Event()
        with sqlite3.connect(path) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS chat_limits(project TEXT PRIMARY KEY, limits TEXT);
                CREATE TABLE IF NOT EXISTS chat_usage(
                    project TEXT, chat TEXT, message TEXT, resource TEXT, turn INTEGER, started INTEGER,
                    tokens INTEGER, amount REAL, currency TEXT, estimated INTEGER, elapsed INTEGER,
                    outcome TEXT, stopping INTEGER DEFAULT 0, created REAL,
                    PRIMARY KEY(chat,message));
                CREATE INDEX IF NOT EXISTS usage_project ON chat_usage(project);
                CREATE INDEX IF NOT EXISTS usage_live ON chat_usage(resource) WHERE resource IS NOT NULL;
            """)
        self.thread = Thread(target=self.watch, daemon=True)
        self.thread.start()

    def close(self):
        self.closed.set()
        self.thread.join(3)

    def report(self, project, update=None, summary=False):
        with sqlite3.connect(self.path) as db:
            if update is not None:
                db.execute('INSERT OR REPLACE INTO chat_limits VALUES(?,?)', (project, json.dumps(limits(update))))
            else:
                db.execute('BEGIN')
            result = totals(db, project)
            # Aggregate all turns before paging. Recent sessions and turns are for drill-down only.
            if summary:
                return dict(result, sessions=[])
            sessions = []
            for chat, count, tokens, elapsed in db.execute(
                    'SELECT chat,COUNT(*),SUM(tokens),SUM(elapsed) FROM chat_usage WHERE project=? '
                    'GROUP BY chat ORDER BY MAX(created) DESC LIMIT 30', (project,)):
                _, backend, sid = json.loads(chat)
                charges = [dict(currency=c, amount=a, estimated=bool(e)) for c,a,e in db.execute(
                    'SELECT currency,SUM(amount),MAX(estimated) FROM chat_usage WHERE chat=? AND amount IS NOT NULL '
                    'GROUP BY currency', (chat,))]
                turns = [dict(turn=t, tokens=n, elapsed=ms, amount=a, currency=c, estimated=bool(e), outcome=o)
                         for t,n,ms,a,c,e,o in db.execute(
                    'SELECT turn,tokens,elapsed,amount,currency,estimated,outcome FROM chat_usage '
                    'WHERE chat=? ORDER BY created DESC LIMIT 40', (chat,))]
                sessions.append(dict(backend=backend, id=sid, count=count, tokens=tokens,
                                     elapsed=elapsed, charges=charges, turns=turns))
            return dict(result, sessions=sessions)

    def admit(self, project, session, message, steer=False):
        chat = identity(session)
        if not isinstance(message, str) or not 0 < len(message) <= 512:
            raise ValueError('Invalid message ID.')
        with sqlite3.connect(self.path) as db:
            db.execute('BEGIN IMMEDIATE')
            owner = db.execute('SELECT project FROM chat_usage WHERE chat=? LIMIT 1', (chat,)).fetchone()
            if owner and owner[0] != project:
                raise ProjectConflict('This session belongs to a different project.')
            if totals(db, project)['ratio'] >= 1:
                raise ProjectConflict('Project budget reached. Review the budget in Task center.')
            if not steer:
                db.execute('INSERT OR IGNORE INTO chat_usage(project,chat,message,resource,created) VALUES(?,?,?,?,?)',
                           (project,chat,message,session['id'],time.time()))

    def rebind(self, session):
        # Only follow the same durable backend, session and checkout.
        with sqlite3.connect(self.path) as db:
            db.execute('UPDATE chat_usage SET resource=? WHERE outcome IS NULL AND rowid IN '
                       '(SELECT MAX(rowid) FROM chat_usage WHERE chat=?)',
                       (session['id'], identity(session)))

    def active(self, resource):
        with sqlite3.connect(self.path) as db:
            return bool(db.execute('SELECT 1 FROM chat_usage WHERE resource=?', (resource,)).fetchone())

    def refused(self, session, message):
        with sqlite3.connect(self.path) as db:
            db.execute('DELETE FROM chat_usage WHERE chat=? AND message=? AND turn IS NULL', (identity(session), message))

    def observe(self, activity):
        session = activity['session']
        task = activity.get('task') or {}
        turn, start = task.get('turn'), task.get('startedAt')
        if type(turn) is not int or type(start) not in (float,int) or not task.get('messageId'):
            return
        key = (identity(session), task['messageId'])
        usage = activity.get('usage') or {}
        values = samples(usage if usage.get('turn') == turn else {})
        live = session['status'] in ('running','requires-action') and not task.get('outcome')
        end = task.get('endedAt') or (time.time()*1000 if live else None)
        elapsed = int(end-start) if end is not None and 0 <= end-start <= 2**53 else None
        with sqlite3.connect(self.path) as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute(
                'SELECT project,turn,started,outcome,stopping,rowid FROM chat_usage '
                'WHERE chat=? AND message=? AND resource=?', (*key, session['id'])).fetchone()
            if not row or row[3] or (row[1] is not None and row[1:3] != (turn,start)):
                return
            # A second submission may be refused while the first is running.
            # Retire older bindings only when the new task actually appears.
            if row[1] is None:
                db.execute('UPDATE chat_usage SET resource=NULL WHERE chat=? AND rowid<? AND resource IS NOT NULL',
                           (key[0], row[5]))
            db.execute("""UPDATE chat_usage SET turn=?,started=?,tokens=COALESCE(?,tokens),
                       amount=COALESCE(?,amount),currency=COALESCE(?,currency),estimated=COALESCE(?,estimated),
                       elapsed=COALESCE(?,elapsed),outcome=?,resource=? WHERE chat=? AND message=?""",
                       (turn,start,*values,elapsed,task.get('outcome'),None if task.get('outcome') else session['id'],*key))
            # Retry only after a fresh live sample, never on a stale receipt.
            if live and row[4] < time.time()-10 and not activity.get('stopping') and totals(db,row[0])['ratio'] >= 1:
                db.execute('UPDATE chat_usage SET stopping=? WHERE chat=? AND message=?', (int(time.time()), *key))
                return turn

    def poll(self, resource):
        if self.closed.is_set() or not isinstance(resource, str) or not re.fullmatch('[a-zA-Z0-9-]+', resource):
            return
        port = self.settings.external_agent_port if resource.startswith('ext-') else self.settings.harness_port
        if not port:
            return
        conn = HTTPConnection('127.0.0.1', port, timeout=2)
        path = '/v1/sessions/' + resource
        try:
            conn.request('GET', path + '/activity')
            response = conn.getresponse()
            raw = response.read(2097153)
            if response.status == 404:
                with sqlite3.connect(self.path) as db:
                    db.execute('UPDATE chat_usage SET resource=NULL WHERE resource=?', (resource,))
            if response.status != 200 or len(raw) > 2097152:
                return
            activity = json.loads(raw)
            if activity['session']['id'] != resource:
                return
            turn = self.observe(activity)
            if turn is not None and not self.closed.is_set():
                conn.request('POST', path + '/cancel', json.dumps(dict(cause='interrupt', expectedTurn=turn)),
                             {'Content-Type':'application/json'})
                conn.getresponse().read()
        except (OSError, HTTPException, ValueError, KeyError, TypeError, AttributeError, OverflowError, sqlite3.Error):
            return
        finally:
            conn.close()

    def watch(self):
        with ThreadPoolExecutor(max_workers=4) as pool:
            while not self.closed.wait(1):
                try:
                    with sqlite3.connect(self.path) as db:
                        resources = [r for r, in db.execute(
                            'SELECT DISTINCT resource FROM chat_usage WHERE resource IS NOT NULL')]
                        if resources:
                            db.execute('UPDATE chat_usage SET resource=NULL WHERE resource IS NOT NULL AND turn IS NULL AND created<?',
                                       (time.time()-120,))
                    list(pool.map(self.poll, resources))
                except sqlite3.Error:
                    continue
