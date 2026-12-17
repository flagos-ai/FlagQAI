import test from "node:test";
import assert from "node:assert/strict";
import {
  blank,
  field,
  presets,
  saveAccount,
  validate,
  derive,
  seal,
  unlock,
  pack,
} from "../src/state/credentials.ts";
const account = () => ({
  ...blank(),
  name: "Demo",
  platform: "Quantum Lab",
  notes: "private notes",
  endpoint: "https://example.invalid/api",
  fields: [{ ...field("token"), value: "fake-test-value", env: "LAB_TOKEN" }],
});
const empty = { accounts: [], templates: [] };
test("credential templates retain field definitions only", () => {
  const v = saveAccount(empty, account(), true);
  const [saved] = v.templates;
  assert.equal(saved.fields[0].env, "LAB_TOKEN");
  assert.equal(saved.fields[0].value, "");
  assert.equal(saved.name + saved.notes + saved.endpoint, "");
  assert.ok(presets().every((p) => p.fields.every((f) => !f.value)));
  assert.equal(v.accounts[0].fields[0].value, "fake-test-value");
});
test("default is per platform and duplicate names are rejected", () => {
  const v = saveAccount(empty, account(), false);
  assert.equal(validate(account(), v.accounts), "duplicate");
  const b = { ...account(), name: "Second", primary: true };
  const w = saveAccount(v, b, false);
  assert.deepEqual(
    w.accounts.map((a) => a.primary),
    [false, true],
  );
  assert.equal(validate(b, w.accounts), null);
  assert.equal(
    saveAccount(w, { ...b, name: "Edited" }, false).accounts.length,
    2,
  );
});
test("credential validator checks endpoints, fields and variable names", () => {
  const a = account(),
    f = a.fields[0];
  assert.equal(validate(a, []), null);
  for (const endpoint of [
    "http://example.invalid",
    "https://user:pass@example.invalid",
    "https://example.invalid/?key=abc",
    "file:///tmp/file",
  ])
    assert.equal(validate({ ...a, endpoint }, []), "endpoint");
  for (const fields of [
    [],
    [field("key")],
    [f, f],
    [f, { ...f, key: "different" }],
    [{ ...f, env: "BAD ENV" }],
  ])
    assert.ok(validate({ ...a, fields }, []));
});
test("vault rejects tampering and incorrect passwords and uses fresh IVs", async () => {
  const password = "synthetic password",
    v = saveAccount(empty, account(), true);
  const session = await derive(password);
  assert.equal(session.key.extractable, false);
  const box = await seal(v, session);
  assert.notDeepEqual((await seal(v, session)).iv, box.iv);
  assert.ok(!Buffer.from(box.data).includes("fake-test-value"));
  assert.deepEqual((await unlock(box, password)).vault, v);
  await assert.rejects(unlock(box, "wrong password"));
  new Uint8Array(box.data)[0] ^= 1;
  await assert.rejects(unlock(box, password));
});
test("Python export carries one authenticated account", async () => {
  const a = account(),
    bytes = new Uint8Array(
      await (await pack(a, "sample passphrase")).arrayBuffer(),
    );
  assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), "FQC1");
  const { key } = await derive("sample passphrase", bytes.slice(4, 20));
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.slice(20, 32) },
    key,
    bytes.slice(32),
  );
  assert.deepEqual(JSON.parse(new TextDecoder().decode(plain)), a);
});
test("native references and redacted fields cannot leak into templates", () => {
  const a = account();
  const f = a.fields[0];
  f.value = "";
  assert.equal(validate(a, []), "missing");
  assert.equal(validate(a, [], true), null);
  f.env = "";
  f.saved = true;
  assert.equal(validate(a, [], true), null);
  assert.equal(saveAccount(empty, a, true).templates[0].fields[0].saved, false);
});
