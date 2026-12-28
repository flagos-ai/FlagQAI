import test from "node:test";
import assert from "node:assert/strict";
import { pastePaths } from "../src/state/file-copy.ts";

test("copy targets reserve existing files, directories and previous batch destinations", () => {
  const project = { files:[{path:"pkg/a.py"}], folders:["pkg/a_copy.py"] };
  assert.deepEqual(pastePaths(project, ["lib/a.py","test/a.py","x.qasm"], "pkg"),
    ["pkg/a_copy_2.py","pkg/a_copy_3.py","pkg/x.qasm"]);
  assert.throws(() => pastePaths(project, ["a.py"], "../outside"), /Invalid/);
  assert.throws(() => pastePaths({...project,truncated:true}, ["a.py"], ""), /Too many/);
});
