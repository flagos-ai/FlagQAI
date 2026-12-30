"""One reviewable Python change set per project. Only explicit approval writes it."""
import json
import time
from difflib import SequenceMatcher
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import threading
import uuid

from .task_checks import SUITE, REPAIRS, test_paths, test_bundle
from .projects import ProjectConflict, TEXT_LIMIT, digest, manifest_hash, parts

WORKER = Path(__file__).resolve().parents[3] / 'workspace-service' / 'project-turn.mjs'


def bounded(files):
    if len(files) > 64 or sum(len(v.encode()) for v in files.values()) > 65536:
        raise ValueError('Use a project with up to 64 sources and 64 KiB of text.')


def proposal(text, files):
    try:
        data = json.loads(re.sub(r'^\x60{3}(?:json)?\s*|\s*\x60{3}$', '', text.strip()))
    except ValueError:
        raise ValueError('Expected a JSON object containing complete Python files.')
    changes = data.get('files') if isinstance(data, dict) else None
    if not isinstance(changes, dict) or not 1 <= len(changes) <= 16:
        raise ValueError('Return between 1 and 16 Python files in files.')
    for path, source in changes.items():
        parts(path)
        if (not path.endswith('.py') or not isinstance(source, str) or '\0' in source
                or len(source.encode()) > TEXT_LIMIT):
            raise ValueError('Use UTF-8 Python files of at most 32 KiB each.')
    merged = {**files, **changes}
    if len({p.casefold() for p in merged}) != len(merged):
        raise ValueError('Ambiguous file names.')
    bounded(merged)
    return merged


def change(path, before, after):
    # Publish the exact splice ranges used on apply so duplicate lines cannot
    # cause the client and server to select different occurrences.
    old, new = (before or '').split('\n'), after.split('\n')
    if not before or not after or len(old)*len(new) > 1000000:
        ranges = [(0, len(old), 0, len(new))]
    else:
        ranges = [(a,b,c,d) for op,a,b,c,d in SequenceMatcher(None, old, new, autojunk=False).get_opcodes()
                  if op != 'equal']
    return dict(path=path, before=before, after=after, ranges=ranges)


def merge(item, indices):
    ranges = item.get('ranges')
    if (not ranges or not isinstance(indices, list) or not indices or
            not all(type(i) is int and 0 <= i < len(ranges) for i in indices)
            or len(set(indices)) != len(indices)):
        raise ValueError('Choose valid change blocks.')
    old = (item['before'] or '').split('\n')
    new = item['after'].split('\n')
    for index in sorted(indices, reverse=True):
        a,b,c,d = ranges[index]
        old[a:b] = new[c:d]
    source = '\n'.join(old)
    if len(source.encode()) > TEXT_LIMIT:
        raise ValueError('Selected changes exceed 32 KiB.')
    try:
        compile(source, item['path'], 'exec', dont_inherit=True)
    except SyntaxError as error:
        raise ValueError('Selected changes do not compile: ' + str(error))
    return source


class ProjectTasks:
    def __init__(self, control, runs):
        self.control, self.runs = control, runs
        self.projects = control.projects
        self.active = {}
        self.previews = {}
        self.path = control.path
        with sqlite3.connect(self.path) as db:
            db.execute('CREATE TABLE IF NOT EXISTS project_tasks(project TEXT PRIMARY KEY, data TEXT NOT NULL)')

    def read(self, project):
        with sqlite3.connect(self.path) as db:
            row = db.execute('SELECT data FROM project_tasks WHERE project=?', (project,)).fetchone()
        if not row:
            return None
        task = json.loads(row[0])
        if task['status'] == 'running' and project not in self.active:
            task.update(status='failed', error='Service interrupted.', resumable=True)
        return task

    def store(self, task):
        with sqlite3.connect(self.path) as db:
            db.execute('INSERT OR REPLACE INTO project_tasks VALUES (?,?)', (task['project'], json.dumps(task)))

    def tree(self, project):
        tree = self.projects.tree(project, sources=True)
        if tree['truncated'] or tree['errors']:
            raise ValueError('Resolve incomplete project scan before continuing.')
        return tree

    def launch(self, task, tree, port):
        project = task['project']
        self.store(task)
        stop = threading.Event()
        self.active[project] = stop
        threading.Thread(target=self.work, args=(task, tree, port, stop), daemon=True).start()
        return {'task': self.read(project)}

    def handle(self, project, data, port):
        with self.projects.lock:
            self.projects.get(project)
            task = self.read(project)
            action = data.get('action')
            if action == 'status':
                if task and task['status']=='running':
                    task['stream'] = self.previews.get(project, '')
                if task and task['status']=='review' and project in self.active:
                    task['checking'] = True
                return {'task': task}
            if action == 'start':
                if project in self.active or len(self.active) >= 2:
                    raise ProjectConflict('A project task is still running.')
                if task and (task['id'] != data.get('id') or task['status'] == 'review'):
                    raise ProjectConflict('Review or discard the current task first.')
                goal, backend, entry = data.get('goal'), data.get('backend'), data.get('entry', '')
                if backend not in ('dsh', 'codex') or not isinstance(goal, str) or not 1 <= len(goal.strip()) <= 4000:
                    raise ValueError('Choose DSH or Codex and describe your task.')
                model = data.get('model')
                if model is not None and (not isinstance(model, dict) or set(model) != {'provider', 'model'}
                        or not all(isinstance(x, str) and 0 < len(x) <= 256 for x in model.values())):
                    raise ValueError('Choose a configured provider and model.')
                repairs = data.get('repairs', REPAIRS)
                if type(repairs) is not int or not 0 <= repairs <= REPAIRS:
                    raise ValueError('Choose zero to three repair attempts.')
                tests = data.get('tests', False)
                if type(tests) is not bool or (tests and entry != ''):
                    raise ValueError('Choose test discovery or one entry script.')
                if tests:
                    self.check_runner()
                if entry != '':
                    parts(entry)
                    if not entry.endswith('.py'):
                        raise ValueError('Choose a Python script to run.')
                    self.check_runner()
                tree = self.tree(project)
                bounded(tree['sources'])
                if tree['snapshot_hash'] != data.get('hash'):
                    raise ProjectConflict('Project changed. Refresh before starting.')
                files = {p:s for p,s in tree['sources'].items() if p.endswith('.py')}
                task = dict(id=uuid.uuid4().hex, project=project, backend=backend, model=model, goal=goal, entry=entry, tests=tests, repairs=repairs, checks=[],
                            hash=tree['snapshot_hash'], status='running', changes=[], stamps=[time.time()], events=[
                                'Read ' + (', '.join(files) or 'empty Python project')])
                return self.launch(task, tree, port)
            if not task or task['id'] != data.get('id'):
                raise ProjectConflict('Task changed. Refresh first.')
            if action == 'cancel' and project in self.active:
                self.active[project].set()
                return {'task': task}
            if project in self.active:
                raise ProjectConflict('A project task is still running.')
            if action == 'resume' and task.get('resumable') and task['status'] in ('cancelled', 'failed'):
                if len(self.active) >= 2:
                    raise ProjectConflict('A project task is still running.')
                tree = self.tree(project)
                if tree['snapshot_hash'] != task['hash']:
                    raise ProjectConflict('Project changed. Start a new task.')
                if task.get('tests') or task['entry']:
                    self.check_runner()
                task.update(status='running', id=uuid.uuid4().hex)
                task.pop('error', None)
                task.pop('resumable')
                task['events'].append('Resumed task')
                task['stamps'].append(time.time())
                return self.launch(task, tree, port)
            if action == 'discard' and task['status'] == 'review':
                task.update(status='discarded', changes=[])
                self.store(task)
                return {'task': task}
            undo = action == 'undo' and task['status'] == 'applied'
            if not undo and not (action == 'apply' and task['status'] == 'review'):
                raise ProjectConflict('Action unavailable for this task.')
            tree = self.tree(project)
            sources = tree['sources']
            if not undo and tree['snapshot_hash'] != task['hash']:
                raise ProjectConflict('Project changed since the proposal. Discard and start again.')
            changes = {c['path']:c for c in task['changes']}
            paths = task['accepted'] if undo else data.get('paths')
            if (not isinstance(paths, list) or not paths or not all(isinstance(p,str) and p in changes for p in paths)
                    or len(set(paths)) != len(paths)):
                raise ValueError('Select files to apply.')
            if undo and any(sources.get(p) != changes[p]['after'] for p in paths):
                raise ProjectConflict('An applied file changed. Undo stopped to preserve it.')
            target = {p:changes[p]['before' if undo else 'after'] for p in paths}
            if not undo:
                blocks = data.get('blocks', {})
                if not isinstance(blocks, dict) or not set(blocks) <= set(paths):
                    raise ValueError('Invalid selected files.')
                for path, indices in blocks.items():
                    item = changes[path]
                    target[path] = merge(item, indices)
                    item.update(change(path, item['before'], target[path]))
                task['partial'] = bool(blocks) or len(paths) != len(changes)
            if undo or not task['partial']:
                return self.save_selection(task, sources, target, paths, undo)
            # Never hold the workspace lock while running a user test. Keep the
            # original proposal intact for a retry if the subset fails.
            stop = threading.Event()
            self.active[project] = stop
        try:
            candidate = {**sources, **target}
            bounded(candidate)
            try:
                problem = self.verify(tree, candidate, SUITE if task.get('tests') else task['entry'], stop, lambda _: None)
            except (ValueError, OSError, RuntimeError) as error:
                raise ValueError('Selection not saved. ' + str(error)) from error
            with self.projects.lock:
                if stop.is_set():
                    raise ValueError('Verification cancelled. No files saved.')
                if problem:
                    raise ValueError('Selection not saved. ' + str(problem)[-1200:])
                if self.tree(project)['snapshot_hash'] != task['hash']:
                    raise ProjectConflict('Project changed during verification. Nothing saved.')
                task['verified_selection'] = 'tests' if task.get('tests') else task['entry'] or 'syntax'
                return self.save_selection(task, sources, target, paths, False)
        finally:
            with self.projects.lock:
                self.active.pop(project, None)

    def save_selection(self, task, sources, target, paths, undo):
        project = task['project']
        written = self.control.restore(project, sources, target, paths, 'Before task undo' if undo else 'Before Agent edits')
        task.update(status='undone' if undo else 'applied', accepted=paths)
        if 'stamps' in task:
            task['stamps'].append(time.time())
        label = 'Undone' if undo else 'Saved'
        if not undo and task['partial']:
            label = 'Saved selection · ' + ('Tests passed' if task.get('tests') else task['entry'] + ' passed' if task['entry'] else 'Syntax passed')
        task['events'].append(label + ' · ' + ', '.join(paths))
        self.store(task)
        return {'task':task, 'files':[f for f in written if f['revision']]}

    def check_runner(self):
        selected = self.runs.selected_settings()
        if selected.compute_transport != 'local' or not selected.macos_python_isolation:
            raise ValueError('Automatic execution requires the isolated local macOS runner. Use syntax checks instead.')

    def ask(self, port, payload, stop):
        node = os.environ.get('FQ_STUDY_NODE') or shutil.which('node')
        if not node:
            raise ValueError('Node.js is required for Agent tasks.')
        with subprocess.Popen([node, str(WORKER), str(port)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, text=True) as child:
            project = payload.pop('project')
            body = json.dumps(payload)
            consumed = 0
            stream = ''
            while True:
                try:
                    output, _ = child.communicate(body, timeout=.3)
                    break
                except subprocess.TimeoutExpired as pending:
                    # communicate() retains cumulative bytes across timeout retries.
                    raw = pending.output or b''
                    end = raw.rfind(b'\n') + 1
                    if end > consumed:
                        for line in raw[consumed:end].splitlines():
                            frame = json.loads(line)
                            stream = ('' if frame.get('reset') else stream) + frame['delta']
                        consumed = end
                        self.previews[project] = stream
                    body = None
                    if stop.is_set():
                        child.terminate()
                        try: child.wait(7)
                        except subprocess.TimeoutExpired: child.kill()
                        raise ValueError('Cancelled')
        if not output:
            raise ValueError('Agent worker exited without a proposal.')
        result = json.loads(output.split('\n')[-1])
        if 'error' in result:
            raise ValueError(result['error'])
        return result['text']

    def verify(self, tree, files, entry, stop, emit):
        for path, source in files.items():
            if path.endswith('.py'):
                try: compile(source, path, 'exec', dont_inherit=True)
                except SyntaxError as error: return str(error)
        if not entry:
            return ''
        suite = entry == SUITE
        if suite:
            entry, files = test_bundle(files)
        if not files.get(entry, '').strip():
            return 'Missing or empty verification entry: ' + entry
        label = ', '.join(test_paths(files)) if suite else entry
        emit('Running ' + label)
        project = dict(id=tree['id'], path=tree['path'], name=tree['name'], entry=entry,
                       disk_hash=tree['snapshot_hash'], snapshot_hash=manifest_hash(files),
                       files=[dict(path=p, sha256=digest(s.encode())) for p,s in sorted(files.items())])
        with self.runs.quantum.environments.lock:
            self.check_runner()
            run = self.runs.submit(dict(name='Agent check · '+entry, source=files[entry]),
                                    bundle=dict(project=project, files=files, entry=entry), isolated=True)
        while run['status'] in ('queued','running'):
            if stop.wait(.25):
                self.runs.cancel(run['id'])
                raise ValueError('Cancelled')
            run = self.runs.get(run['id'])
        output = ''.join(line['text'] for line in run['logs'])[-2000:]
        emit(run['status'] + ' · ' + label + '\n' + output)
        if run['status'] == 'cancelled':
            raise ValueError('Python run cancelled')
        if run['status'] != 'completed':
            return output or run.get('error') or 'Verification failed'
        if suite:
            # stderr progress can arrive between chunks of the stdout marker.
            stdout = ''.join(line['text'] for line in run['logs'] if line['stream'] == 'stdout')
            if not re.search(r'(?m)^FlagQAI tests passed: [1-9]\d*$', stdout):
                return 'Test runner exited without confirming a passing test.'
        return ''

    def work(self, task, tree, port, stop):
        def emit(message):
            task['stamps'].append(time.time())
            task['events'].append(message)
            self.store(task)
        try:
            original = tree['sources']
            files = {**original, **{c['path']: c['after'] for c in task['changes']}}
            repairs = task.get('repairs', REPAIRS)
            first = len(task['checks'])
            diagnostic = task['checks'][-1]['diagnostic'] if first else ''
            tests = task.get('tests', False)
            entry = SUITE if tests else task['entry']
            protected = test_paths(original) if tests else []
            if protected and not first and not task.get("pending_check") and not stop.is_set():
                emit('Checking original project')
                diagnostic = self.verify(tree, original, entry, stop, emit)
                if diagnostic:
                    emit('Initial checks failed · ' + diagnostic[-1200:])
                else:
                    emit('Initial tests passed')
            for i in range(first, repairs + 1):
                if stop.is_set(): break
                # A streamed fragment is never a checkpoint. Recheck a complete
                # proposal interrupted during verification before asking again.
                if not task.get('pending_check'):
                    emit('Generating proposal' if not i else 'Repair '+str(i)+' of '+str(repairs))
                    text = self.ask(port, dict(project=task['project'], cwd=str(self.projects.root), goal=task['goal'], backend=task['backend'],
                        entry=task['entry'], tests=tests, model=task['model'], files={p:s for p,s in files.items() if p.endswith('.py')},
                        diagnostic=diagnostic), stop)
                    self.previews.pop(task['project'], None)
                    if stop.is_set(): break
                try:
                    if not task.get('pending_check'):
                        candidate = proposal(text, files)
                        if any(candidate[p] != original[p] for p in protected):
                            raise ValueError('Keep existing test files unchanged. Repair the implementation or add separate tests.')
                        paths = [p for p in candidate if candidate[p] != original.get(p)]
                        if not paths:
                            raise ValueError('No changes proposed.')
                        files = candidate
                        task['changes'] = [change(p,original.get(p),files[p]) for p in paths]
                        task['pending_check'] = True
                    emit('Checking Python · ' + ', '.join(c['path'] for c in task['changes']))
                    diagnostic = self.verify(tree, files, entry, stop, emit)
                except ValueError as error:
                    diagnostic = str(error)
                if stop.is_set(): break
                task.pop('pending_check', None)
                task['checks'].append(dict(attempt=i, passed=not diagnostic, diagnostic=diagnostic[-2000:],
                                           files=test_paths(files) if tests else [entry] if entry else []))
                if not diagnostic:
                    task.update(status='review')
                    task['stamps'].append(time.time())
                    task['events'].append('Tests passed' if tests else 'Entry passed' if task['entry'] else 'Syntax passed · no code executed')
                    break
                if not task['events'][-1].endswith('\n'+diagnostic):
                    emit(diagnostic[:2000])
            else:
                task.update(status='failed', error=f'Checks did not pass after {repairs} repairs. No files saved.')
        except Exception as error:
            task.update(status='failed', error=str(error)[:500], resumable=True)
        finally:
            with self.projects.lock:
                if stop.is_set():
                    task.pop('error', None)
                    if task['checks'] and task['checks'][-1]['passed']:
                        task['checks'].pop()
                        task['pending_check'] = True
                    task.update(status='cancelled', resumable=len(task['checks']) <= task.get('repairs', REPAIRS))
                self.previews.pop(task['project'], None)
                self.active.pop(task['project'], None)
                self.store(task)
