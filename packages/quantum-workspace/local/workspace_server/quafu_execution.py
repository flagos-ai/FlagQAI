"""Explicit, local-only QUAFU gateway. No provider payloads or exceptions in HTTP errors."""
from contextlib import closing
import hashlib
import importlib.metadata
import re
import secrets
import sqlite3
import threading
import time


class QuafuError(Exception):
    pass


def require(condition, code='invalid'):
    if not condition:
        raise QuafuError(code)


def client_for(key):
    try:
        require(importlib.metadata.version('quafu-sdk') == '0.3.0', 'sdk')
        from quafu import Client
    except Exception:
        raise QuafuError('sdk') from None
    # The pinned SDK otherwise retries POST /jobs after ambiguous failures.
    class SingleSubmitClient(Client):
        def _request(self, method, path, **kwargs):
            if method == 'POST':
                kwargs['retry'] = 'none'
            return super()._request(method, path, **kwargs)

    return SingleSubmitClient(api_key=key, base_url='https://quafu.com.cn')


def devices(client):
    items = []
    for row in client.devices():
        name = row.get('name')
        size = row.get('n_qubits')
        if (row.get('kind') != 'real' or row.get('paradigm', 'gate') != 'gate'
                or not isinstance(name, str) or not re.fullmatch(r'[A-Za-z0-9_.-]{1,96}', name)
                or name.lower().startswith('all-') or type(size) is not int or size <= 0):
            continue
        queue = row.get('queue')
        items.append(dict(name=name, qubits=size, online=row.get('status') == 'online',
                          queue=queue if type(queue) is int and queue >= 0 else None))
    return items


def quota(client):
    try:
        data = client.stats(days=1)['quota']['real']
    except Exception:
        raise QuafuError('quota') from None
    require(isinstance(data, dict), 'quota')
    used, limit = data.get('used'), data.get('hard_limit')
    require(type(used) is int and type(limit) is int and 0 <= used <= limit, 'quota')
    return dict(used=used, limit=limit, degraded=bool(data.get('degraded')))


def validate(program, shots, device):
    require(type(shots) is int and shots in range(1024, 8193, 1024), 'shots')
    require(isinstance(program, str) and 0 < len(program) <= 65536 and program.isascii(), 'qasm')
    code = re.sub(r'//[^\n]*', '', program).strip()
    require(code.startswith('OPENQASM 2.0;') and re.search(r'\bmeasure\s+', code), 'qasm')
    require(not re.search(r'\binclude\b', code.replace('include "qelib1.inc";', '')), 'qasm')
    registers = re.findall(r'\bqreg\s+\w+\s*\[\s*([0-9]{1,6})\s*\]\s*;', code)
    require(registers and len(registers) == len(re.findall(r'\bqreg\b', code))
            and 0 < sum(map(int, registers)) <= device['qubits'], 'qasm')


class QuafuExecution:
    def __init__(self, credentials, path, factory=client_for):
        self.credentials = credentials
        self.path = str(path) + '.quafu'
        self.factory = factory
        self.pending = {}
        self.lock = threading.Lock()

    def history(self, owner, receipt=None):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('CREATE TABLE IF NOT EXISTS jobs(owner TEXT, job TEXT, device TEXT, shots INTEGER, digest TEXT)')
            if receipt:
                db.execute('INSERT INTO jobs VALUES (?,?,?,?,?)', (owner, *receipt))
            db.row_factory = sqlite3.Row
            return [dict(r) for r in db.execute(
                'SELECT job, device, shots, digest FROM jobs WHERE owner=? ORDER BY rowid DESC LIMIT 25', (owner,))]

    def request(self, body):
        require(isinstance(body, dict))
        action = body.get('action')
        if action == 'accounts':
            return {'accounts': self.credentials.quafu_accounts()}
        require(action in ('connect', 'review', 'submit', 'status'))
        if action == 'submit':
            require(set(body) == {'action', 'ticket'} and isinstance(body['ticket'], str))
            with self.lock:
                plan = self.pending.pop(body['ticket'], None)
            require(plan and time.monotonic() < plan['expires'], 'expired')
            body = plan['body']
        account = body.get('account')
        require(isinstance(account, str) and account)
        key = self.credentials.quafu_accounts(account)
        require(key, 'credential')
        fingerprint = hashlib.sha256(key.encode()).digest()
        if action == 'submit':
            require(fingerprint == plan['fingerprint'], 'changed')
        client = self.factory(key)
        owner = client.whoami().get('public_id')
        require(isinstance(owner, str) and 0 < len(owner) <= 128, 'credential')
        if action == 'connect':
            # Account history is still readable during a discovery or quota outage.
            try:
                allowance = quota(client)
            except QuafuError:
                allowance = None
            try:
                chips = devices(client)
            except Exception:
                chips = []
            return dict(owner=owner, devices=chips, quota=allowance, jobs=self.history(owner))
        require(body.get('owner') == owner, 'changed')
        if action == 'status':
            return self.status(client, body.get('job'))
        device = next((d for d in devices(client) if d['name'] == body.get('device')), None)
        require(device and device['online'], 'device')
        program, shots = body.get('qasm'), body.get('shots')
        validate(program, shots, device)
        allowance = quota(client)
        require(allowance['used'] < allowance['limit'], 'quota')
        digest = hashlib.sha256(program.encode()).hexdigest()
        if action == 'review':
            ticket = secrets.token_urlsafe(32)
            now = time.monotonic()
            with self.lock:
                self.pending = {t: p for t, p in self.pending.items() if p['expires'] > now}
                require(len(self.pending) < 64, 'busy')
                self.pending[ticket] = dict(expires=now + 180, fingerprint=fingerprint,
                                            body=dict(account=account, owner=owner, device=device['name'],
                                                      shots=shots, qasm=program), allowance=allowance)
            return dict(ticket=ticket, digest=digest, quota=allowance, device=device, owner=owner, shots=shots)
        require(time.monotonic() < plan['expires'], 'expired')
        require(allowance == plan['allowance'], 'changed')
        try:
            job = client.submit(program, target=device['name'], shots=shots,
                                compiler='qiskit', name='FlagQAI-' + digest[:12])
            job_id = job.id
            require(isinstance(job_id, str) and re.fullmatch(r'[a-zA-Z0-9_-]{1,128}', job_id))
        except Exception:
            # A failed response does not prove that the provider rejected the job.
            raise QuafuError('uncertain') from None
        try:
            self.history(owner, (job_id, device['name'], shots, digest))
        except sqlite3.Error:
            return dict(job=job_id, saved=False)
        return dict(job=job_id, saved=True)

    @staticmethod
    def status(client, job_id):
        require(isinstance(job_id, str) and re.fullmatch(r'[a-zA-Z0-9_-]{1,128}', job_id))
        job = client.job(job_id)
        status = job.status()
        require(status in ('Finished', 'Queued', 'Running', 'Failed', 'Cancelled', 'PartiallyFinished'), 'result')
        if status != 'Finished':
            return dict(job=job_id, status=status)
        result = job.result(timeout=15)
        counts = result.counts
        require(isinstance(counts, dict) and counts and result.bit_order == 'c0_rightmost'
                and all(re.fullmatch('[01]+', k) and type(v) is int and v >= 0 for k, v in counts.items())
                and sum(counts.values()) == result.shots_returned, 'result')
        return dict(job=job_id, status=status, counts=counts, shots=result.shots_returned)
