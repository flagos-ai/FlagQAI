"""Own a single local model relay and its private SSH reverse forward."""
import json
import os
from pathlib import Path
import secrets
import select
import shutil
import subprocess
import tempfile

RELAY = Path(__file__).resolve().parents[3] / 'agent-runtimes' / 'model-relay.mjs'
MARKER = b'FQ-RELAY-READY\n'


class ModelBridge:
    def __init__(self, agent, choice):
        if (agent not in ('codex', 'dsh') or not isinstance(choice, dict)
                or set(choice) != {'route', 'model'} or not all(
                    isinstance(v, str) and 0 < len(v) <= 256 and v.isprintable() for v in choice.values())):
            raise ValueError('Choose a saved local model.')
        node = os.environ.get('FQ_STUDY_NODE') or shutil.which('node')
        if not node:
            raise ValueError('Node.js is required on the local workstation.')
        self.directory = tempfile.TemporaryDirectory(prefix='fq-', dir='/tmp')
        self.socket = os.path.join(self.directory.name, 'model')
        self.port = 49152 + secrets.randbelow(16384)
        self.proc = None
        try:
            self.proc = subprocess.Popen([node, str(RELAY), self.socket,
                json.dumps(dict(agent=agent, **choice))], stdin=subprocess.PIPE,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            if not select.select([self.proc.stdout], [], [], 5)[0]:
                raise ValueError('Local model relay timed out.')
            line = self.proc.stdout.readline(512)
            if not line:
                raise ValueError('Local model unavailable. Check the saved API key, HTTPS endpoint and model.')
            config = json.loads(line)
            self.secret = config['token'].encode() + b'\n'
            self.config = dict(port=self.port, api=config['api'], model=choice['model'])
        except Exception:
            self.close()
            raise

    def close(self):
        if self.proc:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait()
            self.proc.stdin.close()
            self.proc.stdout.close()
            self.proc = None
        self.directory.cleanup()


def provider_latency(data):
    """Run one bounded, fixed probe. Resolve endpoint and credentials locally."""
    if (not isinstance(data, dict) or set(data) != {'agent', 'route', 'model'}
            or data['agent'] not in ('dsh', 'codex')
            or not all(isinstance(s, str) and 0 < len(s) <= 256 and s.isprintable()
                       for s in data.values())):
        raise ValueError('Choose a saved provider and model.')
    node = os.environ.get('FQ_STUDY_NODE') or shutil.which('node')
    if not node:
        return {'error': 'Node.js unavailable'}
    try:
        result = subprocess.run([node, str(RELAY.with_name('provider-latency.mjs')),
                                 json.dumps(data)], stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                timeout=65, check=True)
        return json.loads(result.stdout)
    except subprocess.TimeoutExpired:
        return {'error': 'Timeout'}
    except (OSError, subprocess.CalledProcessError, ValueError):
        return {'error': 'Probe unavailable'}
