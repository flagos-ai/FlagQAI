export type DiffRow = {
  kind: "equal" | "added" | "removed";
  text: string;
  oldLine: number | null;
  newLine: number | null;
};
/** Exact line diff, with a bounded LCS core for large rewritten files. */
export function lineDiff(before: string, after: string): DiffRow[] {
  const oldLines = before.split("\n"),
    newLines = after.split("\n");
  let prefix = 0,
    suffix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  )
    prefix++;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] ===
      newLines[newLines.length - 1 - suffix]
  )
    suffix++;
  const rows: DiffRow[] = [];
  let oldLine = 1,
    newLine = 1;
  const add = (kind: DiffRow["kind"], text: string) =>
    rows.push({
      kind,
      text,
      oldLine: kind === "added" ? null : oldLine++,
      newLine: kind === "removed" ? null : newLine++,
    });
  for (let i = 0; i < prefix; i++) add("equal", oldLines[i]);
  const a = oldLines.slice(prefix, oldLines.length - suffix),
    b = newLines.slice(prefix, newLines.length - suffix);
  if ((a.length + 1) * (b.length + 1) <= 1_000_000) {
    const width = b.length + 1,
      table = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i--)
      for (let j = b.length - 1; j >= 0; j--)
        table[i * width + j] =
          a[i] === b[j]
            ? 1 + table[(i + 1) * width + j + 1]
            : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    let i = 0,
      j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) {
        add("equal", a[i++]);
        j++;
      } else if (
        i < a.length &&
        (j === b.length ||
          table[(i + 1) * width + j] >= table[i * width + j + 1])
      )
        add("removed", a[i++]);
      else add("added", b[j++]);
    }
  } else {
    a.forEach((text) => add("removed", text));
    b.forEach((text) => add("added", text));
  }
  for (let i = oldLines.length - suffix; i < oldLines.length; i++)
    add("equal", oldLines[i]);
  return rows;
}
// Keep server block indices stable while the user types. Only the unchanged
// prefix and suffix have unambiguous coordinates. Hide intersecting blocks.
export function reviewOffsets(base: string, buffer: string, ranges: [number, number, number, number][]) {
  if (base === buffer) return;
  if (buffer.length > 131072) return ranges.map(() => null);
  const a = base.split("\n"), b = buffer.split("\n");
  const limit = Math.min(a.length, b.length);
  let start = 0, tail = 0;
  while (start < limit && a[start] === b[start]) start++;
  while (tail < limit - start && a[a.length-1-tail] === b[b.length-1-tail]) tail++;
  const end = a.length - tail;
  return ranges.map(([, , from, to]) => {
    if (from === to && from >= start && from <= end) return null;
    if (to <= start) return 0;
    if (from >= end) return b.length - a.length;
    return null;
  });
}

export function changedLines(before: string, after: string) {
  const added = new Set<number>(),
    removedAt = new Set<number>(),
    lineCount = after.split("\n").length;
  let next = 1;
  for (const row of lineDiff(before, after)) {
    if (row.kind === "removed") removedAt.add(Math.min(next, lineCount));
    else {
      if (row.kind === "added") added.add(row.newLine!);
      next = row.newLine! + 1;
    }
  }
  return { added, removedAt };
}
export async function sourceRevision(source: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(source),
  );
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export type Block = {
  start: number;
  end: number;
  rows: DiffRow[];
  line: number;
};
export function reviewBlocks(
  before: string,
  after: string,
  ranges?: [number, number, number, number][],
) {
  const rows = ranges
      ? spliceRows(before, after, ranges)
      : lineDiff(before, after),
    blocks: Block[] = [];
  for (let i = 0; i < rows.length; ) {
    if (rows[i].kind === "equal") {
      i++;
      continue;
    }
    const start = i;
    while (i < rows.length && rows[i].kind !== "equal") i++;
    blocks.push({
      start,
      end: i,
      rows: rows.slice(start, i),
      line: rows[start].oldLine ?? rows[start].newLine!,
    });
  }
  return { rows, blocks };
}
export function selectedSource(
  diff: ReturnType<typeof reviewBlocks>,
  choices: Record<number, boolean>,
) {
  const lines: string[] = [];
  let index = 0;
  for (const [i, b] of diff.blocks.entries()) {
    if (typeof choices[i] !== "boolean")
      throw Error("Decide every change first.");
    while (index < b.start) lines.push(diff.rows[index++].text);
    for (const r of b.rows)
      if (r.kind === (choices[i] ? "added" : "removed")) lines.push(r.text);
    index = b.end;
  }
  while (index < diff.rows.length) lines.push(diff.rows[index++].text);
  return lines.join("\n");
}

// Keep displayed decisions aligned with the server's immutable splice indices.
function spliceRows(
  before: string,
  after: string,
  ranges: [number, number, number, number][],
) {
  const a = before.split("\n"),
    b = after.split("\n"),
    rows: DiffRow[] = [];
  let i = 0,
    j = 0;
  function equal(end: number) {
    while (i < end)
      rows.push({ kind: "equal", text: a[i], oldLine: ++i, newLine: ++j });
  }
  for (const [start, end, from, to] of ranges) {
    equal(start);
    while (i < end)
      rows.push({ kind: "removed", text: a[i], oldLine: ++i, newLine: null });
    j = from;
    while (j < to)
      rows.push({ kind: "added", text: b[j], oldLine: null, newLine: ++j });
  }
  equal(a.length);
  return rows;
}

// Use the server's exact splice coordinates. Skip unrendered spans in O(1)
// instead of allocating a React element or a DiffRow for each source line.
export function gitDiffPage(
  oldLines: string[],
  newLines: string[],
  ranges: [number, number, number, number][],
  all: boolean,
  page: number,
  size = 500,
) {
  const rows: (DiffRow & { gap?: number })[] = [];
  let total = 0,
    added = 0,
    removed = 0,
    old = 0,
    next = 0,
    gap = 0;
  const from = page * size;
  function span(kind: DiffRow["kind"], count: number) {
    const end = Math.min(count, from + size - total);
    for (let i = Math.max(0, from - total); i < end; i++) {
      rows.push({
        kind,
        text: kind === "removed" ? oldLines[old + i] : newLines[next + i],
        oldLine: kind === "added" ? null : old + i + 1,
        newLine: kind === "removed" ? null : next + i + 1,
        gap: i === 0 ? gap : 0,
      });
    }
    if (count) gap = 0;
    if (kind !== "added") old += count;
    if (kind !== "removed") next += count;
    total += count;
  }
  function context(count: number, last: boolean) {
    const top = old || next ? 3 : 0,
      bottom = last ? 0 : 3;
    if (all || count <= top + bottom) {
      span("equal", count);
      return;
    }
    span("equal", top);
    gap = count - top - bottom;
    old += gap;
    next += gap;
    span("equal", bottom);
  }
  for (const [a, b, c, d] of ranges) {
    context(a - old, false);
    span("removed", b - a);
    span("added", d - c);
    added += d - c;
    removed += b - a;
  }
  context(oldLines.length - old, true);
  return {
    rows,
    total,
    added,
    removed,
    pages: Math.ceil(total / size),
    trailing: gap,
  };
}
