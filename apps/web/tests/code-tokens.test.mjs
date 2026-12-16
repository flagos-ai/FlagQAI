import test from "node:test";
import assert from "node:assert/strict";
import { codeTokens, codeTokenLines } from "../src/state/code-tokens.ts";
test("syntax colors preserve exact source including comments, strings and whitespace", () => {
  for (const [language, code] of [
    [
      "python",
      'import flagquantum as fq\n# rx(0, 2)\ncircuit.rx(0, pi / 2)\nprint("<sample> # 1")\n',
    ],
    [
      "qasm",
      '// Example\ninclude "qelib1.inc";\nrx(pi/2) q[0];\nmeasure q[0] -> c[0];',
    ],
  ]) {
    const tokens = codeTokens(code, language);
    assert.equal(tokens.map((t) => t.text).join(""), code);
    assert.ok(tokens.some((t) => t.kind === "comment"));
    assert.ok(tokens.some((t) => t.kind === "string"));
    assert.ok(tokens.some((t) => t.kind === "number"));
    assert.ok(tokens.some((t) => t.kind === "function" && t.text === "rx"));
    assert.ok(tokens.some((t) => t.kind === "keyword"));
  }
});
test("numbered snapshots retain blank lines, indentation and exact token text", () => {
  for (const source of [
    "",
    "\n",
    "\n\n",
    "# context\n\n  raise ValueError('x')\n",
    "print('a')\r\n\tpass",
  ]) {
    const lines = codeTokenLines(codeTokens(source, "python"));
    assert.equal(
      lines.map((line) => line.map((token) => token.text).join("")).join("\n"),
      source,
    );
    assert.equal(lines.length, source.split("\n").length);
  }
});

test("Python docstrings keep code-like prose inside a single string token", () => {
  for (const delimiter of ['"""', "'''"]) {
    for (const prefix of ["", "r", "u", "b", "f", "rf", "BR"]) {
      const doc = `${prefix}${delimiter}Shor readout\n\nfor N = 15: int(bits, 2), gcd(a, N), "quoted" # prose\n${delimiter}`;
      const source = `${doc}\nfor n in range(2):\n    print(n) # actual comment\n`;
      const tokens = codeTokens(source, "python");
      assert.deepEqual(tokens[0], { text: doc, kind: "string" });
      assert.equal(tokens.map((token) => token.text).join(""), source);
      assert.ok(
        tokens.some(
          (token) => token.kind === "keyword" && token.text === "for",
        ),
      );
      assert.ok(
        tokens.some(
          (token) =>
            token.kind === "comment" && token.text === "# actual comment",
        ),
      );
      const lines = codeTokenLines(tokens);
      assert.deepEqual(lines[2], [
        {
          text: 'for N = 15: int(bits, 2), gcd(a, N), "quoted" # prose',
          kind: "string",
        },
      ]);
    }
  }
});

test("Python strings handle escaped delimiters and unfinished multiline editing", () => {
  for (const delimiter of ['"""', "'''"]) {
    const escaped = `${delimiter}a \\${delimiter} for 15\nend${delimiter}`;
    assert.deepEqual(codeTokens(escaped, "python"), [
      { text: escaped, kind: "string" },
    ]);
    const unfinished = `${delimiter}a\nfor 15\n# still text\n`;
    assert.deepEqual(codeTokens(unfinished, "python"), [
      { text: unfinished, kind: "string" },
    ]);
    const comment = `# ${delimiter} comment\nprint(1)`;
    assert.equal(codeTokens(comment, "python")[0].kind, "comment");
  }
});

test("Python assertion and logic keywords stand apart from identifiers", () => {
  const tokens = codeTokens(
    'assert not blocked and valid # or "else"',
    "python",
  );
  assert.deepEqual(
    tokens.filter((t) => t.kind === "keyword").map((t) => t.text),
    ["assert", "not", "and"],
  );
});
