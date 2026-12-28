import test from "node:test";
import assert from "node:assert/strict";
import { needsProvider } from "../src/state/agent-startup.ts";

test("provider checks respect native login and in-session sign-in", () => {
  const empty = {available:true, ready:false};
  for (const id of ["dsh","codex","claude"]) {
    const backend = {id,detection:{installed:true,auth:"missing"}};
    assert.equal(needsProvider(backend,empty),true);
    assert.equal(needsProvider(backend,{available:true,ready:true}),false);
    assert.equal(needsProvider({id,detection:{...backend.detection,loginInSession:true}},empty),false);
    assert.equal(needsProvider({id,detection:{installed:true,auth:"ok"}},empty),false);
  }
});

test("an unavailable provider manager does not rule out native DSH credentials", () => {
  const backend = {id:"dsh",detection:{installed:true,auth:"unknown"}};
  assert.equal(needsProvider(backend),false);
  assert.equal(needsProvider(backend,{available:false,ready:false}),false);
  assert.equal(needsProvider(backend,{available:true,ready:false}),true);
});
