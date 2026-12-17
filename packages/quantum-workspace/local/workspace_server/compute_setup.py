"""Explicit SSH discovery and opt-in, user-scoped SDK installation."""
import io
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import zipfile


def hosts():
    # Never evaluate Match exec, Include or ProxyCommand to populate suggestions.
    entries = {}
    current = []
    try:
        with (Path.home()/'.ssh/config').open(errors='replace') as stream:
            for line in stream.read(262144).splitlines():
                try:
                    words = shlex.split(line.replace('=', ' ', 1), comments=True)
                except ValueError:
                    continue
                if not words:
                    continue
                key = words[0].lower()
                if key in ('host', 'match'):
                    current = []
                    if key == 'host':
                        for alias in words[1:]:
                            if re.fullmatch(r'[\w.][\w.-]{0,252}', alias, re.ASCII):
                                entries.setdefault(alias, None)
                                current.append(alias)
                elif key == 'port' and len(words)==2 and re.fullmatch('[0-9]{1,5}', words[1]):
                    for alias in current:
                        if not entries[alias] and 0 < int(words[1]) <= 65535:
                            entries[alias] = int(words[1])
    except OSError:
        return []
    return [{'alias':k, 'port':v or 22} for k,v in list(entries.items())[:200]]


def bundle():
    # Source location is set by the host only, never by an HTTP client.
    root = os.environ.get('FQ_COMPUTE_SDK_ROOT')
    if not root or not (Path(root)/'flagquantum/__init__.py').is_file():
        raise ValueError('No SDK bundle configured. Set FQ_COMPUTE_SDK_ROOT on the Web service.')
    package = Path(root)/'flagquantum'
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, 'w', zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(package.rglob('*')):
            if path.suffix in ('.py', '.json') and path.is_file() and not path.is_symlink():
                archive.write(path, path.relative_to(package.parent))
    return stream.getvalue()


def setup(config, repair=False):
    if config['transport'] != 'ssh':
        raise ValueError('Select an SSH node.')
    script = Path(__file__).with_name('compute_setup_worker.py').read_text()
    args = ['python3', '-B', '-c', script, 'repair' if repair else 'discover', config['remote_python']]
    cmd = ['ssh', '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
           '-o', 'ConnectTimeout=10', '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no',
           '-p', str(config['ssh_port'])]
    if config.get('ssh_identity'):
        cmd.extend(['-i', os.path.expanduser(config['ssh_identity'])])
    cmd.extend(['--', config['ssh_target'], ' '.join(map(shlex.quote, args))])
    try:
        result = subprocess.run(cmd, input=bundle() if repair else b'', capture_output=True,
                                timeout=75 if repair else 35)
    except subprocess.TimeoutExpired:
        raise ValueError('SSH setup timed out. Check the host or enter a Python path manually.')
    if result.returncode:
        raise ValueError(result.stderr[-800:].decode(errors='replace').strip() or 'SSH setup failed.')
    try:
        records = json.loads(result.stdout.splitlines()[-1])
        if not isinstance(records, list) or len(records)>24:
            raise TypeError
        for item in records:
            if (not isinstance(item, dict) or not isinstance(item.get('path'), str)
                    or not re.fullmatch(r'/[A-Za-z0-9_./+ :~-]{1,511}', item['path'])
                    or not isinstance(item.get('version'), str)
                    or item.get('state') not in ('candidate','base','missing')):
                raise TypeError
    except (IndexError, TypeError, ValueError):
        raise ValueError('Invalid remote Python environment report.')
    return {'interpreters': records, 'repair_available': bool(os.environ.get('FQ_COMPUTE_SDK_ROOT'))}
