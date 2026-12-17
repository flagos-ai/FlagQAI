import type { useSimulatorProfile } from "../hooks/useSimulatorProfile";
import { useState } from "react";
import {
  qpuTechnologies,
  quantumControlSystems,
  hardwareAdapterStatus,
} from "../state/qpu-hardware";

import {
  executionDeviceChoices,
  qpuProviderChoices,
  separateExecutionWorkflows,
  executionMethodLabel,
} from "../state/execution-profile";

import type { useComputeBackend } from "../hooks/useComputeBackend";

export function ExecutionConfiguration({
  hardware,
  profile,
  target,
  busy,
  transport,
}: {
  hardware: ReturnType<typeof useComputeBackend>["hardware"];
  profile: ReturnType<typeof useSimulatorProfile>;
  target: string;
  busy: boolean;
  transport?: string;
}) {
  const { selection, draft, device, edit, error, checking, available, retry } =
    profile;
  const report = selection?.capabilities;
  const providers = qpuProviderChoices(report);
  const { vendor, setTechnology, setVendor } = hardware;
  const [hardwareExpanded, setHardwareExpanded] = useState(() => {
    try {
      return localStorage.getItem("fq-execution-hardware-details-v1") === "on";
    } catch {
      return false;
    }
  });

  return (
    <section
      className="fq-execution-profile"
      aria-label="Execution target and simulator settings"
    >
      {target === "hardware" ? (
        <div className="fq-execution-unavailable">
          <fieldset>
            <label>
              Provider
              <select
                aria-label="Hardware vendor / platform"
                value={vendor.id}
                onChange={(e) => {
                  const next = qpuTechnologies.find((t) =>
                    t.vendors.some((v) => v.id === e.target.value),
                  )!;
                  setTechnology(next);
                  setVendor(next.vendors.find((v) => v.id === e.target.value)!);
                }}
              >
                {qpuTechnologies.map((t) => (
                  <optgroup key={t.id} label={t.label}>
                    {t.vendors.map((v) => (
                      <option value={v.id} key={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            {vendor.id !== "quafu" && (
              <label>
                Device
                <select aria-label="Real QPU device" disabled value="">
                  <option value="">No connected device</option>
                </select>
              </label>
            )}
          </fieldset>

          {vendor.accessChannel && (
            <p className="fq-qpu-channel">
              via {vendor.accessChannel} · Ising / QUBO
            </p>
          )}
          <details className="fq-execution-more" open={hardwareExpanded}>
            <summary
              onClick={(event) => {
                event.preventDefault();
                const open = !hardwareExpanded;
                setHardwareExpanded(open);
                try {
                  localStorage.setItem(
                    "fq-execution-hardware-details-v1",
                    open ? "on" : "off",
                  );
                } catch {
                  /* Keep disclosure usable without storage. */
                }
              }}
            >
              Connection and capabilities
            </summary>
            <div className="fq-execution-detail-group">
              <h4>Selected platform</h4>
              <p>{vendor.workload}</p>
              <dl className="fq-qpu-status" aria-label="QPU connection status">
                {vendor.accessChannel && (
                  <div>
                    <dt>Access channel</dt>
                    <dd>{vendor.accessChannel}</dd>
                  </div>
                )}
                <div>
                  <dt>SDK adapter</dt>
                  <dd>{hardwareAdapterStatus(vendor, report)}</dd>
                </div>
                <div>
                  <dt>Submission</dt>
                  <dd>
                    {vendor.id === "quafu"
                      ? "Use the QUAFU review above"
                      : "Unavailable until a hardware connection and device are verified"}
                  </dd>
                </div>
              </dl>
              {vendor.id !== "quafu" && (
                <p>
                  Configure a server-side provider connection and credentials to
                  discover real devices. Device capacity, topology, native
                  gates, calibration, queue and cost are not yet known.
                </p>
              )}
              <div className="fq-execution-profile-actions">
                <button disabled={busy || checking} onClick={retry}>
                  {checking ? "Checking…" : "Check SDK adapters"}
                </button>
              </div>
              <p>
                This checks local SDK modules and small simulator probes. It
                does not connect to a QPU service or submit a hardware job.
              </p>
            </div>
            <div className="fq-execution-detail-group">
              <h4>Access channels</h4>
              <dl className="fq-qpu-status">
                {providers.map((value) => (
                  <div key={value.id}>
                    <dt>{value.label}</dt>
                    <dd>
                      {value.adapter_status === "module_present"
                        ? "Module installed"
                        : value.adapter_status === "not_found"
                          ? "Not found"
                          : "Not checked"}
                    </dd>
                  </div>
                ))}
              </dl>
              <p>
                Braket and Azure are cloud access channels; HTTP is a transport
                adapter. Installed modules do not confirm access to the selected
                device.
              </p>
              <p>
                QBOSON connects through Kaiwu for Ising / QUBO optimization and
                sampling. Gate circuits, analog programs and Ising tasks require
                different adapters; an arbitrary gate circuit cannot run through
                Kaiwu here.
              </p>
            </div>
            <div className="fq-execution-detail-group">
              <h4>Quantum control systems</h4>
              {quantumControlSystems.map((value) => (
                <p key={value.id}>
                  <strong>{value.label}</strong> · not connected
                </p>
              ))}
              <p>
                Control systems operate compatible hardware; they are not a QPU
                technology or a runnable device.
              </p>
            </div>
            <div className="fq-execution-detail-group">
              <h4>Local / SSH compute environment</h4>
              <p>
                This compute environment runs SDK checks and simulator tasks. It
                is separate from the selected QPU platform. Catalog entries and
                provider simulators do not establish a real hardware connection.
              </p>
            </div>
          </details>
        </div>
      ) : (
        <>
          <fieldset
            disabled={busy || checking || !selection}
            aria-label="Next execution settings"
          >
            <legend>Configure next run</legend>
            <label>
              Compute
              <select
                aria-label="Compute device"
                value={draft.device}
                onChange={(event) => {
                  const id = event.target.value;
                  const next = report?.devices.find((d) => d.id === id);
                  const method =
                    next?.methods.find(
                      (m) => m.id === draft.method && m.available,
                    ) ?? next?.methods.find((m) => m.available);
                  if (method) edit({ device: id, method: method.id });
                }}
              >
                {executionDeviceChoices(report, draft.device).map((value) => (
                  <option
                    key={value.id}
                    value={value.id}
                    disabled={value.disabled}
                  >
                    {value.disabled
                      ? value.label
                      : (value.id === "cpu" ? "PyTorch CPU" : value.label) +
                        (transport ? " · " + transport : "")}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Simulation method
              <select
                aria-label="Simulation method"
                value={draft.method}
                onChange={(event) => edit({ method: event.target.value })}
              >
                {!device?.methods.some(
                  (value) => value.id === draft.method,
                ) && (
                  <option value={draft.method}>
                    {executionMethodLabel(draft.method).split(" · ")[0]}
                  </option>
                )}
                {device?.methods.map((value) => (
                  <option
                    key={value.id}
                    value={value.id}
                    disabled={!value.available}
                  >
                    {executionMethodLabel(value.id).split(" · ")[0]}
                    {!value.available ? " · unavailable" : ""}
                  </option>
                ))}
                {separateExecutionWorkflows.map((value) => (
                  <option key={value.id} value={value.id} disabled>
                    {value.label} · separate task workflow
                  </option>
                ))}
              </select>
            </label>
          </fieldset>
          {checking ? (
            <p role="status">Checking simulator…</p>
          ) : !error && !available ? (
            <p role="alert">
              Choose an available device and method.{" "}
              <button onClick={retry}>Retry</button>
            </p>
          ) : null}
        </>
      )}
      {error && (
        <p role="alert">
          {error} <button onClick={retry}>Retry</button>
        </p>
      )}
    </section>
  );
}

export function SimulatorCapabilities({
  profile,
}: {
  profile: ReturnType<typeof useSimulatorProfile>;
}) {
  const { device, selection } = profile;
  const report = selection?.capabilities;
  return (
    <>
      <div className="fq-execution-detail-group">
        <h4>Execution scale</h4>
        <p>Single node · single device</p>
        <p>
          Multi-device and multi-node execution require dedicated launchers and
          allocated resources.
        </p>
      </div>
      <div className="fq-execution-detail-group">
        <h4>GPU and AI chips</h4>
        {report?.device_families
          ?.filter((value) => value.status !== "detected")
          .map((value) => (
            <p key={value.id}>
              <strong>{value.label}</strong>
              <br />
              {value.reason}
            </p>
          ))}
        <p>
          Select a local or SSH environment with the matching runtime, then
          check its devices. CPU, GPU and AI chips are simulator compute
          platforms.
        </p>
      </div>
      <div className="fq-execution-detail-group">
        <h4>Other task workflows</h4>
        <div className="fq-execution-workflows">
          {separateExecutionWorkflows.map((value) => (
            <div key={value.id}>
              <strong>{value.label}</strong>
              <small>{value.reason}</small>
            </div>
          ))}
        </div>
        {device?.methods
          .filter((value) => !value.available)
          .map((value) => (
            <p key={value.id}>
              <strong>{value.label}</strong>
              <br />
              {value.reason}
            </p>
          ))}
      </div>
      <div className="fq-execution-detail-group">
        <h4>Environment and limits</h4>
        {report && (
          <p>FlagQuantum {report.sdk_version} · PyTorch · complex64</p>
        )}
        <p>
          These settings control Web circuit tasks. Python code retains its
          explicit ExecutionOptions.
        </p>
      </div>
    </>
  );
}
