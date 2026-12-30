import test from "node:test";
import assert from "node:assert/strict";
import { continuationDraft, continuationKey } from "../src/state/agent-continuation.ts";
import { readPendingDelivery } from "../src/state/agent-recovery.ts";

const task = { turn: 3, messageId: "current", userSeq: 42, outcome: "error", startedAt: 500 };
const view = { projected: true, working: false, task, lastUserSeq: 10,
  progress: {
    10: {todos:[{content:"stale",status:"completed"}]},
    42: {todos:[
      {content:"compile", status:"completed"},
      {content:"check\nresults", status:"in_progress"},
      {content:"test", status:"pending"},
    ]},
  },
  rows: { 43: {tool:{argsText:"sensitive command", resultFull:"tool payload"}} },
};
const turns = [
  {message:"other", status:"review", paths:["old.py"]},
  {message:"current",status:"review",paths:["src/bell.py"]},
];

test("continuation cites only the failed turn, marking incomplete work before verified work", () => {
  const {draft, resumeKey} = continuationDraft(view, turns, true, false);
  assert.match(draft, /turn 3, failed/);
  assert.match(draft, /In progress · "check results"\nPending · "test"\nReported complete · "compile"/);
  assert.match(draft, /Worktree edits for review · "src\/bell.py"/);
  assert.doesNotMatch(draft, /old.py|stale|sensitive command|tool payload/);
  assert.equal(resumeKey, continuationKey(task));
  assert.notEqual(resumeKey, continuationKey({...task, messageId:"next"}));
  assert.notEqual(resumeKey, continuationKey({...task, outcome:"aborted"}));
});

test("no replay of prior progress when metadata is partial or an edit has been reviewed", () => {
  const result = continuationDraft({...view, task:{...task,userSeq:undefined}},
    [{...turns[1],status:"reviewed"}], false, true);
  assert.match(result.draft, /失败/);
  assert.doesNotMatch(result.draft, /compile|stale|bell/);
  assert.equal(continuationDraft({...view,working:true}, [], false, false), undefined);
  assert.equal(continuationDraft({...view,task:{...task,outcome:"completed"}}, [], false, false), undefined);
  assert.equal(continuationKey({turn:1,outcome:"error"}), undefined);
});

test("draft bounds long checklists and preserves its original turn guard on receipt recovery", () => {
  const todos = Array.from({length:500}, (_,i)=>({content:"step "+i,status:"pending"}));
  const value = continuationDraft({...view,progress:{42:{todos}}}, turns, false, true);
  assert.match(value.draft, /待办 .*\+494/);
  assert.match(value.draft, /项目待审查/);
  assert.ok(value.draft.length < 6000);
  const saved = { ...value, clientMessageId:"next", session:"id", text:value.draft };
  assert.equal(readPendingDelivery({getItem:()=>JSON.stringify(saved)}).resumeKey, value.resumeKey);
});
