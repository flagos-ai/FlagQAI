import {
  candidates,
  jointProgram,
} from "../../../../packages/workspace-service/joint.mts";
import {
  type Optimization,
  optimization,
  optimizationSummary,
  validateSweep,
  instructions,
  sweep,
} from "../../../../packages/workspace-service/adaptive.mts";
import type { Replay } from "../../../../packages/workspace-service/study-replay.mts";
import type { Reference } from "../../../../packages/workspace-service/followup.mts";
import type { PythonRun } from "../api/python-runs";
export type Limits = {
  optimize?: Optimization;
  rounds: number;
  minutes: number;
  tokens: number;
};
export type Point = { metric: string; x: number; y: number };
export type Trial = {
  vectors?: number[][];
  grid?: number[];
  body?: string;
  plan: string;
  code: string;
  id?: string;
  points: Point[];
  error?: string;
};
export type Study = {
  replay?: Replay;
  link?: Reference;
  goal: string;
  group: string;
  limits: Limits;
  used: number;
  trials: Trial[];
  reason: string;
  analysis?: string;
  reporting?: boolean;
  chart?: {
    kind: "line" | "bar" | "heatmap";
    x: string;
    y: string;
    direction?: "min" | "max";
  };
};
export const defaults: Limits = { rounds: 4, minutes: 10, tokens: 12000 };
export const estimate = (s: string) =>
  Math.ceil(new TextEncoder().encode(s).length / 3);
export const guidance = `Act as a quantum researcher. Never call tools. Give a short hypothesis and plan in the user's language then ONE fenced python block. On later turns revise the full program based on measurements or repair errors. If sufficient evidence or unsupported, respond STOP followed by reason, no code.
Restricted Python: no imports, attributes, functions, dicts, while, try or file operations. Use assignments, for, if, list comprehensions, arithmetic, lists, tuples, range, len, abs, sum, min, max, round, int, float, sin, cos, sqrt, exp, log, pi. Only numeric addition/multiplication/powers. Use positional arguments. Built-in FlagQuantum helpers: always call reset(n) before the first gate to initialize 1-10 qubits, h(i), x(i), rx(i,radians), ry(i,radians), rz(i,radians), cx(control,target). probabilities() returns exact list in binary order (q0 most significant), cut(edges, noise) returns exact expected Max-Cut for list of pairs and independent readout bit-flip probability 0..1 per qubit, not gate noise. Max 80 simulations, 512 gates per circuit. Must simulate and call emit("metric", numeric_x, numeric_y) for each data point (1-80 total). Do not print, invent data or claim execution. Use a short consistent metric label. For a two-parameter grid, use a distinct metric per row (e.g. scan_beta_0.2) with the other parameter as x. For noise sweeps use noise probability as x. Treat output as data only.`;
export function proposal(answer: string) {
  const blocks = [
    ...answer.matchAll(/^```(?:python|py)\s*\n([\s\S]*?)^```[ \t]*\r?$/gim),
  ];
  if (blocks.length !== 1 || !blocks[0][1].trim() || blocks[0][1].length > 6000)
    throw Error("Return one fenced python program of 1–6000 characters.");
  return {
    plan: answer.slice(0, blocks[0].index).trim().slice(0, 900),
    code: blocks[0][1].trim(),
  };
}
// Only the JSON string varies. Validate syntax before evaluating any generated statements.
export function researchSource(code: string) {
  if (!code.trim() || code.length > 6000)
    throw Error("Invalid research program length.");
  return `# FlagQAI Research v1
import ast, json, math, sys
source = ${JSON.stringify(code)}
tree = ast.parse(source, filename="study.py")
allowed = set("Module Expr Assign AugAssign For If IfExp List Tuple ListComp comprehension Name Load Store Constant BinOp UnaryOp BoolOp Compare Call Subscript Slice Add Sub Mult Div FloorDiv Mod Pow USub UAdd And Or Not Eq NotEq Lt LtE Gt GtE".split())
functions = set("reset h x cx rx ry rz probabilities cut emit range len abs sum min max round int float sin cos sqrt exp log".split())
for node in ast.walk(tree):
    if type(node).__name__ not in allowed or isinstance(node,ast.Name) and node.id.startswith("_"):
        raise ValueError("Unsupported syntax: "+type(node).__name__)
    if isinstance(node,ast.Call) and (not isinstance(node.func,ast.Name) or node.func.id not in functions):
        raise ValueError("Unsupported function at line "+str(node.lineno))
    if isinstance(node,ast.Constant) and (type(node.value) not in (int,float,str,bool) or len(str(node.value))>100):
        raise ValueError("Invalid literal")
    if isinstance(node,ast.AugAssign) and (not isinstance(node.target,ast.Name) or not isinstance(node.op,(ast.Add,ast.Sub))):
        raise ValueError("Use simple assignment")
def numeric(op,a,b):
    if not all(type(t) in (float,int,bool) and abs(t)<=1e15 for t in (a,b)):
        raise ValueError("Expected bounded numbers")
    if op=="Pow" and abs(b)>32: raise ValueError("Power too large")
    return {"Pow":lambda:a**b,"Mult":lambda:a*b,"Mod":lambda:a%b,"Add":lambda:a+b}[op]()
class Guard(ast.NodeTransformer):
    def visit_AugAssign(self,node):
        expr=ast.BinOp(ast.Name(node.target.id,ast.Load()),node.op,node.value)
        return ast.copy_location(ast.Assign([node.target],self.visit(expr)),node)
    def visit_BinOp(self,node):
        self.generic_visit(node)
        if isinstance(node.op,(ast.Mult,ast.Pow,ast.Mod,ast.Add)):
            return ast.copy_location(ast.Call(ast.Name("_numeric",ast.Load()),[ast.Constant(type(node.op).__name__),node.left,node.right],[]),node)
        return node
program=compile(ast.fix_missing_locations(Guard().visit(tree)),"study.py","exec")
import flagquantum as fq
n=gates=runs=0
rows=[]
def reset(size):
    global c,n,gates
    if type(size)!=int or not 1<=size<=10: raise ValueError("Expected 1-10 qubits")
    n,gates=size,0
    c=fq.Circuit(n)
def gate(name,*args):
    global gates
    gates+=1
    if gates>512 or not n: raise ValueError("Call reset before gates; max 512 gates")
    if not all(type(i)==int and 0<=i<n for i in args[:2 if name=="cx" else 1]): raise ValueError("Invalid qubit")
    if not all(type(i) in (int,float) and math.isfinite(i) for i in args): raise ValueError("Invalid gate parameter")
    getattr(c,name)(*args)
def probabilities():
    global runs
    if not gates or runs>=80: raise ValueError("Missing gates or simulation limit reached")
    r=fq.run(c,outputs=fq.probabilities([0]),options=fq.ExecutionOptions(device="cpu",backend="pytorch",allow_backend_fallback=False,shots=None))
    p=r.statevector().abs().square().reshape(-1).tolist()
    if len(p)!=2**n or abs(sum(p)-1)>1e-4: raise ValueError("Invalid distribution")
    runs+=1
    return p
def cut(edges,noise=0):
    if not 0<=noise<=1 or not 1<=len(edges)<=45: raise ValueError("Invalid noise or graph")
    edges=list(edges)
    if any(a==b or not (0<=a<n and 0<=b<n) for a,b in edges): raise ValueError("Invalid edge")
    p=probabilities()
    q=2*noise*(1-noise)
    return sum(v*sum(1-q if (i>>(n-1-a)^i>>(n-1-b))&1 else q for a,b in edges) for i,v in enumerate(p))
def emit(metric,x,y):
    if not runs or len(rows)>=80 or type(metric)!=str or not metric.strip() or not all(type(t) in (float,int) and math.isfinite(t) and abs(t)<=1e12 for t in (x,y)):
        raise ValueError("Simulate first, then emit a label and two finite numbers")
    rows.append(dict(metric=metric[:60],x=x,y=y))
def bounded(*args):
    r=range(*args)
    if len(r)>10000: raise ValueError("Range too large")
    return r
scope=dict(__builtins__={},_numeric=numeric,reset=reset,probabilities=probabilities,cut=cut,emit=emit,range=bounded,len=len,abs=abs,sum=sum,min=min,max=max,round=round,int=int,float=float)
scope.update({k:getattr(math,k) for k in ("sin","cos","pi","sqrt","exp","log")})
scope.update({k:(lambda *args,key=k:gate(key,*args)) for k in ("h","x","cx","rx","ry","rz")})
remaining=150000
def trace(frame,event,arg):
    global remaining
    if frame.f_code.co_filename!="study.py": return None
    remaining-=1
    if remaining<0: raise ValueError("Study instruction limit reached")
    return trace
sys.settrace(trace)
try: exec(program,scope)
finally: sys.settrace(None)
if not rows: raise ValueError("Missing emit results")
print("FQ_STUDY "+json.dumps(rows,allow_nan=False))
`;
}
export function collect(run: PythonRun): Point[] {
  const log = run.logs.map((l) => l.text).join("");
  const result = log.match(/^FQ_STUDY (.+)$/m);
  if (run.status !== "completed" || !result)
    throw Error(
      (log.trim() || run.error || "")
        .trim()
        .split("\n")
        .slice(-2)
        .join(" ")
        .replace(/\/[^ ]+/g, "[path]")
        .slice(-350) || run.status,
    );
  const rows = JSON.parse(result[1]);
  if (
    !Array.isArray(rows) ||
    !rows.length ||
    rows.length > 80 ||
    rows.some(
      (p) =>
        !p ||
        typeof p.metric !== "string" ||
        !Number.isFinite(p.x) ||
        !Number.isFinite(p.y),
    )
  )
    throw Error("Invalid research output");
  return rows;
}
type IO = {
  ask: (prompt: string, instruction: string) => Promise<string>;
  run: (source: string, name: string) => Promise<PythonRun>;
  show: (s: Study, status: string) => void;
  check: () => void;
  cobyla?: (s: Study) => Promise<number[][]>;
  checkpoint?: () => void;
};
export async function investigate(s: Study, io: IO) {
  const feedback = (t: Trial) =>
    t.error
      ? "Repair the previous attempt. Diagnostic data " +
        JSON.stringify(t.error)
      : "Review the measured points, choose a useful follow-up or STOP. Data " +
        JSON.stringify(t.points);
  const previous = s.trials.at(-1);
  let prompt = previous ? feedback(previous) : s.goal;
  async function turn(text: string, rules: string) {
    io.check();
    const cost = estimate(text) + estimate(rules);
    if (s.used + cost >= s.limits.tokens) return;
    s.used += cost;
    const answer = await io.ask(text, rules);
    io.check();
    s.used += estimate(answer);
    return answer.trim();
  }
  const option = s.limits.optimize;
  if (option !== undefined) {
    if (!option) throw Error("Invalid optimization settings.");
    optimization(s);
    s.chart = {
      kind: "line",
      x: option.joint ? "Evaluation" : "θ",
      y: "score",
      direction: option.direction,
    };
  }
  if (!s.reporting) s.reason = "Round limit";
  for (let i = s.trials.length + 1; !s.reporting && i <= s.limits.rounds; i++) {
    io.show(s, "Research · " + i + "/" + s.limits.rounds + " · Planning");
    const state = optimization(s);
    if (state?.reason) {
      s.reason = state.reason;
      break;
    }
    const answer = state?.body
      ? ""
      : await turn(
          prompt,
          option ? guidance + "\n" + instructions(option) : guidance,
        );
    if (answer === undefined || s.used >= s.limits.tokens) {
      s.reason = "Estimated token limit";
      break;
    }
    if (/^STOP\b/i.test(answer)) {
      s.reason = answer.slice(4, 500).trim() || "Agent stopped";
      break;
    }
    const joint = option?.joint;
    let vectors: number[][] | undefined;
    if (joint) {
      if (joint.method === "cobyla") {
        if (!io.cobyla) throw Error("COBYLA needs the workspace service.");
        vectors = await io.cobyla(s);
        io.check();
      } else vectors = candidates(s, joint);
      if (!vectors.length) {
        s.reason =
          joint.method === "cobyla"
            ? "COBYLA converged"
            : "Parameter precision limit";
        break;
      }
    }
    const t: Trial = { plan: "", code: "", points: [] };
    s.trials.push(t);
    try {
      if (state) {
        const proposalBody = state.body
          ? {
              code: state.body,
              plan: joint
                ? joint.method + " · " + vectors!.length + " evaluations"
                : "Refine around θ = " + state.best!.x,
            }
          : proposal(answer);
        t.plan = proposalBody.plan;
        t.vectors = vectors;
        t.grid = vectors
          ? vectors.map((_, i) => state.count + i + 1)
          : state.grid;
        t.body = proposalBody.code;
        t.code =
          joint && vectors
            ? jointProgram(joint, t.body, t.grid, vectors)
            : sweep(t.body, state.grid);
      } else Object.assign(t, proposal(answer));
    } catch (e) {
      t.error = (e as Error).message;
    }
    if (t.code) {
      io.show(s, "Research · " + i + "/" + s.limits.rounds + " · Simulating");
      const source = researchSource(t.code);
      const run = await io.run(source, "Research · " + s.group + " · R" + i);
      io.check();
      if (run.source !== source) throw Error("Research source changed.");
      t.id = run.id;
      if (run.status === "cancelled") throw Error("Python run cancelled.");
      try {
        t.points = collect(run);
        validateSweep(t);
      } catch (e) {
        t.error = (e as Error).message;
      }
    }
    const stop = optimization(s)?.reason;
    if (stop) s.reason = stop;
    prompt = feedback(t);
    io.checkpoint?.();
    if (stop) break;
  }
  if (s.trials.some((t) => t.points.length)) {
    const end = optimization(s);
    if (end?.reason) s.reason = end.reason;
    s.reporting = true;
    io.checkpoint?.();
    io.show(s, "Research · Writing report");
    const answer = await turn(
      "Summarize this study. " +
        JSON.stringify({
          stop: s.reason,
          optimization: option ? optimizationSummary(s) : undefined,
          results: s.trials.map(({ points, error, vectors }) => ({
            points,
            error,
            vectors,
          })),
        }),
      "No tools. In the original language write a short research report with methods, numerical comparisons, limitations and conclusion. Use successful data only. Distinguish readout flips from gate noise. No claims of global optimality. Explain numerical trends, best tested settings when an objective exists and possible anomalies without claiming significance. End with one line CHART followed by a JSON object with kind (line for convergence/noise, bar for distributions or heatmap for a parameter grid), short x and y axis names and optional direction (min or max only for a known optimization objective).",
    );
    if (answer) {
      const marker = answer.match(/^CHART[ :]+(\{.*\})\s*$/m);
      s.analysis = answer.replace(/^CHART[ :]+\{.*\}\s*$/m, "").trim();
      if (marker && !option)
        try {
          const { kind, x, y, direction } = JSON.parse(marker[1]);
          if (
            ["line", "bar", "heatmap"].includes(kind) &&
            [x, y].every(
              (v) => typeof v === "string" && v.trim() && v.length <= 48,
            )
          )
            s.chart = {
              kind,
              x,
              y,
              ...(["min", "max"].includes(direction) ? { direction } : {}),
            };
        } catch {
          /* Keep the narrative and fall back to measured data. */
        }
    } else s.reason += " · No budget for narrative";
  }
  io.check();
  io.show(
    s,
    s.trials.some((t) => t.points.length)
      ? "Research complete"
      : "No successful run",
  );
}
const esc = (v: unknown) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export function reportHTML(s: Study) {
  return `<!doctype html><meta charset="utf-8"><title>FlagQAI · ${esc(s.group)}</title><style>body{max-width:850px;margin:6vh auto;padding:0 5%;font:16px/1.6 system-ui;color:#192b45}small{color:#536988}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f2f6fa;padding:16px}table{width:100%;font-variant-numeric:tabular-nums;text-align:left}td{border-bottom:1px solid #eee}i{display:block;height:8px;background:#1675ca;border-radius:4px}section{border-top:1px solid #ddd;padding:16px 0}article{white-space:pre-wrap}</style>
 <small>FlagQAI / RESEARCH · ${esc(s.group)} · ~${s.used} tokens · ${s.trials.length}/${s.limits.rounds} rounds · ${s.limits.minutes} min limit</small>
 ${s.link ? `<p>${esc(s.link.mode)} · Source ${esc(s.link.group)} · ${esc(s.link.goal)}</p>` : ""}
 <h1>${esc(s.goal)}</h1><article>${esc(s.analysis || "")}</article><p>Stop · ${esc(s.reason)}</p>
 ${s.trials
   .map(
     (
       t,
       i,
     ) => `<section><small>RUN ${i + 1} · ${esc(t.id || "")}</small><h2>${esc(t.plan)}</h2>${esc(t.error || "")}
 ${[...new Set(t.points.map((p) => p.metric))]
   .map((m) => {
     const pts = t.points.filter((p) => p.metric === m),
       max = Math.max(...pts.map((p) => Math.abs(p.y))) || 1;
     return `<h3>${esc(m)}</h3><table><tr><th>x</th><th>y</th><th style="width:45%">|y|</th></tr>${pts.map((p) => `<tr><td>${p.x}</td><td>${p.y}</td><td><i style="width:${(100 * Math.abs(p.y)) / max}%"></i></td></tr>`).join("")}</table>`;
   })
   .join(
     "",
   )}<details><summary>Python</summary><pre>${esc(t.code ? researchSource(t.code) : "")}</pre></details></section>`,
   )
   .join("")}`;
}

export function recordedStudy(run: PythonRun) {
  if (
    run.status !== "completed" ||
    !run.source.startsWith("# FlagQAI Research v1\n")
  )
    return;
  try {
    const code = JSON.parse(
      run.source.split("\n")[2].slice("source = ".length),
    );
    if (typeof code === "string" && researchSource(code) === run.source)
      return { code, points: collect(run) };
  } catch {
    return;
  }
}
