import test from "node:test";
import assert from "node:assert/strict";
import { reviewDrafts, reviewRevision } from "../src/state/review-draft.ts";

const file = {path:"secret.py", before:"private code", after:"updated code", ranges:[[0,1,0,1],[2,3,2,3]]};
const snapshot = {changes:[file, {...file, path:"second.py"}]};
const revision = await reviewRevision(snapshot);
const draft = {revision, index:1, choices:[{1:false},{}]};

function storage(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map();
  Object.defineProperty(globalThis, "localStorage", {configurable:true, value:{
    getItem:key => values.get(key) ?? null, setItem:(key,value) => values.set(key,value),
    removeItem:key => values.delete(key),
  }});
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  return values;
}

test("review drafts isolate turns and store sparse choices without source or file names", async t => {
  const values = storage(t);
  const store = reviewDrafts("p","s","m");
  assert.ok(store.write(draft));
  assert.doesNotMatch([...values.values()][0], /code|\.py/);
  assert.deepEqual(store.read(revision,snapshot).choices, draft.choices);
  for (const args of [["other","s","m"],["p","other","m"],["p","s","other"]])
    assert.equal(reviewDrafts(...args).read(revision,snapshot), undefined);
  for (const change of [{before:"different"}, {after:"different"}, {path:"renamed"}, {ranges:[[1,2,1,2],[2,3,2,3]]}]) {
    const next = {changes:[{...file,...change}, snapshot.changes[1]]};
    assert.equal(store.read(await reviewRevision(next), next), undefined);
  }
  assert.ok(store.write());
  assert.equal(values.size,0);
});

test("corrupt or out-of-bounds decisions cannot be applied", t => {
  const values = storage(t);
  const store = reviewDrafts("p","s","m");
  for (const change of [{index:2}, {choices:[{}]}, {choices:[null,{}]}, {choices:[{2:true},{}]}, {choices:[{0:"false"},{}]}]) {
    store.write({...draft,...change});
    assert.equal(store.read(revision,snapshot),undefined);
  }
  values.set([...values.keys()][0],"{");
  assert.equal(store.read(revision,snapshot),undefined);
  localStorage.setItem = () => {throw new Error("quota")};
  assert.equal(store.write(draft),false);
  assert.deepEqual(store.read(revision,snapshot,draft), draft);
});

test("each project keeps at most twenty recent reviews", t => {
  storage(t);
  for (let i=0; i<=20; i++) reviewDrafts("p","s",String(i)).write(draft);
  assert.equal(reviewDrafts("p","s","0").read(revision,snapshot),undefined);
  assert.equal(reviewDrafts("p","s","1").read(revision,snapshot).index,1);
});
