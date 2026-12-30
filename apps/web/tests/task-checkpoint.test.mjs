import test from "node:test";
import assert from "node:assert/strict";
import { conversationKey } from "../src/state/agent-recovery.ts";
import { unfinishedChats, saveTaskCheckpoint, savedActivity, forgetCheckpoint } from "../src/state/task-checkpoint.ts";

const ref = {id:"old", cwd:"/work", backendId:"test", sessionId:"native"};
const task = {turn:2, startedAt:40, messageId:"private-id", text:"private text"};

test("the checkpoint contains only status, follows a rebind and checks ownership", t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map([[conversationKey(ref), "one"]]);
  Object.defineProperty(globalThis, "localStorage", {configurable:true, value:{
    get length(){return values.size}, key:i=>[...values.keys()][i],
    getItem:key => values.get(key) ?? null, setItem:(key,value) => values.set(key,value),
    removeItem:key => values.delete(key),
  }});
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  saveTaskCheckpoint("one", ref, task, true, true);
  assert.deepEqual(JSON.parse([...values.values()][1]), {resource:"old",turn:2,startedAt:40,running:true,waiting:true});
  assert.equal(savedActivity("one", {...ref,id:"new"}).session.status, "requires-action");
  assert.equal(savedActivity("two", ref), undefined);
  assert.equal(savedActivity("one", {...ref,cwd:"/other"}), undefined);
  saveTaskCheckpoint("one", ref, {...task,outcome:"completed"}, false, false);
  saveTaskCheckpoint("one", ref, task, true, false);
  saveTaskCheckpoint("one", ref, {...task,turn:1,startedAt:20}, true, false);
  assert.equal(savedActivity("one", ref).task.outcome, "completed");
  const key = [...values.keys()][1];
  values.set(key,"invalid");
  assert.equal(savedActivity("one", ref), undefined);
  saveTaskCheckpoint("one", ref, task, true, false);
  assert.equal(savedActivity("one", ref).session.status, "running");
  assert.deepEqual(unfinishedChats(new Set(["two"])),[]);
  assert.deepEqual(unfinishedChats(new Set(["one"])),[{project:"one",ref}]);
  saveTaskCheckpoint("one", ref, undefined, false, true);
  assert.equal(savedActivity("one",ref).waiting,true);
  assert.equal(savedActivity("one",ref).task,undefined);
  forgetCheckpoint(ref);
  assert.equal(savedActivity("one", ref), undefined);
});
