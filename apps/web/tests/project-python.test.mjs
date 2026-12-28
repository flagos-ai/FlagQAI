import test from "node:test";
import assert from "node:assert/strict";
import { projectPython, symbolReferences } from "../src/state/project-python.ts";

import { moveImports } from "../src/state/python-move.ts";

function file(path, source, projectId = "one") {
  return { id: projectId + path, path, name: path, projectId, python: true, source };
}
const lib = file("pkg/gates.py", `count = 2
def prepare(n: int) -> str:
    return str(n)

def sample():
    return [1, 0]
`);

test("relative imports resolve within this project and use typed results from drafts", () => {
  const main = file("pkg/main.py", "from . import gates as g\nfrom .gates import prepare as build\na = g.sample()\nb = build(2)");
  const docs = [main, lib, file("pkg/gates.py", "def private(): pass", "other")];
  const service = projectPython(docs, main.id);
  assert.deepEqual(service.complete("g.").items.map((i) => i.name), ["count", "prepare", "sample"]);
  assert.equal(service.complete("from .gates import pr").items[0].signature, "def prepare(n: int) -> str");
  assert.equal(service.at(main.source.indexOf("a =")).signature, "a: list");
  assert.equal(service.at(main.source.indexOf("b =")).signature, "b: str");
  assert.equal(service.at(main.source.lastIndexOf("build")).start, lib.source.indexOf("prepare"));
  assert.equal(service.complete("# g."), undefined);
  assert.equal(service.complete('"""\ng.'), undefined);
  const draft = { ...lib, source: "def new_gate(): pass" };
  const next = projectPython([main, draft], main.id);
  assert.equal(next.complete("g.").items[0].name, "new_gate");
  assert.equal(next.problems.length, 1);
});

test("diagnose only statically known missing exports, including unopened modules", () => {
  const other = file("check.py", "from pkg.gates import (count,\n    missing as test)\nfrom thirdparty import absent");
  const report = projectPython([lib, other], lib.id).problems;
  assert.equal(report.length, 1);
  const { doc, issue } = report[0];
  assert.equal(doc.id, other.id);
  assert.equal(issue.line, 2);
  assert.equal(doc.source.slice(issue.start, issue.start + issue.length), "missing");
  for (const source of ["from .a import missing", "from .a import *", "def __getattr__(name): pass", "def incomplete("]) {
    assert.deepEqual(projectPython([{ ...lib, source: "count = 2\n" + source }, other], other.id).problems, []);
  }
  assert.equal(projectPython([lib, { ...other, projectId: undefined }], other.id), undefined);
});

test("module paths and parameter shadowing use the enclosing scope", () => {
  const source = "import pkg.gates as g\ndef local(g):\n    return g.prepare(1)\nvalue = g.prepare(1)";
  const main = file("pkg/main.py", source);
  const service = projectPython([main, lib], main.id);
  assert.equal(service.complete("import pk").items[0].name, "pkg");
  assert.equal(service.complete("from .ga").items[0].name, "gates");
  assert.equal(service.complete(source.slice(0, source.indexOf("prepare"))), undefined);
  assert.equal(service.at(source.indexOf("prepare")), undefined);
  assert.equal(service.allowSearchJump(source.indexOf("prepare")), false);
  assert.equal(service.at(source.lastIndexOf("prepare")).doc, lib);
});


test("reference edits are scoped and preserve aliases, shadowed parameters and nested functions", () => {
  const main = file("pkg/main.py", `from .gates import prepare as build
build(1)
def other(build):
    build(2)
def nested():
    def build(): pass
    build()
# build(3)
s = "build()"
`);
  const mod = file("m.py", "import pkg.gates as g\ng.prepare(3)");
  const duplicate = file("other.py", "def prepare(): pass");
  const match = symbolReferences([lib, main, mod, duplicate], main.id, main.source.indexOf("build(1)"));
  assert.equal(match.target.doc, lib);
  assert.deepEqual([...match.hits.get(main.id).values()].map(v => v.edit), [true, false]);
  assert.equal(match.hits.get(mod.id).size, 1);
  assert.equal(match.hits.has(duplicate.id), false);
  assert.match(match.error("count"), /already in use/);
  assert.match(match.error("for"), /valid Python/);
  assert.equal(match.error("initialize"), "");
});

test("ambiguous and wildcard imports prevent a partial rename", () => {
  for (const stmt of ["from pkg.gates import *", "from pkg.gates import prepare\nprepare = 2"]) {
    const result = symbolReferences([lib, file("main.py", stmt)], lib.id, lib.source.indexOf("prepare"));
    assert.match(result.error("init"), /import/);
  }
});

test("moving modules preserves aliases, local names and the original relative import target", () => {
  const main = file("pkg/main.py", "from .gates import prepare\nfrom . import gates as g\n# import gates");
  const caller = file("run.py", "import pkg.gates as g\nfrom pkg.gates import (prepare, sample)");
  const move = (path, target) => [{path, target}];
  const docs = [main, caller, lib];
  assert.deepEqual(moveImports(docs, move(lib.path, "ops.py")).map(e => e.after), [
    "from ops import prepare\nimport ops as g\n# import gates",
    "import ops as g\nfrom ops import (prepare, sample)",
  ]);
  assert.equal(moveImports(docs, move(main.path, "main.py"))[0].after,
    "from pkg.gates import prepare\nfrom pkg import gates as g\n# import gates");
  assert.throws(() => moveImports([lib, file("a.py", "import pkg.gates")], move(lib.path, "ops.py")), /manually/);
  assert.equal(moveImports([file("a.py", ""), file("b.py", "import a")], move("a.py", "pkg/a.py"))[0].after, "import pkg.a as a");
});

test("a second import through a re-export blocks partial changes", () => {
  const facade = file("api.py", "from pkg.gates import prepare");
  const user = file("user.py", "from api import prepare\nprepare()");
  const ref = symbolReferences([lib, facade, user], lib.id, lib.source.indexOf("prepare"));
  assert.match(ref.error("initialize"), /re-export/);
});
