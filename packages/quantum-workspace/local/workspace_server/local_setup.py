"""Opt-in local CPU environment. Only the host selects SDK source and tools."""
from pathlib import Path
import io
import os
import shutil
import subprocess
import tempfile
import threading
import zipfile

from .compute_setup import bundle

_install_lock = threading.Lock()
MIN_FREE = 3 * 1024 ** 3


def availability(directory):
    if not shutil.which('uv'):
        return 'uv'
    root = os.environ.get('FQ_COMPUTE_SDK_ROOT')
    if not root or not (Path(root) / 'flagquantum/__init__.py').is_file():
        return 'bundle'
    if shutil.disk_usage(directory).free < MIN_FREE:
        return 'disk'
    return 'available'


def provision(environments, python_runs, revision):
    if not _install_lock.acquire(blocking=False):
        raise ValueError('busy')
    try:
        base = environments.base.database_path.parent
        registry = environments.registry()
        if type(revision) is not int or registry['revision'] != revision:
            raise ValueError('changed')
        condition = availability(base)
        if condition != 'available':
            raise ValueError(condition)
        # A fresh directory keeps the previous environment usable on failure.
        folder = Path(tempfile.mkdtemp(prefix='local-cpu-', dir=base))
        keep = False
        try:
            uv = shutil.which('uv')
            python = folder / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
            config = dict(registry['config'], transport='local', local_python=str(python))
            environments.validate(config)
            for command in (
                [uv, '--no-config', 'venv', '--python', '3.12', str(folder)],
                [uv, '--no-config', 'pip', 'install', '--python', str(python),
                 '--index-url', 'https://download.pytorch.org/whl/cpu', 'torch==2.13.0'],
            ):
                subprocess.run(command, cwd=folder, timeout=600, check=True,
                               stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            site = folder / ('Lib' if os.name == 'nt' else 'lib/python3.12') / 'site-packages'
            with zipfile.ZipFile(io.BytesIO(bundle())) as archive:
                archive.extractall(site)
            receipt = environments.check(config, python_runs)
            environments.activate(dict(config=config, expected_revision=revision,
                                       node_revision=registry['node_revision'], node_id='local',
                                       check_id=receipt['check_id']))
            keep = True
            return {'ok': True}
        finally:
            if not keep:
                shutil.rmtree(folder, ignore_errors=True)
    finally:
        _install_lock.release()
