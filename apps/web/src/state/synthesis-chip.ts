import snapshot from "../../public/examples/synthesis-files/tutorials/basics/quantum_programming/execution_tutorial/overview/pittsburgh_calibration.json" with { type: "json" };
export type Chip = {
  name: string;
  readout: number[];
  edges: [number, number, number][];
};
export const pittsburgh: Chip = {
  name: "IBM FakePittsburgh · 2026-04-17",
  readout: snapshot.readout.map(([a, b]) => (a + b) / 2),
  edges: snapshot.gates.flatMap(([name, wires, error]) =>
    name === "cz" && Array.isArray(wires) && wires[0] < wires[1]
      ? [[wires[0], wires[1], Number(error)] as [number, number, number]]
      : [],
  ),
};
export const demo: Chip = {
  name: "Demo · 5Q (synthetic)",
  readout: [0.045, 0.028, 0.009, 0.008, 0.011],
  edges: [
    [0, 1, 0.038],
    [1, 2, 0.02],
    [2, 3, 0.004],
    [2, 4, 0.006],
  ],
};
const rate = (n: unknown) => typeof n === "number" && n >= 0 && n <= 1;
export function parseChip(value: unknown): Chip {
  const { name, readout, edges } = value as Chip;
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 60 ||
    !Array.isArray(readout) ||
    readout.length < 2 ||
    readout.length > 16 ||
    !readout.every(rate) ||
    !Array.isArray(edges) ||
    edges.length > 120
  )
    throw Error("profile");
  const seen = new Set<string>();
  for (const e of edges) {
    if (!Array.isArray(e) || e.length !== 3 || !rate(e[2])) throw Error("edge");
    const [a, b] = e;
    const key = [a, b].sort().join("-");
    if (
      a === b ||
      seen.has(key) ||
      ![a, b].every((n) => Number.isInteger(n) && n >= 0 && n < readout.length)
    )
      throw Error("link");
    seen.add(key);
  }
  const reachable = new Set([0]);
  for (const n of reachable)
    for (const [a, b] of edges)
      if (n === a || n === b) reachable.add(n === a ? b : a);
  if (reachable.size !== readout.length) throw Error("disconnected");
  return { name: name.trim(), readout, edges };
}
// Include the original numbering and connected growth from each possible root.
// The SDK routes each distinct graph once, even when several layouts share it.
export function placements(chip: Chip, auto: boolean) {
  const ids = chip.readout.map((_, n) => n);
  const candidates = [ids];
  if (auto)
    for (const root of ids) {
      const order = [root];
      while (order.length < ids.length) {
        const next = chip.edges
          .flatMap(([a, b, cost]) => {
            if (order.includes(a) === order.includes(b)) return [];
            const site = order.includes(a) ? b : a;
            return [{ site, score: cost + chip.readout[site] }];
          })
          .sort((a, b) => a.score - b.score || a.site - b.site)[0];
        if (!next) throw Error("disconnected");
        order.push(next.site);
      }
      candidates.push(order);
    }
  return [...new Map(candidates.map((p) => [p.join(), p])).values()];
}
export function placementScript(chip: Chip, auto: boolean, call: string) {
  const data = JSON.stringify({ chip, layouts: placements(chip, auto) });
  return `import json
_device = json.loads(${JSON.stringify(data)})
_chip = _device["chip"]
_costs = {tuple(sorted((a,b))): p for a,b,p in _chip["edges"]}
_cache = {}
_original = None
_choices = []
for _sites in _device["layouts"]:
    _links = tuple(sorted(tuple(sorted((_sites.index(a), _sites.index(b)))) for a,b in _costs))
    if _links not in _cache:
        try:
            program = ${call.split("\n").join("\n            ")}
            _cache[_links] = program
        except ValueError as _err:
            _cache[_links] = None
            _failure = str(_err)
    _candidate = _cache[_links]
    if _candidate is None:
        continue
    _ops = _candidate.circuit.instructions
    _used = _sites[:_candidate.circuit.n_wires]
    _pairs = [tuple(sorted(_used[w] for w in op.wires)) for op in _ops if len(op.wires)==2]
    _score = sum(_chip["readout"][n] for n in _used) + sum(_costs[pair] for pair in _pairs)
    if _sites == _device["layouts"][0]:
        _original = _score
    _choices.append(((_score, len(_pairs), len(_ops)), _used, _candidate))
if not _choices:
    raise ValueError(_failure)
_score, _used, program = min(_choices, key=lambda item:item[0])
print("FQ_LAYOUT_V1=" + json.dumps([_used, len(_choices), _score[0], _original]))`;
}
export function placementReport(
  chip: Chip,
  width: number,
  logs?: { text: string }[],
) {
  try {
    const text = logs
      ?.map((l) => l.text)
      .join("")
      .split("FQ_LAYOUT_V1=")
      .at(-1);
    if (!text) return;
    const [sites, count, score, original] = JSON.parse(text.split("\n")[0]);
    if (
      Array.isArray(sites) &&
      sites.length === width &&
      new Set(sites).size === width &&
      sites.every(
        (n) => Number.isInteger(n) && n >= 0 && n < chip.readout.length,
      ) &&
      Number.isInteger(count) &&
      count > 0 &&
      Number.isFinite(score)
    )
      return {
        original:
          typeof original === "number" && Number.isFinite(original)
            ? original
            : undefined,
        sites: sites as number[],
        count: Number(count),
        score: Number(score),
      };
  } catch {
    return;
  }
}
