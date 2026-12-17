import { qpuTechnologies } from "../state/qpu-hardware";
import { useEffect, useState } from "react";
import { quantumAPI } from "../api/quantum-workspace";
import {
  computeBackendLabel,
  isComputeHealth,
  type ComputeHealth,
} from "../state/compute-backend";

export function useComputeBackend() {
  const [info, setInfo] = useState<ComputeHealth | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const [targetPreview, setTargetPreview] = useState("simulator");
  const [technology, setTechnology] = useState(
    () => qpuTechnologies.find((t) => t.id === "superconducting")!,
  );
  const [vendor, setVendor] = useState(
    () => technology.vendors.find((v) => v.id === "quafu")!,
  );
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
    setChecking(true);
    setError("");
    void quantumAPI
      .health()
      .then((data) => {
        if (!live) return;
        if (!isComputeHealth(data))
          throw new Error("The service returned incomplete backend details.");
        setInfo(data);
      })
      .catch((problem) => {
        if (live)
          setError(
            problem instanceof Error
              ? problem.message
              : "Could not read backend details.",
          );
      })
      .finally(() => {
        if (live) setChecking(false);
      });
    return () => {
      live = false;
    };
  }, [revision]);
  return {
    info,
    hardware: { technology, vendor, setTechnology, setVendor },
    targetPreview,
    setTargetPreview,
    runBlockedReason:
      targetPreview === "hardware"
        ? "Use the QUAFU review for hardware. Select Simulator to run locally or over SSH."
        : info?.execution?.stale
          ? "Compute environment changed. Check capabilities and apply an execution profile before running."
          : "",
    checking,
    error,
    label: info
      ? computeBackendLabel(info)
      : checking
        ? "Checking backend…"
        : "Backend details unavailable",
    refresh: () => setRevision((value) => value + 1),
  };
}
