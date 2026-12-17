import { noiseScript } from "./synthesis-noise.ts";
import { placementScript, type Chip } from "./synthesis-chip.ts";
import { hardwareArgs } from "./synthesis-hardware.ts";
import { synthesisExamples } from "./synthesis-catalog";
import { detectedPythonStyle } from "./python-style";
import type { WorkspaceState } from "../contracts/quantum-workspace";

export const recipes = {
  qft: {
    name: "Quantum Fourier transform",
    body: `from flagquantum.synth import Output, QArray, QBit, allocate, qft, qfunc


@qfunc
def main(x: Output[QArray[QBit]]) -> None:
    allocate(SIZE, x)
    qft(x)
`,
  },
  polynomial: {
    name: "Polynomial · x² + y",
    body: `def main(x: int, y: int) -> int:
    square = x * x
    return square + y
`,
  },
  ghz: {
    name: "GHZ state",
    body: `from flagquantum.synth import Output, QNum, prepare_ghz_state, qfunc


@qfunc
def main(x: Output[QNum]) -> None:
    prepare_ghz_state(SIZE, x)
`,
  },
};
export type Recipe = keyof typeof recipes;
export type SynthesisSettings = {
  input: "editor" | Recipe;
  size: number;
  objective: "width" | "depth";
  line: boolean;
  chip?: Chip;
  fixedLayout?: boolean;
  calibration?: {
    line: boolean;
    fabric?: "ring" | "grid" | "custom";
    width: number;
  };
  fabric?: "ring" | "grid" | "custom";
  edges?: string;
  native?: string;
  width: number;
  depth: string;
  basis: boolean;
  x: number;
  y: number;
};

const qftExample = synthesisExamples.find(
  (item) => item.id === "functions/qft",
)?.source;
export function initialSettings(state: WorkspaceState): SynthesisSettings {
  return {
    input:
      state.language !== "python" ||
      (state.source !== qftExample &&
        detectedPythonStyle(state.source) === "synthesis")
        ? "editor"
        : "qft",
    size: 4,
    objective: "width",
    line: false,
    width: 16,
    depth: "",
    basis: false,
    x: 1,
    y: 2,
  };
}

export function synthesisInput(
  state: WorkspaceState,
  settings: SynthesisSettings,
  draft?: { name: string; body: string },
) {
  if (settings.input === "editor")
    return {
      name: state.name,
      source: state.source,
      python: state.language === "python",
      highLevel:
        state.language === "python" &&
        detectedPythonStyle(state.source) === "synthesis",
      recipe: false,
      body: "",
    };
  const { input, size, line, objective, width, depth, basis, x, y } = settings;
  const args = hardwareArgs(settings);
  const { name, body } = draft ?? recipes[input];
  const arithmetic = input === "polynomial";
  const filename = [
    arithmetic ? input : `${input}-${size}q`,
    objective,
    settings.chip
      ? settings.fixedLayout
        ? "fixed"
        : "auto"
      : line
        ? (settings.fabric ?? "line")
        : "free",
  ].join("-");
  // The native state-preparation frontend requires a literal width.
  const definition =
    input === "ghz"
      ? body.replace(
          /^(\s*prepare_ghz_state\(\s*)SIZE(?=\s*,)/gm,
          (_, prefix) => prefix + size,
        )
      : body;
  const preamble = `import flagquantum as fq
from flagquantum import synth
${arithmetic ? "" : "SIZE = " + size + "\n"}
`;
  const call = `synth.synthesize(
    main,${
      arithmetic
        ? `
    inputs={"x": synth.UInt(${x}), "y": synth.UInt(${y})},
    input_state=synth.InputState.uniform(),`
        : ""
    }
    objective="${objective}",
    topology=${settings.chip ? "_links" : args.topology},
    max_qubits=${Math.min(width, settings.chip?.readout.length ?? width)},${depth ? "\n    max_depth=" + Number(depth) + "," : ""}${args.basis}
)`;
  const outputFile = filename + ".fqx";
  const source = `${preamble}${definition}

${settings.chip ? placementScript(settings.chip, !settings.fixedLayout, call) : "program = " + call}
print(program.report["resources"])
${settings.calibration ? noiseScript : ""}fq.save("${outputFile}", program.execution)
`;
  return {
    name,
    body,
    source,
    outputFile,
    bodyOffset: preamble.split("\n").length - 1,
    python: true,
    highLevel: true,
    recipe: true,
  };
}
