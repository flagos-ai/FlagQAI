"""Read one explicitly exported FlagQAI account. Install cryptography first.

    from flagqai_credentials import load_account
    account = load_account("account.fqc")
    token = account["values"]["token"]

Pass individual values only to a trusted SDK. Do not print the returned object.
"""
import getpass
import hashlib
import json
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def load_account(path, *, password=None):
    """Decrypt locally without changing process environment or making requests."""
    with Path(path).open("rb") as stream:
        data = stream.read(2**22 + 1)
    if not 48 <= len(data) <= 2**22 or data[:4] != b"FQC1":
        raise ValueError("Invalid FlagQAI account file")
    if password is None:
        password = getpass.getpass("Account export password: ")
    key = hashlib.pbkdf2_hmac("sha256", password.encode(), data[4:20], 600000, 32)
    account = json.loads(AESGCM(key).decrypt(data[20:32], data[32:], None))
    fields = account.pop("fields")
    account["values"] = {row["key"]: row["value"] for row in fields}
    account["environment"] = {row["env"]: row["value"] for row in fields if row["env"]}
    return account
