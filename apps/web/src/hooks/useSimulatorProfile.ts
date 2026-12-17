import { useEffect, useRef, useState } from "react";
import { quantumAPI } from "../api/quantum-workspace";
import {
  defaultExecutionProfile,
  type ExecutionProfile,
  type ExecutionSelection,
} from "../state/execution-profile";

// The host permits only one probe at a time. Reuse it across panel remounts.
const probes = new Map<number, Promise<ExecutionSelection>>();
function discover(revision: number) {
  const existing = probes.get(revision);
  if (existing) return existing;
  const probe = quantumAPI
    .checkExecutionCapabilities()
    .finally(() => probes.delete(revision));
  probes.set(revision, probe);
  return probe;
}

export function useSimulatorProfile(
  mode: "simulator" | "hardware" | "off",
  refresh: () => void,
) {
  const enabled = mode === "simulator";
  const [selection, setSelection] = useState<ExecutionSelection>();
  const [draft, setDraft] = useState(defaultExecutionProfile);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  async function load(force = false, probe = enabled) {
    const id = ++generation.current;
    setError("");
    setChecking(true);
    try {
      let value = await quantumAPI.executionProfile();
      if (id !== generation.current) return;
      if (probe && (force || !value.capabilities))
        value = await discover(value.environment_revision);
      if (id !== generation.current) return;
      setSelection(value);
      setDraft(value.profile);
    } catch (e) {
      if (id === generation.current)
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (id === generation.current) setChecking(false);
    }
  }
  useEffect(() => {
    const reload = () => {
      setSelection(undefined);
      if (mode !== "off") void load(false, enabled);
    };
    reload();
    window.addEventListener("fq-compute-environment-changed", reload);
    return () => {
      generation.current++;
      window.removeEventListener("fq-compute-environment-changed", reload);
    };
  }, [mode]);
  const report = selection?.capabilities;
  const device = report?.devices.find((d) => d.id === draft.device);
  const available = !!device?.methods.some(
    (m) => m.id === draft.method && m.available,
  );
  function edit(change: Partial<ExecutionProfile>) {
    setDraft((old) => ({ ...old, ...change }));
  }
  // Apply at the explicit run boundary, never just because the panel was opened.
  async function prepare() {
    if (!selection || checking || error || !available)
      throw Error("Check simulator availability before running.");
    const id = generation.current;
    try {
      const current = await quantumAPI.executionProfile();
      if (
        current.environment_revision !== selection.environment_revision ||
        current.revision !== selection.revision ||
        id !== generation.current
      )
        throw Error(
          "Compute settings changed. Refresh and review the selection.",
        );
      if (
        current.stale ||
        !current.revision ||
        current.profile.device !== draft.device ||
        current.profile.method !== draft.method
      ) {
        const value = await quantumAPI.activateExecutionProfile({
          profile: draft,
          expected_revision: selection.revision,
          environment_revision: selection.environment_revision,
        });
        if (id !== generation.current)
          throw Error("Run cancelled after the configuration changed.");
        setSelection(value);
        refresh();
      }
    } catch (e) {
      if (id === generation.current)
        setError(e instanceof Error ? e.message : String(e));
      throw e;
    }
  }
  return {
    selection,
    draft,
    device,
    edit,
    checking,
    error,
    available,
    prepare,
    retry: () => void load(true, true),
  };
}
