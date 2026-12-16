import { parseChip } from "./synthesis-chip.ts";
import { parseHardware } from "./synthesis-hardware.ts";
import type {
  ProgramSnapshot,
  CompiledProgram,
} from "../contracts/quantum-workspace";
import type { SynthesisSettings } from "./synthesis-recipe";
import { synthesisLinks, gateResources } from "./synthesis-links.ts";

export type Plan = { program: ProgramSnapshot; settings: SynthesisSettings };

// Only accept the studio's exact generated script. Rebuilding the whole
// source also checks the model body, register sizes, input state and wrapper.
export function savedPlans(
  programs: ProgramSnapshot[],
  current: SynthesisSettings,
  build: (s: SynthesisSettings) => string,
) {
  const seen = new Set<string>();
  const plans: Plan[] = [];
  for (const program of programs) {
    const origin = program.origin;
    if (
      !origin ||
      origin.language !== "python" ||
      origin.project ||
      seen.has(origin.source)
    )
      continue;
    if (current.chip) {
      // Extract only the device data. The exact rebuild below verifies the full script.
      const embedded = origin.source.match(/\n_device = json\.loads\((.*)\)\n/);
      if (!embedded) continue;
      let chip;
      try {
        chip = parseChip(JSON.parse(JSON.parse(embedded[1])).chip);
      } catch {
        continue;
      }

      for (const fixedLayout of [true, false])
        for (const basis of [true, false])
          for (const objective of ["width", "depth"] as const) {
            const settings = {
              ...current,
              chip,
              fixedLayout,
              basis,
              objective,
            };
            if (build(settings) === origin.source) {
              seen.add(origin.source);
              plans.push({ program, settings });
            }
          }
      continue;
    }
    const tail = origin.source.slice(
      origin.source.lastIndexOf("\nprogram = synth.synthesize("),
    );
    const m = tail.match(
      /\n    objective="(width|depth)",\n    topology=(None|"line"|"grid"|"ring"|\([(), 0-9]+\)),\n    max_qubits=(\d+),(?:\n    max_depth=(\d+),)?/,
    );
    if (!m) continue;
    const { fabric, edges, native, ...inputs } = current;
    const settings: SynthesisSettings = {
      ...inputs,
      objective: m[1] === "width" ? "width" : "depth",
      ...parseHardware(m[2], tail),
      width: Number(m[3]),
      depth: m[4] ?? "",
    };
    if (build(settings) !== origin.source) continue;
    seen.add(origin.source);
    plans.push({ program, settings });
  }
  return plans;
}

export function planMetrics(c: CompiledProgram) {
  const costs = gateResources(c.instructions);
  return {
    qubits: c.qubits,
    depth: c.depth,
    gates: costs.count,
    pairs: costs.pairs,
    routing: c.synthesis_logical || costs.routing ? costs.routing : null,
  };
}

function modules(compiled: CompiledProgram, body: string, offset: number) {
  const { operations } = synthesisLinks(compiled, body, offset);
  const occurrences = new Map<string, number>();
  return new Map(
    operations.map((op) => {
      const s = op.site;
      // Local node IDs are assigned anew by each compiler run.
      const site = JSON.stringify([
        op.line,
        s.column,
        s.operation ?? s.label,
        s.action,
      ]);
      const n = occurrences.get(site) ?? 0;
      occurrences.set(site, n + 1);
      const gates = [...op.gates].map((i) => compiled.instructions[i]);
      const signature = JSON.stringify(
        gates.map((g) => [
          g.name,
          g.wires,
          Object.entries(g.params ?? {}).sort(([a], [b]) => a.localeCompare(b)),
          g.generated,
        ]),
      );
      return [
        site + ":" + n,
        { op, signature, ...gateResources(gates) },
      ] as const;
    }),
  );
}

export function compareModules(
  a: CompiledProgram,
  b: CompiledProgram,
  body: string,
  offset: number,
) {
  const left = modules(a, body, offset),
    right = modules(b, body, offset);
  if (!left.size || !right.size) return [];
  return [...new Set([...left.keys(), ...right.keys()])].map((key) => {
    const before = left.get(key),
      after = right.get(key);
    return {
      key,
      before,
      after,
      changed: before?.signature !== after?.signature,
    };
  });
}
