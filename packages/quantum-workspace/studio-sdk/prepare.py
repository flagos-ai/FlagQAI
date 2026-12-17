"""Build an isolated Studio SDK from a pristine FlagQuantum source tree."""
import argparse
from hashlib import sha256
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

PIN = '0c88d5af9cd1f9dd0d39dca8d54309199c81c086'
PACKAGE_DIGEST = '068d41c99cc848741d946dd32fb825882c9084c50c5818c8e25f06e15ae46097'


def package_digest(root):
    digest = sha256()
    for path in sorted(root.rglob('*'), key=lambda p: p.relative_to(root).as_posix()):
        if path.is_symlink():
            raise ValueError('Unexpected symlink in the SDK source')
        if path.is_file():
            digest.update(path.relative_to(root).as_posix().encode() + b'\0')
            digest.update(sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def prepare(source, output):
    package = source.resolve() / 'flagquantum'
    if output.exists() or output.is_symlink() or package in output.resolve().parents:
        raise ValueError('Choose a new destination outside the flagquantum package')
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as folder:
        staging = Path(folder).resolve() / 'studio'
        target = staging / 'flagquantum'
        shutil.copytree(package, target, symlinks=True,
                        ignore=shutil.ignore_patterns('__pycache__', '*.pyc', '*.pyo'))
        if package_digest(target) != PACKAGE_DIGEST:
            raise ValueError(f'Expected unmodified FlagQuantum {PIN} with LF line endings')
        patch = Path(__file__).resolve().with_name('studio.patch')
        env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
        env['GIT_CEILING_DIRECTORIES'] = str(staging.parent)
        subprocess.run(['git', 'apply', '--no-index', '--whitespace=error', str(patch)],
                       cwd=staging, env=env, check=True)
        staging.rename(output)
    print(f'Studio SDK built from FlagQuantum {PIN} at {output}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    prepare(args.source, args.output)
