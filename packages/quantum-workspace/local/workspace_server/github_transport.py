"""Account-pinned, single-branch push to github.com. Never load project transport settings."""
import base64
import hashlib
import os
from pathlib import Path
import re
import shlex
import subprocess
import tempfile

from .source_control import Repository


def environment():
    env = {k: v for k, v in os.environ.items()
           if k in ('HOME', 'USERPROFILE', 'SYSTEMROOT', 'PATH', 'SSH_AUTH_SOCK')}
    env.update(GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull,
               GIT_TERMINAL_PROMPT='0', GIT_ALLOW_PROTOCOL='https:ssh', LC_ALL='C')
    return env


def run(args, cwd, env):
    return subprocess.run(args, env=env, cwd=cwd, stdin=subprocess.DEVNULL, timeout=45,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE)


def public_keys():
    result = run(['ssh-add', '-L'], Path.home(), environment())
    keys = {}
    for line in result.stdout.splitlines():
        parts = line.split()
        if len(parts) < 2 or not re.fullmatch(rb'(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521))', parts[0]):
            continue
        raw = base64.b64decode(parts[1], validate=True)
        digest = base64.b64encode(hashlib.sha256(raw).digest()).decode().rstrip('=')
        keys['SHA256:' + digest] = b' '.join(parts[:2]) + b'\n'
    return keys


def ssh_command(folder, fingerprint, login):
    key = public_keys().get(fingerprint)
    if not key:
        raise ValueError()
    identity = Path(folder) / 'identity.pub'
    identity.write_bytes(key)
    command = ['ssh', '-F', os.devnull, '-oBatchMode=yes', '-oIdentitiesOnly=yes',
               '-oStrictHostKeyChecking=yes', '-oUpdateHostKeys=no', '-oConnectTimeout=10',
               '-oPreferredAuthentications=publickey', '-i', str(identity)]
    result = run([*command, '-T', 'git@github.com'], folder, environment())
    # GitHub deliberately returns 1 for a successful no-shell greeting.
    greeting = ("Hi " + login + "! You've successfully authenticated,").lower().encode()
    if result.returncode != 1 or not any(line.lower().startswith(greeting)
                                        for line in (result.stdout + result.stderr).splitlines()):
        raise ValueError()
    return command


def check_ssh(fingerprint, login):
    with tempfile.TemporaryDirectory() as folder:
        ssh_command(folder, fingerprint, login)


def publish(projects, context, login, token, fingerprint):
    local = Repository(projects.root, projects.get(context['project']))
    objects = (local.root / local.git('rev-parse', '--git-path', 'objects').decode().strip()).resolve()
    objects.relative_to(projects.root)
    if os.pathsep in str(objects):
        raise ValueError()
    with tempfile.TemporaryDirectory() as folder:
        env = environment()
        # The temporary repository has no remote helpers, hooks, push URL rewrites or user config.
        run(['git', 'init', '--bare', '--template=', '.'], folder, env).check_returncode()
        env['GIT_ALTERNATE_OBJECT_DIRECTORIES'] = str(objects)
        if fingerprint:
            env['GIT_SSH_COMMAND'] = shlex.join(ssh_command(folder, fingerprint, login))
            url = 'git@github.com:'
        else:
            basic = base64.b64encode((login + ':' + token).encode()).decode()
            env.update(GIT_CONFIG_COUNT='1', GIT_CONFIG_KEY_0='http.https://github.com/.extraHeader',
                       GIT_CONFIG_VALUE_0='Authorization: Basic ' + basic)
            url = 'https://github.com/'
        target = url + context['repo'] + '.git'
        ref = context['sha'] + ':refs/heads/' + context['branch']
        run(['git', '-c', 'http.followRedirects=false', 'push', '--no-follow-tags',
             '--recurse-submodules=no', '--', target, ref], folder, env).check_returncode()
