"""Read-only local runtime discovery shared by the launcher and Web diagnostics."""
from http.client import HTTPConnection, HTTPException
import json
import os
from pathlib import Path
import re
import shutil
import socket


def sdk_protocol(path):
    try:
        with path.open(encoding='utf-8') as stream:
            match = re.search(r'export const FLAGQAI_SDK_PROTOCOL_VERSION = "([^"]+)";', stream.read(1024))
        return match.group(1) if match else None
    except (OSError, UnicodeError):
        return None


PROTOCOL = sdk_protocol(Path(__file__).resolve().parents[3] / 'sdk/index.mjs')


def agent_status(number):
    # No redirects, proxy variables, model calls or credentials.
    client = HTTPConnection('127.0.0.1', number, timeout=2)
    try:
        client.request('GET', '/v1/health')
        response = client.getresponse()
        if response.status != 200:
            return 'invalid'
        health = json.loads(response.read(8192))
        if not isinstance(health, dict) or health.get('product') != 'FlagQAI':
            return 'invalid'
        if not PROTOCOL or health.get('protocolVersion') != PROTOCOL:
            return 'incompatible'
        count = health.get('backendCount')
        if health.get('status') != 'ready' or type(count) is not int or count < 0:
            return 'invalid'
        return 'ready' if count else 'no-backend'
    except (HTTPException, ValueError, RecursionError):
        return 'invalid'
    except OSError:
        with socket.socket() as probe:
            probe.settimeout(1)
            return 'invalid' if probe.connect_ex(('127.0.0.1', number)) == 0 else 'offline'
    finally:
        client.close()


def native_cli(root):
    local = root / 'apps/cli'
    if (local / 'lib/types/index.js').is_file() and (local / 'bin/flagqai.js').is_file():
        return local, 'source'
    # Resolve npm links without executing a shim or searching the current directory.
    search = os.pathsep.join(p for p in os.get_exec_path() if os.path.isabs(p))
    binary = shutil.which('flagqai', path=search) if search else None
    if not binary:
        return None, 'missing'
    try:
        entry = Path(binary).resolve(strict=True)
        package = entry.parent.parent
        if root.resolve() in entry.parents or entry != package / 'bin/flagqai.js' or not os.path.isabs(binary):
            return None, 'invalid-install'
        manifest = json.loads((package / 'package.json').read_text(encoding='utf-8'))
        if (not isinstance(manifest, dict) or manifest.get('name') != '@flagqai/cli'
                or not (package / 'lib/types/index.js').is_file()):
            return None, 'invalid-install'
        if not PROTOCOL or sdk_protocol(package / 'lib/flagqai-platform/sdk/index.mjs') != PROTOCOL:
            return None, 'incompatible'
        return package, 'installed'
    except (OSError, RuntimeError, ValueError):
        return None, 'invalid-install'


def diagnostics(settings):
    mode = os.environ.get('FQ_RUNTIME_MODE')
    try:
        free = shutil.disk_usage(settings.database_path.parent).free // (1024 ** 2)
    except OSError:
        free = None
    return {
        'agent': agent_status(settings.harness_port),
        'mode': mode if mode in ('disabled', 'source', 'installed', 'existing', 'missing',
                                 'incompatible', 'invalid-install', 'node') else 'standalone',
        'freeMiB': free,
        'compute': settings.compute_transport,
        'sshConfigured': bool(settings.ssh_target),
        'localSdkAtStartup': {'yes': True, 'no': False}.get(os.environ.get('FQ_RUNTIME_LOCAL_SDK')),
    }
