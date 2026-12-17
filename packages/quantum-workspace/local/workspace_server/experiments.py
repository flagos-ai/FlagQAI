"""Same-origin FQX imports and durable recorded results, independent of compute."""
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import uuid

from quantum_workspace_protocol import source_hash
from .job_store import SQLiteJobStore
from .research_results import attach_result


def captured_registers(capture, digest, qubits):
    """Only accept disjoint physical wires bound to this exact task archive."""
    ports = capture.get('layouts', {}).get(digest)
    if not isinstance(ports, dict) or len(ports) > 16:
        return []
    used = set()
    for name, wires in ports.items():
        if (not isinstance(name, str) or not 0 < len(name) <= 48
                or not isinstance(wires, list) or not wires
                or any(type(w) is not int or not 0 <= w < qubits for w in wires)
                or len(set(wires)) != len(wires) or used.intersection(wires)):
            return []
        used.update(wires)
    return [{'name': name, 'wires': wires} for name, wires in ports.items()]

MAX_UPLOAD_BYTES = 16 * 1024 * 1024


def _first_counts(info):
    # Prefer recorded counts for the compatibility field when both kinds exist.
    measurements = sorted(info['measurements'], key=lambda row: row['kind'] != 'counts')
    rows = next((row['batches'][0] for row in measurements if row.get('batches')), [])
    return {(row['state'] + ' (integer)' if row['key_type'] == 'integer' else row['state']): row['count']
            for row in rows}


class ExperimentImports:
    def __init__(self, settings, runtime_settings=None):
        self.settings = settings
        self.runtime_settings = runtime_settings or (lambda: settings)
        self.root = settings.database_path.parent / 'experiments'
        self.root.mkdir(parents=True, exist_ok=True)
        self.store = SQLiteJobStore(settings.database_path.with_suffix('.experiments.sqlite3'))
        self.store.initialize()

    def records(self):
        return [self._research(record) for record in self.store.list()]

    def get(self, identity):
        if not isinstance(identity, str) or not re.fullmatch(r'fqx-[a-f0-9]{32}', identity):
            return None
        record = self.store.get(identity)
        if record:
            info = record['program'].get('experiment', {})
            # Upgrade only the selected legacy record, from its saved archive.
            # A bounded amplitude prefix must never masquerade as a full state.
            needs_state = info.get('state') is not None and 'state_distribution' not in info
            needs_samples = ('sample_histogram_version' not in info
                             and any(row['kind'] == 'sample' for row in info.get('measurements', [])))
            if needs_state or needs_samples:
                try:
                    path = self.root / (identity + '.fqx')
                    if sha256(path.read_bytes()).hexdigest() != info.get('sha256'):
                        raise ValueError('Saved archive no longer matches the imported result.')
                    projected = self._project(path)
                    job = record.get('job')
                    if needs_state:
                        distribution = projected['experiment'].get('state_distribution')
                        info['state_distribution'] = distribution
                        if job:
                            job['experiment']['state_distribution'] = distribution
                    if needs_samples:
                        info.update(measurements=projected['experiment']['measurements'],
                                    sample_histogram_version=1)
                        wires = projected['compiled']['measurement_qubits']
                        record['program']['compiled']['measurement_qubits'] = wires
                        if job:
                            job['experiment'].update(measurements=info['measurements'], sample_histogram_version=1)
                            counts = _first_counts(info)
                            shots = sum(counts.values())
                            job['result'].update(counts=counts, shots=shots, measurement_qubits=wires)
                            job['request']['shots'] = shots
                    self.store.put(record)
                except (OSError, ValueError, subprocess.SubprocessError):
                    pass  # Keep the original recorded values and failure trace.
        return self._research(record) if record else None

    def _research(self, record):
        previous = json.dumps(record, sort_keys=True)
        attach_result(record)
        if json.dumps(record, sort_keys=True) != previous:
            self.store.put(record)
        return record

    def file(self, identity):
        if not self.get(identity):
            raise FileNotFoundError('Experiment not found.')
        return self.root / (identity + '.fqx')

    def _project(self, path, local_archive_python=None):
        worker = Path(__file__).with_name('experiment_worker.py')
        current = self.runtime_settings()
        # Imported run provenance can contain arbitrary strings. Only configured
        # interpreters and the current server's captured execution settings qualify.
        python = current.experiment_python or local_archive_python or current.local_python or sys.executable
        try:
            with tempfile.TemporaryFile() as output, tempfile.TemporaryFile() as errors:
                process = subprocess.run([python, str(worker), str(path)], stdout=output, stderr=errors,
                                         timeout=45, env={**os.environ, 'OMP_NUM_THREADS': '1'})
                output.seek(0)
                raw = output.read(2 * 1024 * 1024 + 4096)
                if len(raw) > 2 * 1024 * 1024:
                    raise ValueError('Experiment preview exceeds 2 MiB.')
                try:
                    payload = json.loads(raw)
                except ValueError:
                    raise ValueError('Cannot read this experiment. Configure FQ_EXPERIMENT_PYTHON with FlagQuantum fq.load support.')
        except subprocess.TimeoutExpired:
            raise ValueError('Experiment import timed out; no computation was submitted.')
        if process.returncode or not payload.get('ok'):
            raise ValueError(payload.get('error', 'The SDK could not load this experiment.'))
        return payload['data']

    def import_file(self, data, filename, python_run=None, task_path=None, *, local_archive_python=None):
        if not data or len(data) > MAX_UPLOAD_BYTES:
            raise ValueError('Upload an .fqx experiment no larger than 16 MiB.')
        filename = Path(filename).name[:160]
        if not filename.lower().endswith('.fqx'):
            raise ValueError('Select a .fqx experiment file.')
        identity = 'fqx-' + uuid.uuid4().hex
        with tempfile.TemporaryDirectory(prefix='.fqx-import-', dir=self.root) as folder:
            path = Path(folder) / 'input.fqx'
            path.write_bytes(data)
            projected = self._project(path, local_archive_python) if local_archive_python else self._project(path)
            imported = int(time.time() * 1000)
            source = projected['source']
            info = {**projected['experiment'], 'id': identity, 'filename': filename,
                    'sha256': sha256(data).hexdigest(), 'imported_at': imported}
            compiled = {**projected['compiled'], 'source_hash': source_hash(source)}
            program = {'id': identity, 'name': filename[:-4], 'source': source,
                       'compiled': compiled, 'created': imported, 'experiment': info}
            if python_run is not None:
                if not compiled.get('registers') and not compiled.get('synthesis_sources'):
                    compiled['registers'] = captured_registers(
                        python_run.get('automatic_capture', {}), info['sha256'], compiled['qubits'])
                origin = {'language': 'python', 'source': python_run['source'],
                          'run_id': python_run['id'], 'source_hash': source_hash(python_run['source']),
                          'execution_status': python_run['execution_status']}
                if python_run.get('project'): origin['project'] = python_run['project']
                program['origin'] = origin
                runtime = python_run.get('runtime', {})
                manifest = runtime.get('environment_manifest')
                info['python_run'] = {'id': python_run['id'], 'source_hash': origin['source_hash'],
                                      'execution_status': origin['execution_status'],
                                      'transport': python_run['environment']['transport'], 'task_path': task_path,
                                      'capture_method': ('automatic' if task_path in python_run.get('automatic_capture', {}).get('files', []) else 'explicit'),
                                      'elapsed_seconds': python_run.get('elapsed_seconds'),
                                      'sdk_version': runtime.get('sdk_version'),
                                      'sdk_code_sha256': manifest.get('sdk_code_sha256') if isinstance(manifest, dict) else None}
            if python_run is not None and python_run.get('project'): info['python_run']['project'] = python_run['project']
            record = {'id': identity, 'status': 'imported', 'program': program}
            if info['has_result']:
                values = _first_counts(info)
                shots = sum(values.values())
                plan = info.get('execution_plan') or {}
                options = plan.get('resolved_options') or {}
                record['job'] = {'id': identity, 'name': program['name'], 'status': 'completed',
                                 'experiment': info, 'request': {'source': source, 'shots': shots, 'seed': options.get('seed')},
                                 'result': {**compiled, 'counts': values, 'shots': shots, 'seed': options.get('seed'),
                                            'elapsed_seconds': None}}
            if record.get('job') and program.get('origin'):
                record['job']['origin'] = program['origin']
            attach_result(record)
            destination = self.root / (identity + '.fqx')
            path.replace(destination)
            try:
                self.store.put(record)
            except Exception:
                destination.unlink(missing_ok=True)
                raise
            return record
