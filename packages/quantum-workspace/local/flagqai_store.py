"""Local workspace store. The HTTP layer only receives redacted snapshots."""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import sys

SERVICE = "org.flagqai.workspace.v1"
EMPTY = {"accounts": [], "templates": []}


class Conflict(Exception):
    pass


def native_backend():
    # Do not auto-select third-party or plaintext fallback backends.
    if sys.platform == "darwin":
        from keyring.backends.macOS import Keyring
    elif sys.platform == "win32":
        from keyring.backends.Windows import WinVaultKeyring as Keyring
    elif sys.platform.startswith("linux"):
        from keyring.backends.SecretService import Keyring
    else:
        raise RuntimeError()
    return Keyring()


def check(value):
    if not value:
        raise ValueError()


def restore(incoming, previous):
    """Only carry a value forward on its original account and field."""
    check(isinstance(incoming, dict) and set(incoming) == set(EMPTY))
    ids = set()
    for group in EMPTY:
        rows = incoming[group]
        check(isinstance(rows, list) and len(rows) <= 256)
        names = set()
        for row in rows:
            check(isinstance(row, dict) and set(row) == {
                'id', 'platform', 'category', 'name', 'auth', 'endpoint', 'fields',
                'notes', 'expires', 'primary'})
            check(all(isinstance(v, str) and len(v) <= 512 and v.isprintable()
                      for k, v in row.items() if k not in ('fields', 'primary')))
            check(type(row['primary']) is bool and row['platform'].strip())
            check(re.fullmatch('[a-f0-9-]{36}', row['id']) and row['id'] not in ids)
            ids.add(row['id'])
            template = group == 'templates'
            name = row['platform' if template else 'name'].strip().casefold()
            check(name and name not in names)
            names.add(name)
            if template:
                check(not any(row[k] for k in ('notes', 'endpoint', 'name', 'expires')))
            old = next((a for a in previous[group] if a['id'] == row['id']), None)
            values = {f['key']: f['value'] for f in old['fields']} if old else {}
            check(isinstance(row['fields'], list) and 1 <= len(row['fields']) <= 32)
            keys = set()
            for f in row['fields']:
                check(isinstance(f, dict) and set(f) in (
                    {'key', 'secret', 'env', 'value', 'required'},
                    {'key', 'secret', 'env', 'value', 'required', 'saved'}))
                key = f['key']
                check(isinstance(key, str) and 0 < len(key) <= 80 and key.isprintable()
                      and key.strip() == key and key.casefold() not in keys)
                keys.add(key.casefold())
                check(type(f['secret']) is bool and type(f['required']) is bool)
                check(isinstance(f['env'], str) and (not f['env'] or
                      re.fullmatch('[A-Z_][A-Z0-9_]{0,99}', f['env'])))
                check(isinstance(f['value'], str) and len(f['value']) <= 8192)
                saved = f.pop('saved', False)
                if saved:
                    check(saved is True and not template and not f['value'] and values.get(key))
                    f['value'] = values[key]
                if template:
                    check(not f['value'])
                elif f['required']:
                    check(f['value'].strip() or f['env'])
    return incoming


def redact(vault):
    return {group: [{**row, 'fields': [
        {**f, 'saved': bool(f['value']), 'value': ''} for f in row['fields']]}
        for row in rows] for group, rows in vault.items()}


class CredentialStore:
    def __init__(self, database_path, backend=native_backend):
        self.path = Path(str(database_path) + '.credentials')
        self.backend = backend

    def _open(self, db, native):
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        db.execute('CREATE TABLE IF NOT EXISTS vault(id INTEGER PRIMARY KEY, kid TEXT, blob BLOB)')
        row = db.execute('SELECT kid, blob FROM vault WHERE id=1').fetchone()
        if not row:
            # Check that the service is reachable without creating a key on first view.
            native.get_password(SERVICE, 'availability-probe')
            return None, None, EMPTY, ''
        kid, blob = row
        check(re.fullmatch('[a-f0-9]{32}', kid))
        cipher = AESGCM(bytes.fromhex(native.get_password(SERVICE, kid)))
        plain = cipher.decrypt(blob[:12], blob[12:], kid.encode())
        return kid, cipher, json.loads(plain), hashlib.sha256(blob).hexdigest()

    def request(self, body):
        check(isinstance(body, dict) and (not body or set(body) == {'revision', 'vault'}))
        native = self.backend()
        with closing(sqlite3.connect(self.path, timeout=3)) as db, db:
            db.execute('BEGIN IMMEDIATE')
            kid, cipher, vault, version = self._open(db, native)
            if body:
                if version != body['revision']:
                    raise Conflict()
                vault = restore(body['vault'], vault)
                if not kid:
                    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
                    kid = secrets.token_hex(16)
                    key = AESGCM.generate_key(bit_length=256)
                    native.set_password(SERVICE, kid, key.hex())
                    if native.get_password(SERVICE, kid) != key.hex():
                        raise RuntimeError()
                    cipher = AESGCM(key)
                iv = secrets.token_bytes(12)
                blob = iv + cipher.encrypt(iv, json.dumps(vault).encode(), kid.encode())
                db.execute('INSERT OR REPLACE INTO vault VALUES (1,?,?)', (kid, blob))
                version = hashlib.sha256(blob).hexdigest()
            return {'revision': version, 'vault': redact(vault)}

    def quafu_accounts(self, identity=None):
        """Only the local provider adapter can resolve a saved key by record ID."""
        from datetime import date
        rows = []
        with closing(sqlite3.connect(self.path)) as db, db:
            _, _, vault, _ = self._open(db, self.backend())
            for row in vault['accounts']:
                if (row['category'] != 'quantum' or row['platform'] != 'QUAFU'
                        or row['endpoint'].rstrip('/') not in ('', 'https://quafu.com.cn')
                        or (row['expires'] and date.fromisoformat(row['expires']) <= date.today())):
                    continue
                key = {'API Key': 'api_key', 'Bearer': 'token'}.get(row['auth'])
                for field in row['fields']:
                    if field['key'] != key or not field['secret'] or field['env']:
                        continue
                    token = field['value'].strip()
                    if not re.fullmatch(r'qf_[a-zA-Z0-9]+', token):
                        continue
                    if identity == row['id']:
                        return token
                    rows.append(dict(id=row['id'], name=row['name'], primary=row['primary']))
        return rows if identity is None else None

    def github_token(self, identity, login):
        """Only a literal token saved for this exact GitHub identity."""
        from datetime import date
        with closing(sqlite3.connect(self.path)) as db, db:
            _, _, vault, _ = self._open(db, self.backend())
            for row in vault['accounts']:
                if (row['id'] == identity and row['name'] == login and row['platform'] == 'GitHub'
                        and row['category'] == 'git' and row['auth'] == 'GitHub PAT'
                        and (not row['expires'] or date.fromisoformat(row['expires']) > date.today())):
                    return next((f['value'] for f in row['fields']
                                 if f['key'] == 'token' and f['secret']), None)
        return None

    def _field(self, account, key):
        with closing(sqlite3.connect(self.path)) as db, db:
            _, _, vault, _ = self._open(db, self.backend())
            for row in vault['accounts']:
                if row['name'] == account:
                    for f in row['fields']:
                        if f['key'] == key:
                            return f['value'] or (os.environ.get(f['env']) if f['env'] else None)
        raise KeyError('Unknown credential field')


def local_store():
    from workspace_server.config import WorkspaceSettings
    return CredentialStore(WorkspaceSettings.from_root(Path(__file__).resolve().parents[3]).database_path)


def get(account, key):
    """One interactive grant for one field in a trusted local Python terminal."""
    if not sys.stdin.isatty() or not sys.stderr.isatty():
        raise PermissionError('Interactive terminal required')
    print(f'Allow this Python process to read {account!r} / {key!r} once? [y/N]',
          file=sys.stderr, flush=True)
    if sys.stdin.readline().strip().lower() != 'y':
        raise PermissionError('Access declined')
    value = local_store()._field(account, key)
    if value is None:
        raise KeyError('Field unavailable in this process')
    return value


def list_accounts(store):
    """Print metadata only, without secret display or command forwarding."""
    for item in store.request({})['vault']['accounts']:
        print(item['platform'], item['name'], sep='\t')


if __name__ == '__main__':
    list_accounts(local_store())
