"""Workspace-scoped action adapter. UI and native CLI tools share the service.
No Agent loop, arbitrary file access, or executable user code lives here.
"""
import hashlib
import json
import re
from contextlib import closing
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from .editor_files import create_model, read_model
from quantum_workspace_protocol import source_hash


class BridgeConflict(ValueError):
    pass


class WorkspaceBridge:
    def __init__(self, settings, service, python_runs=None, research_packages=None):
        self.settings = settings
        self.root = settings.agent_cwd or settings.web_root.parent
        self.service = service
        self.python_runs = python_runs
        self.research_packages = research_packages
        self.path = settings.database_path.with_suffix('.bridge.sqlite3')
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.contexts = {}
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('CREATE TABLE IF NOT EXISTS actions (seq INTEGER PRIMARY KEY AUTOINCREMENT, client TEXT, session TEXT, request_id TEXT UNIQUE, payload TEXT)')
            db.execute('CREATE TABLE IF NOT EXISTS resources (id TEXT PRIMARY KEY, payload TEXT)')
            db.execute('CREATE TABLE IF NOT EXISTS deliveries (id TEXT PRIMARY KEY, fingerprint TEXT, outcome TEXT)')
            interrupted = db.execute('SELECT request_id,payload FROM actions').fetchall()
        for key, payload in interrupted:
            action = json.loads(payload)
            if action.get('status') == 'running':
                if action.get('operation') == 'run' and action.get('job_id'):
                    job = self.service.get_job(action['job_id'])
                    if job:
                        # The submission succeeded even if execution later failed.
                        result = {'job': job}
                        self.settle(key, {**action, 'status': 'completed', 'result': result}, result)
                        continue
                error = 'Local server restarted before the action outcome was recorded. Inspect existing programs and jobs before submitting another action.'
                self.settle(key, {**action, 'status': 'failed', 'error': error}, {'error': error})

    def context(self, client):
        with self.lock:
            value = self.contexts.get(client)
            if not value or time.time() - value['updated_at'] > 60:
                raise BridgeConflict('Workspace context expired. Open the Web workbench and try again.')
            return dict(value)

    def publish(self, data):
        client, session = self.identity(data)
        source = data.get('source')
        if not isinstance(source, str) or len(source.encode()) > (65536 if data.get('language') == 'python' else 32768):
            raise ValueError('Workspace source must be at most 64 KiB for Python or 32 KiB for other formats.')
        name = data.get('name')
        if not isinstance(name, str) or not 0 < len(name) <= 200:
            raise ValueError('Invalid model name.')
        if data.get('page') not in ('model', 'synthesis', 'program', 'execution', 'jobs'):
            raise ValueError('Invalid workspace page.')
        if data.get('language') not in (None,'qasm','python','notebook'): raise ValueError('Invalid source language.')
        value = {key: data.get(key) for key in ('page', 'name', 'source', 'editorFile', 'selectedProgramId', 'selectedJobId', 'shots', 'seed', 'turnSeq', 'dirty', 'language', 'notebookId')}
        value.update(client=client, session=session, source_hash=source_hash(source), updated_at=time.time())
        with self.lock:
            if client not in self.contexts and len(self.contexts) >= 64:
                expired = [key for key, item in self.contexts.items() if time.time() - item['updated_at'] > 60]
                for key in expired: self.contexts.pop(key, None)
                if len(self.contexts) >= 64: raise BridgeConflict('Too many active workbench clients.')
            self.contexts[client] = value
        return {'ready': True, 'source_hash': value['source_hash'], 'backend': self.service.health(),
                'adapter_path': str(self.root / 'packages/quantum-workspace/workbench.py' if (self.root / 'packages/quantum-workspace/workbench.py').is_file() else Path(__file__).resolve().parents[2] / 'workbench.py')}

    @staticmethod
    def identity(data):
        values = (data.get('client'), data.get('session'))
        if any(not isinstance(value, str) or not re.fullmatch(r'[a-zA-Z0-9-]{1,128}', value) for value in values):
            raise ValueError('A valid workbench client and native session are required.')
        return values

    def events(self, client, session, after, request_id=None):
        self.identity({'client': client, 'session': session})
        with self.lock, closing(sqlite3.connect(self.path)) as db, db:
            query = 'SELECT seq,payload FROM actions WHERE client=? AND session=? AND seq>?'
            args = (client, session, after)
            if request_id is not None:
                query += ' AND request_id=?'
                args += (request_id,)
            rows = db.execute(query + ' ORDER BY seq LIMIT 100', args).fetchall()
        return [{'seq': seq, **json.loads(payload)} for seq, payload in rows]

    def resource(self, resource_id):
        with self.lock, closing(sqlite3.connect(self.path)) as db, db:
            row = db.execute('SELECT payload FROM resources WHERE id=?', (resource_id,)).fetchone()
        if not row: raise ValueError('Compiled program was not found. Compile the model first.')
        return json.loads(row[0])

    def act(self, data):
        client, session = self.identity(data)
        context = self.context(client)
        if context['session'] != session:
            raise BridgeConflict('The active native session changed. Refresh status before acting.')
        operation = data.get('operation')
        if operation == 'status':
            result = {key: value for key, value in context.items() if key != 'source'} | {'backend': self.service.health()}
            if self.python_runs:
                result['python_environment'] = self.python_runs.environment()
            return result
        if operation == 'sdk.inspect':
            if not self.python_runs:
                raise ValueError('Python runtime unavailable.')
            return self.python_runs.inspect_sdk()
        if operation == 'draft.read':
            return {key: context.get(key) for key in ('name', 'source', 'source_hash', 'language', 'notebookId')}
        if operation == 'research.read':
            from .research_runs import read_research_run
            identity = data.get('run_id')
            if not isinstance(identity, str) or not re.fullmatch(r'invsqrt-[a-f0-9]{32}', identity):
                raise ValueError('Choose an archived research run.')
            record = read_research_run(self.settings, identity)
            if not record: raise ValueError('Research run not found.')
            return record
        if operation == 'research.inspect':
            from .research_coordination import source_snapshot
            return source_snapshot(self.settings, data.get('parent'))
        if operation == 'research.candidate.inspect':
            from .research_candidates import inspect_candidate_source
            return inspect_candidate_source(self.settings, data.get('parent'))
        if operation == 'research.coordinate':
            from .research_coordination import ResearchCoordination
            return ResearchCoordination(self.settings).act(session, {
                key: value for key, value in data.items()
                if key not in ('client', 'session', 'port', 'operation')
            })
        if operation == 'project.inspect':
            if not self.python_runs: raise ValueError('Python runtime unavailable.')
            return self.python_runs.projects.tree(data.get('project_id'))
        if operation == 'model.read': return read_model(self.root, data.get('model_id'))
        if operation == 'python.read':
            if not self.python_runs: raise ValueError('Python runtime unavailable.')
            run = self.python_runs.get(data.get('run_id'))
            if not run: raise ValueError('Python task not found.')
            return run
        if operation == 'experiment.read':
            result = self.python_runs.experiments.get(data.get('experiment_id')) if self.python_runs else None
            if not result: raise ValueError('Experiment not found.')
            return result
        if operation == 'job.read':
            result = self.service.get_job(data.get('job_id'))
            if not result and self.python_runs:
                result = (self.python_runs.experiments.get(data.get('job_id')) or {}).get('job')
            if not result: raise ValueError('Job not found.')
            return result
        if operation not in ('model.create', 'model.share', 'compile', 'run', 'focus', 'python.run', 'python.cancel', 'project.run', 'experiment.compare', 'research.present', 'research.export', 'research.propose'):
            raise ValueError('Unsupported workbench action.')
        key = data.get('request_id')
        if not isinstance(key, str) or not re.fullmatch(r'[a-zA-Z0-9-]{1,128}', key):
            raise ValueError('A stable request_id is required for mutations.')
        fingerprint = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
        with self.lock, closing(sqlite3.connect(self.path)) as db, db:
            prior = db.execute('SELECT fingerprint,outcome FROM deliveries WHERE id=?', (key,)).fetchone()
            if prior:
                if prior[0] != fingerprint: raise BridgeConflict('Request ID already belongs to different input.')
                if not prior[1]: raise BridgeConflict('Action outcome is unresolved; inspect existing resources before retrying.')
                result = json.loads(prior[1])
                if 'error' in result: raise BridgeConflict(result['error'])
                return result
            db.execute('INSERT INTO deliveries VALUES (?,?,NULL)', (key, fingerprint))
            base = {'id': key, 'operation': operation, 'status': 'running', 'created_at': time.time(), 'turn_seq': context.get('turnSeq'), 'origin': 'ui' if data.get('origin') == 'ui' else 'agent'}
            if operation == 'run':
                # Reserve the job identity before dispatch, never from caller data.
                base['job_id'] = str(uuid.uuid4())
            db.execute('INSERT INTO actions (client,session,request_id,payload) VALUES (?,?,?,?)', (client, session, key, json.dumps(base)))
        try:
            result = self.execute(operation, data, context, job_id=base.get('job_id'))
            final = {**base, 'status': 'completed', 'result': result}
        except Exception as error:
            result = {'error': str(error)[:2000]}
            final = {**base, 'status': 'failed', **result}
            self.settle(key, final, result)
            raise
        self.settle(key, final, result)
        return result

    def settle(self, key, final, result):
        # A new sequence makes settlement observable to clients that saw Running.
        with self.lock, closing(sqlite3.connect(self.path)) as db, db:
            old = db.execute('SELECT client,session FROM actions WHERE request_id=?', (key,)).fetchone()
            db.execute('DELETE FROM actions WHERE request_id=?', (key,))
            db.execute('INSERT INTO actions (client,session,request_id,payload) VALUES (?,?,?,?)', (*old, key, json.dumps(final)))
            db.execute('UPDATE deliveries SET outcome=? WHERE id=?', (json.dumps(result), key))

    def execute(self, operation, data, context, *, job_id=None):
        if operation == 'research.export':
            if not self.research_packages:
                raise ValueError('Research export unavailable.')
            return {'export': self.research_packages.prepare_export(data.get('run_ids'), data.get('goal'))}
        if operation == 'research.propose':
            from .research_candidates import propose_candidate
            return propose_candidate(self.settings, data.get('parent'), {
                key: value for key, value in data.items()
                if key not in ('client', 'session', 'port', 'operation', 'parent')
            })
        if operation == 'research.present':
            # Validate the saved record again before recording a navigation target.
            record = self.act({'client': context['client'], 'session': context['session'],
                               'operation': 'research.read', 'run_id': data.get('run_id')})
            evidence = {key: record.get(key) for key in ('id', 'status', 'source_sha256', 'comparison', 'current_comparison')}
            return {'research_run': {'id': record['id']}, 'page': 'jobs', 'evidence': evidence}
        if operation == 'project.run':
            if not self.python_runs: raise ValueError('Python runtime unavailable.')
            if data.get('origin') != 'ui' and not data.get('expected_hash'):
                raise BridgeConflict('Inspect the project snapshot hash before running it.')
            return {'python_run': self.python_runs.submit_project(data)}
        if operation == 'model.share' and context.get('language') == 'notebook':
            raise BridgeConflict('The active draft is a notebook snapshot, not executable Python or QASM. Use the notebook workspace to save or run cells.')
        if operation in ('model.create', 'model.share'):
            source = context['source'] if operation == 'model.share' else data.get('source')
            if operation == 'model.share' and data.get('expected_hash') != context['source_hash']:
                raise BridgeConflict('The browser draft changed. Refresh status before sharing it.')
            language = context.get('language') or 'qasm' if operation == 'model.share' else data.get('language','qasm')
            file = create_model(self.root, source, language)
            return {'file': file, 'name': str(data.get('name') or context['name'])[:200], 'expected_name': context['name'], 'expected_source': context['source'], 'expected_link': context.get('editorFile')}
        if operation in ('python.run','python.cancel'):
            if not self.python_runs: raise ValueError('Python runtime unavailable.')
            if operation == 'python.cancel': return {'python_run':self.python_runs.cancel(data.get('run_id'))}
            if data.get('model_id'):
                model = read_model(self.root, data['model_id'])
                if not model['id'].endswith('.py') or model['revision'] != data.get('expected_revision'): raise BridgeConflict('Read the current Python model revision before running.')
                source = model['source']
            else: source = data.get('source')
            return {'python_run':self.python_runs.submit({'source':source,'name':data.get('name') or context['name'], **({'synthesis_path':data['synthesis_path']} if 'synthesis_path' in data else {})})}
        if operation == 'compile':
            if data.get('model_id'):
                model = read_model(self.root, data['model_id'])
                if not model['id'].endswith('.qasm'): raise ValueError('Use python.run for Python source.')
                if model['revision'] != data.get('expected_revision'):
                    raise BridgeConflict('Shared model revision changed. Read it again before compiling.')
                source = model['source']
            else: source = data.get('source')
            compiled = self.service.compile({'source': source})
            program = {'id': str(uuid.uuid4()), 'name': str(data.get('name') or context['name'])[:200], 'source': source, 'compiled': compiled, 'created': int(time.time()*1000)}
            with self.lock, closing(sqlite3.connect(self.path)) as db, db:
                db.execute('INSERT INTO resources VALUES (?,?)', (program['id'], json.dumps(program)))
            return {'program': program}
        if operation == 'run':
            program = self.resource(data['program_id']) if data.get('program_id') else None
            source = program['source'] if program else data.get('source')
            return {'job': self.service.submit({'source': source, 'shots': data.get('shots', 1024), 'seed': data.get('seed', 42), 'name': data.get('name') or (program['name'] if program else context['name'])}, job_id=job_id)}
        if operation == 'focus':
            if data.get('page') not in ('model', 'program', 'execution', 'jobs'): raise ValueError('Invalid target page.')
            return {key: data.get(key) for key in ('page', 'program_id', 'job_id')}
        if operation == 'experiment.compare':
            if not self.python_runs: raise ValueError('Python runtime unavailable.')
            left, right = data.get('baseline_id'), data.get('variant_id')
            if not left or not right or left == right: raise ValueError('Choose two distinct saved experiments.')
            for identity in (left, right):
                record = self.python_runs.experiments.get(identity)
                if not record or not record.get('job'): raise ValueError('Both experiments need saved results.')
            return {'page': 'jobs', 'comparison': {'left': left, 'right': right}}
