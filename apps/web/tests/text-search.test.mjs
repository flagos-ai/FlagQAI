import { test } from "node:test";
import assert from "node:assert/strict";
import { matcher, substitute } from "../src/state/text-search.ts";
const options = {
  exact: false,
  word: false,
  regex: false,
  include: "",
  exclude: "",
  query: "x",
};
test("literal search is Unicode aware with exact and whole word options", () => {
  const text = "x X _x xx x1 中x x";
  assert.deepEqual(
    matcher({ ...options, exact: true, word: true })
      .find(text, 100)
      .map((h) => h.start),
    [0, text.length - 1],
  );
  assert.equal(matcher({ ...options, word: true }).find(text, 100).length, 3);
  assert.equal(matcher({ ...options, query: "[.+" }).find("[.+", 10).length, 1);
});
test("path filters support root and nested matches and exclusion wins", () => {
  const { accepts } = matcher({
    ...options,
    include: "**/*.py, lib/?.qasm",
    exclude: "**/test/**, generated*",
  });
  for (const path of ["main.py", "a/b/main.py", "lib/c.qasm"])
    assert.ok(accepts(path));
  for (const path of [
    "test/main.py",
    "a/test/b/main.py",
    "lib/ab.qasm",
    "a/generated.py",
  ])
    assert.ok(!accepts(path));
});
test("captures, literal replacements, zero width and byte limits", () => {
  const source = "a1\nA2";
  const hits = matcher({
    ...options,
    regex: true,
    query: "(?<letter>a)([0-9])",
  }).find(source, 100);
  assert.equal(hits[1].line, 2);
  const group = { doc: { source }, hits };
  assert.equal(
    substitute(group, "$2$<letter>$$$&", true).after,
    "1a$a1\n2A$A2",
  );
  assert.equal(substitute(group, "$2", false).after, "$2\n$2");
  assert.throws(() => substitute(group, "字".repeat(6000), false));
  assert.equal(
    matcher({ ...options, regex: true, query: "^" }).find(source, 100).length,
    2,
  );
  assert.throws(() => matcher({ ...options, regex: true, query: "(" }));
});
