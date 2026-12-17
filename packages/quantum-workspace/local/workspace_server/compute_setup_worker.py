"""Executed via python3 on the selected SSH host. No package manager or network downloads."""
import io
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile

PROBE = """
import importlib.util, json, sys
state = 'missing'
if importlib.util.find_spec('torch') and importlib.util.find_spec('numpy'):
    state = 'base'
    try:
        import flagquantum as fq
        if all(hasattr(fq, attr) for attr in ('run','save','load','Circuit','ExecutionOptions')):
            state = 'candidate'
    except Exception:
        pass
print(json.dumps(dict(state=state, version=sys.version.split()[0])))
"""


def probe(path, timeout):
    try:
        result = subprocess.run([str(path), '-B', '-c', PROBE], stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout, cwd='/')
        if result.returncode == 0:
            return dict(json.loads(result.stdout.splitlines()[-1]), path=str(path))
    except (OSError, ValueError, IndexError, subprocess.TimeoutExpired):
        pass


home = Path.home()
root = home/'.local/share/flagqai/compute'
mode, preferred = sys.argv[1:]
if mode == 'repair':
    base = shutil.which(preferred)
    if not base or (probe(base, 12) or {}).get('state') not in ('candidate','base'):
        sys.exit('Select a Python with PyTorch and NumPy before installing the SDK.')
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    directory = Path(tempfile.mkdtemp(prefix='sdk-', dir=root))
    try:
        with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as archive:
            archive.extractall(directory)
        python = directory/'bin/python'
        python.parent.mkdir()
        python.write_text('#!/bin/sh\nexport PYTHONPATH=' + shlex.quote(str(directory)) +
                          '${PYTHONPATH:+:$PYTHONPATH}\nexec ' + shlex.quote(str(Path(base).absolute())) + ' -B "$@"\n')
        python.chmod(0o700)
        item = probe(python, 15)
        if not item or item['state'] != 'candidate':
            sys.exit('The selected Python cannot load this SDK. Try another environment.')
        print(json.dumps([item]))
    except BaseException:
        shutil.rmtree(directory, ignore_errors=True)
        raise
else:
    paths = [Path(shutil.which(preferred) or sys.executable)]
    paths.extend(sorted(root.glob('sdk-*/bin/python')))
    paths.extend([Path(sys.executable), home/'.venv/bin/python', Path('/usr/bin/python3')])
    for parent in [home/'miniconda3',home/'anaconda3',home/'miniforge3',Path('/opt/conda'),home/'.conda']:
        paths.extend(sorted(parent.glob('envs/*/bin/python')))
        paths.append(parent/'bin/python')
    for folder in [home/'.virtualenvs',home/'venvs',home/'.venvs']:
        paths.extend(sorted(folder.glob('*/bin/python')))
    results = []
    deadline = time.monotonic()+22
    for path in dict.fromkeys(paths):
        remaining = deadline-time.monotonic()
        if remaining < 1 or len(results)>=24:
            break
        if path.is_absolute() and path.is_file() and os.access(path, os.X_OK):
            item = probe(path, min(remaining, 6))
            if item:
                results.append(item)
    results.sort(key=lambda item: ['candidate','base','missing'].index(item['state']))
    print(json.dumps(results))
