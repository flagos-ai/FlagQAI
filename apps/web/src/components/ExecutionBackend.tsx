import { SimulatorCapabilities } from "./ExecutionConfiguration";
import type { useSimulatorProfile } from "../hooks/useSimulatorProfile";
import { useLocale } from "./Locale";
import type { useComputeBackend } from "../hooks/useComputeBackend";
import { computeBackendName, reportedLimit } from "../state/compute-backend";
import { UIIcon } from "./UIIcon";

export function ExecutionBackend({
  backend,
  profile,
}: {
  backend: ReturnType<typeof useComputeBackend>;
  profile: ReturnType<typeof useSimulatorProfile>;
}) {
  const { t: tr, chinese } = useLocale();
  const { info, checking, error } = backend;
  return (
    <section className="fq-execution-backend" aria-label="Compute backend">
      {error && (
        <p role="alert">
          {info
            ? "Could not refresh. Showing the last received details. "
            : "Could not read backend details. "}
          {error}
        </p>
      )}

      <details open={!info && !!error}>
        <summary>{chinese ? "设备信息" : "Device information"}</summary>
        <div className="fq-execution-backend-identity">
          <h3>
            {info
              ? computeBackendName(info)
              : checking
                ? "Checking backend…"
                : "Backend details unavailable"}
          </h3>
          {info && <span>{info.transport}</span>}
          <button
            className="fq-control-icon"
            aria-label="Refresh compute backend"
            title="Refresh backend details"
            disabled={checking}
            onClick={backend.refresh}
          >
            <UIIcon
              name="refresh"
              size={14}
              className={checking ? "fq-ui-busy" : ""}
            />
          </button>
        </div>
        {info && (
          <>
            <dl>
              <div>
                <dt>Backend</dt>
                <dd>{info.backend}</dd>
              </div>
              <div>
                <dt>{tr("Transport")}</dt>
                <dd>{info.transport}</dd>
              </div>
              <div>
                <dt>Max qubits</dt>
                <dd>{reportedLimit(info.max_qubits)}</dd>
              </div>
              <div>
                <dt>Max shots</dt>
                <dd>{reportedLimit(info.max_shots)}</dd>
              </div>
              {info.backend === "flagquantum_pytorch_cpu" && (
                <>
                  <div>
                    <dt>CPU threads / task</dt>
                    <dd>2</dd>
                  </div>
                  <div>
                    <dt>Active / waiting tasks</dt>
                    <dd>1 / 3</dd>
                  </div>
                  <div>
                    <dt>Process limit</dt>
                    <dd>90 seconds</dd>
                  </div>
                </>
              )}
            </dl>
            {info.execution && <SimulatorCapabilities profile={profile} />}
          </>
        )}
      </details>
    </section>
  );
}
