import { matchesStudioOutput } from "../state/studio-output";
import { useEffect, useRef, useState } from "react";
import type { PythonWorkspace } from "./usePythonWorkspace";
import type {
  ProgramSnapshot,
  WorkspaceState,
} from "../contracts/quantum-workspace";
import type { Studio } from "./useSynthesisStudio";
import {
  synthesisInput,
  type SynthesisSettings,
} from "../state/synthesis-recipe";
import { placementReport, type Chip } from "../state/synthesis-chip";
import { routingMap } from "../state/synthesis-hardware";
import { noiseReport } from "../state/synthesis-noise";
import { variants } from "../state/synthesis-explore";
import { pythonActivityUpdating } from "../state/python-activity";

export type Trial = {
  id: number;
  settings: SynthesisSettings;
  source: string;
  outputFile?: string;
  cost?: number;
  swaps?: number;
  noise?: ReturnType<typeof noiseReport>;
  program?: ProgramSnapshot;
  error?: string;
  runId?: string;
};
export function useExploration(
  studio: Studio,
  state: WorkspaceState,
  py: PythonWorkspace,
  blocked: boolean,
) {
  const { settings, input, draft } = studio;
  const [both, setBoth] = useState(false);
  const [batch, setBatch] = useState<{
    key: string;
    rows: Trial[];
    index: number;
  }>();
  const submitting = useRef(false);
  const [finishing, setFinishing] = useState(false);
  const [devices, setDevices] = useState<Chip[]>([]);
  const targets = settings.chip
    ? [
        settings.chip,
        ...devices.filter(
          (c) => JSON.stringify(c) !== JSON.stringify(settings.chip),
        ),
      ]
    : [];
  const preview: Trial[] = (
    targets.length
      ? targets.flatMap((chip) => variants({ ...settings, chip }, both))
      : variants(settings, both)
  ).map((s, i) => ({
    settings: s,
    id: i + 1,
    source: "",
  }));
  const key = JSON.stringify([
    draft?.id,
    input.body,
    settings.input,
    settings.input === "polynomial" ? [settings.x, settings.y] : settings.size,
    targets.map((c) => JSON.stringify(c)).sort(),
    !!settings.calibration,
    settings.width,
    settings.depth,
    settings.fabric,
    settings.fabric === "custom" ? settings.edges : null,
    settings.native,
    both ? null : settings.basis,
  ]);
  const rows = batch?.key === key ? batch.rows : [];
  const active = rows[batch?.index ?? -1];
  const stop = () => setBatch((b) => b && { ...b, index: -1 });
  const start = () => {
    if (blocked || active || submitting.current) return;
    setDevices(targets);
    setFinishing(false);
    setBatch({
      key,
      rows: preview.map((r) => {
        const { source, outputFile } = synthesisInput(state, r.settings, draft);
        return { ...r, source, outputFile };
      }),
      index: 0,
    });
  };
  useEffect(() => {
    if (!batch || batch.index < 0) return;
    if (!active) {
      stop();
      return;
    }
    const update = (
      patch: Partial<Trial>,
      next = finishing ? -1 : batch.index + 1,
    ) => {
      setBatch((b) =>
        b !== batch
          ? b
          : {
              ...batch,
              index: next,
              rows: rows.map((r) => (r === active ? { ...r, ...patch } : r)),
            },
      );
    };
    if (!active.runId) {
      if (submitting.current || blocked) return;
      submitting.current = true;
      void py
        .synthesize({ source: active.source, name: input.name })
        .then((run) => {
          if (run) update({ runId: run.id }, batch.index);
          else update({ error: "Submission failed" }, -1);
        })
        .catch((e) => update({ error: String(e) }, -1))
        .finally(() => {
          submitting.current = false;
        });
      return;
    }
    if (py.selectedRunId !== active.runId) {
      update({ error: "Run selection changed" }, -1);
      return;
    }
    const run = py.run;
    if (py.updatesInterrupted) {
      update({ error: py.error }, -1);
      return;
    }
    if (!run || run.id !== active.runId || pythonActivityUpdating(run)) return;
    if (run.status !== "completed") {
      update(
        { error: run.error || run.status },
        finishing || run.status === "cancelled" ? -1 : batch.index + 1,
      );
      return;
    }
    const program = state.programs.find(
      (p) =>
        p.origin?.run_id === run.id &&
        p.origin.source === active.source &&
        matchesStudioOutput(p, active.outputFile),
    );
    if (program) {
      if (active.settings.chip) {
        const placement = placementReport(
          active.settings.chip,
          program.compiled.qubits,
          run.logs,
        );
        const map =
          placement &&
          routingMap(program.compiled, active.settings, placement.sites);
        if (!placement || !map?.layout)
          update({ error: "Missing placement or incomplete routing evidence" });
        else update({ program, cost: placement.score, swaps: map.swaps });
        return;
      }
      const noise = active.settings.calibration
        ? noiseReport(run.logs)
        : undefined;
      if (active.settings.calibration && !noise)
        update({ error: "Missing noise report" });
      else update({ program, noise });
      return;
    }
    if (
      run.experiments?.some(
        (e) => !py.previews[e.id] || py.previews[e.id].status === "loading",
      )
    )
      return;
    update({
      error:
        run.collection_errors?.[0]?.message ||
        Object.values(py.previews).find((p) => p.error)?.error ||
        "No circuit saved",
    });
  }, [batch, active, finishing, py, blocked, state.programs, input.name]);
  return {
    both,
    setBoth,
    targets,
    setDevices,
    start,
    stop,
    rows,
    active,
    preview,
    finishing,
    finish: () => setFinishing(true),
  };
}
