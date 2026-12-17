import type { PythonRun } from "../api/python-runs";
export type Plan = {
  algorithm: "qaoa" | "vqe";
  nodes: number;
  edges: number[][];
  depths: number[];
  field: number;
};
export const planInstruction =
  'Plan a local FlagQuantum Python experiment. Return only one JSON object, no tools or code. Schema {"algorithm":"qaoa","nodes":10,"edges":[[0,1],[1,2]],"depths":[1,2,3],"field":1}. QAOA maximizes unweighted Max-Cut. VQE minimizes H=-sum(ZZ)-field*sum(X), field 0..3. Use 2..12 nodes, 1..24 unique undirected edges indexed from 0, depths 1..4. Honor the exact graph requested. If unspecified use a cycle for QAOA or open chain for VQE. Include ALL edges explicitly. Default depths [1,2,3]. Do not invent a different problem for unsupported requests; return {"unsupported":true}. The workspace generates Python, runs the optimization, then returns measurements.';
export function parsePlan(text: string): Plan {
  const p = JSON.parse(
    text
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, ""),
  );
  if (
    !p ||
    !["qaoa", "vqe"].includes(p.algorithm) ||
    !Number.isInteger(p.nodes) ||
    p.nodes < 2 ||
    p.nodes > 12
  )
    throw Error(
      "Choose QAOA Max-Cut or transverse-field Ising VQE on 2–12 qubits.",
    );
  if (!Array.isArray(p.edges) || !p.edges.length || p.edges.length > 24)
    throw Error("Specify 1–24 graph edges.");
  const seen = new Set<string>();
  for (const edge of p.edges) {
    if (
      !Array.isArray(edge) ||
      edge.length !== 2 ||
      edge[0] === edge[1] ||
      !edge.every((i) => Number.isInteger(i) && i >= 0 && i < p.nodes)
    )
      throw Error("Invalid graph edge. Use distinct zero-based endpoints.");
    const key = [...edge].sort().join(",");
    if (seen.has(key)) throw Error("Remove duplicate undirected edges.");
    seen.add(key);
  }
  if (
    !Array.isArray(p.depths) ||
    !p.depths.length ||
    p.depths.length > 4 ||
    !p.depths.every((i: number) => Number.isInteger(i) && i >= 1 && i <= 4)
  )
    throw Error("Choose depths from 1 to 4.");
  const field = p.field ?? 1;
  if (!Number.isFinite(field) || field < 0 || field > 3)
    throw Error("Use a field from 0 to 3.");
  return {
    algorithm: p.algorithm,
    nodes: p.nodes,
    edges: p.edges,
    depths: [...new Set<number>(p.depths)].sort(),
    field,
  };
}

export function variationalSource(p: Plan, shots: number, seed: number) {
  if (
    !Number.isSafeInteger(shots) ||
    shots < 1 ||
    shots > 100000 ||
    !Number.isSafeInteger(seed) ||
    seed < 0
  )
    throw Error("Check shot count and seed.");
  const plan = parsePlan(JSON.stringify(p));
  return `# FlagQuantum · deterministic variational search, q0 first
import json
import math
from dataclasses import replace
import flagquantum as fq

plan = ${JSON.stringify(plan)}
n, edges = plan["nodes"], plan["edges"]
vqe = plan["algorithm"] == "vqe"
shots, seed = ${shots}, ${seed}
options = fq.ExecutionOptions(device="cpu", backend="pytorch", allow_backend_fallback=False, shots=shots, seed=seed)
exact = replace(options, shots=None)
states = [format(i, f"0{n}b") for i in range(2**n)]
def cut(bits):
    return sum(bits[a] != bits[b] for a,b in edges)

# Diagonal cost in the Z basis and transverse term measured in the X basis.
z = [2*cut(s)-len(edges) if vqe else cut(s) for s in states]
x = [-plan["field"]*(n-2*s.count("1")) for s in states]

def circuit(params, rotate=False):
    c = fq.Circuit(n)
    for i in range(n):
        c.h(i)
    for gamma,beta in params:
        for a,b in edges:
            c.cx(a,b)
            c.rz(b,-gamma)
            c.cx(a,b)
        for i in range(n):
            c.rx(i,2*beta)
    if rotate:
        for i in range(n):
            c.h(i)
    return c

def values(result):
    return result.statevector().abs().square().reshape(-1).tolist()

def expectation(r, weights):
    probs = values(r)
    assert len(probs)==len(weights) and abs(sum(probs)-1)<1e-4
    return sum(a*b for a,b in zip(probs,weights))

def evaluate(params):
    score = expectation(fq.run(circuit(params),outputs=fq.probabilities([0]),options=exact),z)
    if vqe:
        score += expectation(fq.run(circuit(params,True),outputs=fq.probabilities([0]),options=exact),x)
    return score

def sample(params, rotate=False):
    r = fq.run(circuit(params,rotate),outputs=fq.counts(),options=options)
    assert sum(r.counts[0].values())==shots
    return r

def sampled(r, weights):
    return sum(weights[int(key,2)]*count for key,count in r.counts[0].items())/shots

direction = -1 if vqe else 1
rows = []
def record(params):
    r = sample(params)
    score, estimate = expectation(r,z), sampled(r,z)
    if vqe:
        rx = sample(params,True)
        score += expectation(rx,x)
        estimate += sampled(rx,x)
    row = dict(depth=len(params), score=score, sampled=estimate, angles=params)
    rows.append(row)
    print("Depth",len(params),"objective",round(score,6),"sampled",round(estimate,6),flush=True)
    return r

baseline = record([])
fq.save("baseline.fqx",baseline.plan,result=baseline)
params = []
for depth in range(1,max(plan["depths"])+1):
    # Warm start: retain the previous solution, then refine each angle.
    candidates = [params+[[g,b]] for g in (0,0.4,0.8,1.2) for b in (0,0.2,0.4,0.6)]
    params = max(candidates,key=lambda t:direction*evaluate(t))
    score = evaluate(params)
    for delta in (0.15,0.06):
        for layer in range(depth):
            for angle in range(2):
                for sign in (-1,1):
                    candidate = [pair[:] for pair in params]
                    candidate[layer][angle] += sign*delta
                    value = evaluate(candidate)
                    if direction*(value-score)>1e-6:
                        params,score = candidate,value
    if depth in plan["depths"]:
        record(params)

best = max(rows[1:],key=lambda row:direction*row["score"])
final = sample(best["angles"])
fq.save("optimized.fqx",final.plan,result=final)
archive = fq.load("optimized.fqx")
replay = fq.run(archive.program,options=options)
assert replay.counts == final.counts and max(abs(a-b) for a,b in zip(values(replay),values(final))) < 1e-6
fq.save("replay.fqx",replay.plan,result=replay)
if vqe:
    transverse = sample(best["angles"],True)
    fq.save("optimized-x.fqx",transverse.plan,result=transverse)
report = dict(plan=plan, rows=rows, best=best["depth"], shots=shots, seed=seed, replay=True,
              classical_max_cut=None if vqe else max(z))
print("VARIATIONAL_REPORT="+json.dumps(report,allow_nan=False))
`;
}
export type SearchRow = {
  depth: number;
  score: number;
  sampled: number;
  angles: number[][];
};
export function searchReport(run: PythonRun, p: Plan) {
  if (run.status !== "completed" || run.collection_status !== "completed")
    throw Error(
      run.error ||
        run.collection_errors?.[0]?.message ||
        "Python run or archive collection failed.",
    );
  const line = run.logs
    .map((l) => l.text)
    .join("")
    .split("\n")
    .find((l) => l.startsWith("VARIATIONAL_REPORT="));
  if (!line) throw Error("Missing experiment evidence.");
  const report = JSON.parse(line.slice("VARIATIONAL_REPORT=".length));
  const rows: SearchRow[] = report.rows;
  if (
    JSON.stringify(report.plan) !== JSON.stringify(p) ||
    report.replay !== true ||
    !Array.isArray(rows) ||
    rows.length !== p.depths.length + 1 ||
    rows.some(
      (row, i) =>
        row.depth !== [0, ...p.depths][i] ||
        !Number.isFinite(row.score) ||
        !Number.isFinite(row.sampled) ||
        row.angles.length !== row.depth,
    )
  )
    throw Error("Search report does not match the plan.");
  const best = rows
    .slice(1)
    .reduce((a, b) =>
      (p.algorithm === "vqe" ? a.score <= b.score : a.score >= b.score) ? a : b,
    );
  if (best.depth !== report.best) throw Error("Inconsistent best depth.");
  function file(name: string) {
    const item = run.experiments?.find(
      (x) => x.filename === name + ".fqx" && x.has_result,
    );
    if (!item) throw Error("Missing " + name + " archive.");
    return item.id;
  }
  if (p.algorithm === "vqe") file("optimized-x");
  return {
    rows,
    best,
    report,
    baseline: file("baseline"),
    optimized: file("optimized"),
    replay: file("replay"),
  };
}

export type Refinement = { angles: number[][]; step: number };
export function refineSource(
  p: Plan,
  shots: number,
  seed: number,
  refine?: Refinement,
) {
  const original = variationalSource(p, shots, seed);
  if (!refine) return original;
  const { angles, step } = refine;
  if (
    !Array.isArray(angles) ||
    p.depths.length !== 1 ||
    angles.length !== p.depths[0] ||
    angles.some(
      (pair) =>
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        pair.some((v) => !Number.isFinite(v) || Math.abs(v) > 10),
    ) ||
    !Number.isFinite(step) ||
    step < 0.001 ||
    step > 0.25
  )
    throw Error("Invalid refinement parameters.");
  const start = original.indexOf("params = []\nfor depth");
  const end = original.indexOf("best = max(rows");
  if (start < 0 || end <= start) throw Error("Search template changed.");
  return (
    original.slice(0, start) +
    `# Continue at the previous measured optimum.
params = ${JSON.stringify(angles)}
step = ${step}
score = evaluate(params)
for delta in (step, step/2, step/4):
    for layer in range(len(params)):
        for axis in range(2):
            candidates = []
            for sign in (-1,1):
                trial = [pair[:] for pair in params]
                trial[layer][axis] += sign*delta
                candidates.append((evaluate(trial),trial))
            value,trial = max(candidates,key=lambda t:direction*t[0])
            if direction*(value-score)>1e-6:
                params,score = trial,value
record(params)

` +
    original.slice(end)
  );
}
export function parseDecision(answer: string) {
  const d = JSON.parse(
    answer
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, ""),
  );
  if (d?.action === "stop") return null;
  if (
    d?.action !== "refine" ||
    !Number.isFinite(d.step) ||
    d.step < 0.001 ||
    d.step > 0.25
  )
    throw Error("Invalid refinement decision. Previous results preserved.");
  return d.step as number;
}
export function parsePlans(answer: string) {
  const data = JSON.parse(
    answer
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, ""),
  );
  const list = Array.isArray(data) ? data : [data];
  if (list.length < 1 || list.length > 3)
    throw Error("Choose one to three graph configurations.");
  return list.map((x) => parsePlan(JSON.stringify(x)));
}
export function recordedSearch(run: PythonRun) {
  try {
    const p = parsePlan(run.source.match(/^plan = (.+)$/m)?.[1] || "");
    const { report, ...result } = searchReport(run, p);
    const initial = run.source.match(/^params = (\[\[.*\])$/m);
    const refinement = initial
      ? {
          angles: JSON.parse(initial[1]),
          step: Number(run.source.match(/^step = (.+)$/m)?.[1]),
        }
      : undefined;
    if (refineSource(p, report.shots, report.seed, refinement) !== run.source)
      return;
    return { ...result, report, plan: p };
  } catch {
    return;
  }
}
