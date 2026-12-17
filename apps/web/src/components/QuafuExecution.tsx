import { JobSummary, LeadingState } from "./JobSummary";
import { ResultsStudio } from "./ResultsStudio";
import { probabilityPlot } from "../state/studio";
import { createPortal } from "react-dom";
import { request } from "../api/quafu";
import { useEffect, useState } from "react";
import { UIIcon } from "./UIIcon";
import { Credentials } from "./Credentials";
import { useLocale } from "./Locale";
import "./quafu.css";

type Account = { id: string; name: string; primary: boolean };
type Device = {
  name: string;
  online: boolean;
  qubits: number;
  queue: number | null;
};
type Quota = { used: number; limit: number; degraded: boolean };
type Receipt = { job: string; device: string; shots: number; digest: string };
type Connection = {
  owner: string;
  devices: Device[];
  quota: Quota | null;
  submitted?: boolean;
  jobs: Receipt[];
};
type Review = {
  owner: string;
  device: Device;
  quota: Quota;
  ticket: string;
  digest: string;
  shots: number;
};
type Result = {
  job: string;
  status: string;
  counts?: Record<string, number>;
  shots?: number;
};

export const bellSource =
  'OPENQASM 2.0;\ninclude "qelib1.inc";\n\nqreg q[2];\ncreg c[2];\nh q[0];\ncx q[0], q[1];\nmeasure q -> c;';

export function QuafuExecution({
  setWorking,
  qasm = "",
  historyHost,
}:
  | { historyHost: HTMLDivElement; qasm?: never; setWorking?: never }
  | {
      historyHost?: never;
      setWorking: (value: boolean) => void;
      qasm: string;
    }) {
  const { chinese } = useLocale();
  const t = (en: string, zh: string) => (chinese ? zh : en);
  const [accounts, setAccounts] = useState<Account[]>();
  const [account, select] = useState("");
  const [connected, connect] = useState<Connection>();
  const [device, pick] = useState("");
  const [shots, setShots] = useState(1024);
  const [reviewed, review] = useState<Review & { source: string }>();
  const plan = reviewed?.source === qasm ? reviewed : undefined;
  useEffect(() => {
    if (reviewed && reviewed.source !== qasm) review(undefined);
  }, [qasm, reviewed]);
  const [job, setJob] = useState("");
  const [result, show] = useState<Result>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [manage, settings] = useState(false);
  const errors: Record<string, string> = {
    sdk: t(
      "Install quafu-sdk 0.3.0 in the local workspace host.",
      "请在本地工作台环境安装 quafu-sdk 0.3.0。",
    ),
    credential: t(
      "Check the selected QUAFU API key.",
      "请检查所选 QUAFU API Key。",
    ),
    qasm: t(
      "Check OpenQASM 2.0, qubit capacity and measurements.",
      "请检查 OpenQASM 2.0 格式、芯片容量和测量操作。",
    ),
    device: t(
      "Chip unavailable. Reconnect to refresh.",
      "芯片不可用，请重新连接。",
    ),
    quota: t(
      "Hard quota exhausted or unknown. Submission blocked.",
      "硬额度不足或未知，已阻止提交。",
    ),
    changed: t(
      "Account or quota changed. Reconnect and review again.",
      "账号或额度已变化，请重新连接并核对。",
    ),
    expired: t(
      "Confirmation expired. Review again.",
      "确认已过期，请重新核对。",
    ),
    uncertain: t(
      "Submission unconfirmed. Check QUAFU before submitting again.",
      "提交状态未知，请先到 QUAFU 核实，避免重复提交。",
    ),
    unsaved: t(
      "Submitted. Copy the job ID because local history could not be saved.",
      "已提交，但本地记录保存失败，请复制任务编号。",
    ),
    result: t(
      "Cannot verify the result. Check QUAFU.",
      "无法核验结果，请到 QUAFU 查看。",
    ),
  };
  const selected = accounts?.find((a) => a.id === account);
  const chip = connected?.devices.find((d) => d.name === device);
  const allowance = plan?.quota ?? connected?.quota;
  const identity = { account, owner: connected?.owner };
  function reset(id: string) {
    select(id);
    connect(undefined);
    pick("");
    review(undefined);
    show(undefined);
    setJob("");
    fail("");
  }
  async function run(action: string) {
    if (busy || (historyHost && (action === "review" || action === "submit")))
      return;
    fail("");
    wait(true);
    setWorking?.(true);
    try {
      if (action === "accounts") {
        reset("");
        setAccounts(undefined);
        const data = await request<{ accounts: Account[] }>("accounts");
        setAccounts(data.accounts);
        select(
          data.accounts.find((a) => a.primary)?.id ??
            data.accounts[0]?.id ??
            "",
        );
      } else if (action === "connect") {
        reset(account);
        const data = await request<Connection>("connect", { account });
        connect(data);
        pick(data.devices.find((d) => d.online)?.name ?? "");
      } else if (action === "review") {
        review({
          ...(await request<Review>("review", {
            ...identity,
            device,
            shots,
            qasm,
          })),
          source: qasm,
        });
      } else if (action === "submit" && plan && connected) {
        review(undefined);
        show(undefined);
        setJob("");
        const data = await request<{ job: string; saved: boolean }>("submit", {
          ticket: plan.ticket,
        });
        setJob(data.job);
        show({ job: data.job, status: t("Submitted", "已提交") });
        if (!data.saved) fail(errors.unsaved);
        connect({
          ...connected,
          quota: null,
          submitted: true,
          jobs: [
            { job: data.job, device, shots, digest: plan.digest },
            ...connected.jobs,
          ].slice(0, 25),
        });
      } else if (action === "status") {
        show(undefined);
        show(await request<Result>("status", { ...identity, job }));
      }
    } catch (e) {
      const code = (e as Error).message;
      fail(
        errors[code] ??
          (action === "submit"
            ? errors.uncertain
            : action === "accounts"
              ? t("System keychain unavailable.", "系统钥匙串不可用。")
              : t(
                  "Check the local SDK, network, account and job ID.",
                  "请检查本地 SDK、网络、账号和任务编号。",
                )),
      );
    } finally {
      wait(false);
      setWorking?.(false);
    }
  }
  function close() {
    settings(false);
    void run("accounts");
  }
  const receipt = connected?.jobs.find((item) => item.job === result?.job);
  const lookup = connected && (
    <div className="fq-qpu-actions">
      {!historyHost && connected.jobs.length > 0 && (
        <select
          aria-label="QUAFU history"
          value={job}
          onChange={(e) => {
            setJob(e.target.value);
            show(undefined);
          }}
        >
          <option value="">{t("Recent jobs", "最近任务")}</option>
          {connected.jobs.map((j) => (
            <option key={j.job} value={j.job}>
              {j.device} · {j.shots} · {j.job}
            </option>
          ))}
        </select>
      )}
      <input
        aria-label="QUAFU job ID"
        placeholder="Job ID"
        value={job}
        onChange={(e) => {
          fail("");
          setJob(e.target.value.trim());
          show(undefined);
        }}
      />
      <button disabled={!job} onClick={() => run("status")}>
        {t("Check status & results", "查询状态和结果")}
      </button>
    </div>
  );
  const download = result?.counts && connected && (
    <a
      download={"quafu-" + job + ".json"}
      href={
        "data:application/json;charset=utf-8," +
        encodeURIComponent(
          JSON.stringify(
            {
              ...result,
              bit_order: "c0_rightmost",
              receipt,
            },
            null,
            2,
          ),
        )
      }
    >
      {t("Download JSON", "下载 JSON")}
    </a>
  );
  const controls = (
    <fieldset className="fq-quafu" disabled={busy}>
      {!plan && (
        <>
          <div className="fq-qpu-actions">
            <button
              className={!accounts ? "primary" : ""}
              onClick={() => run("accounts")}
            >
              {t("Load accounts", "加载账号")}
            </button>
            <button className="link" onClick={() => settings(true)}>
              {t("Manage credentials", "管理凭证")}
            </button>
          </div>
          {accounts &&
            (accounts.length ? (
              <>
                <label>
                  {t("Account", "账号")}
                  <select
                    value={account}
                    onChange={(e) => reset(e.target.value)}
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className={connected ? "" : "primary"}
                  onClick={() => run("connect")}
                >
                  {historyHost
                    ? t("Load QUAFU history", "加载 QUAFU 历史")
                    : t("Check devices & quota", "查询设备和额度")}
                </button>
              </>
            ) : (
              <p>
                {t(
                  "Save a QUAFU API key (qf_…) in System keychain.",
                  "请在系统钥匙串中保存 QUAFU API Key（qf_…）。",
                )}
              </p>
            ))}
        </>
      )}
      {historyHost && connected && (
        <>
          <small>
            {selected?.name} · {connected.owner}
          </small>
          {lookup}
          <div className="ex-list" role="group" aria-label="QUAFU history">
            {!connected.jobs.length && (
              <p>
                {t(
                  "No saved jobs for this account. Enter a job ID to look it up.",
                  "该账号暂无已保存的任务，可输入任务编号查询。",
                )}
              </p>
            )}
            {connected.jobs.map((receipt) => (
              <button
                key={receipt.job}
                aria-current={job === receipt.job}
                onClick={() => {
                  setJob(receipt.job);
                  show(undefined);
                  fail("");
                }}
              >
                <strong>
                  {receipt.device} · {receipt.shots.toLocaleString()} shots
                </strong>
                <small>{receipt.job}</small>
              </button>
            ))}
          </div>
        </>
      )}
      {!historyHost && connected && (
        <p>
          {selected?.name} · {connected.owner}
          <br />
          {allowance ? (
            <>
              {t("Daily tasks used / hard limit", "今日已用任务 / 硬上限")} ·{" "}
              {allowance.used} / {allowance.limit}
              {allowance.degraded && t(" · Reduced priority", " · 低优先级")}
              <br />
              {t("Remaining", "剩余额度")} · {allowance.limit - allowance.used}
            </>
          ) : connected.submitted ? (
            t(
              "Refresh devices and quota before another submission.",
              "再次提交前请刷新设备和额度。",
            )
          ) : (
            errors.quota
          )}
          {!connected.devices.length && (
            <>
              <br />
              {t(
                "No devices returned. You can still retrieve a job.",
                "未获取到芯片，仍可查询历史任务。",
              )}
            </>
          )}
        </p>
      )}
      {!historyHost && (
        <>
          <label>
            {t("Device", "设备")}
            <select
              aria-label="Real QPU device"
              disabled={!connected || !!plan}
              value={device}
              onChange={(e) => pick(e.target.value)}
            >
              <option value="" disabled>
                {connected
                  ? t("No online chip", "暂无在线芯片")
                  : t("Check devices first", "请先查询设备")}
              </option>
              {connected?.devices.map((d) => (
                <option value={d.name} key={d.name} disabled={!d.online}>
                  {d.name} · {d.qubits}q {!d.online && t("Offline", "离线")}
                </option>
              ))}
            </select>
          </label>
          {chip && (
            <p>
              {t("Queued", "排队任务")} · {(plan?.device ?? chip).queue ?? "—"}
            </p>
          )}
          <label>
            Shots
            <select
              disabled={!!plan}
              value={shots}
              onChange={(e) => setShots(Number(e.target.value))}
            >
              {Array.from({ length: 8 }, (_, i) => (
                <option key={i}>{(i + 1) * 1024}</option>
              ))}
            </select>
          </label>
          <div className="ex-review">
            {plan ? (
              <>
                <strong>
                  {selected?.name} · {plan.owner}
                </strong>
                <pre aria-label="Reviewed OpenQASM">{plan.source}</pre>
                <p className="fq-quafu-warning">
                  {t(
                    "Send this source to quafu.com.cn for compilation and hardware execution. Uses quota and may incur charges. Confirm within 3 minutes.",
                    "将以上源码发送至 quafu.com.cn 编译并执行真机任务。会消耗额度，可能产生费用。请在 3 分钟内确认。",
                  )}
                </p>
                <button
                  className="fq-quafu-confirm"
                  onClick={() => run("submit")}
                >
                  {t("Confirm submission", "确认提交")} · {plan.device.name} ·{" "}
                  {plan.shots}
                </button>
                <button onClick={() => review(undefined)}>
                  {t("Cancel", "取消")}
                </button>
              </>
            ) : (
              <div className="fq-qpu-actions">
                <p>
                  {!chip
                    ? t(
                        "Select an online device to continue.",
                        "选择在线设备后继续。",
                      )
                    : chip.name + " · " + shots + " shots"}
                </p>
                <button
                  className="primary"
                  disabled={
                    !chip ||
                    !qasm.trim() ||
                    !allowance ||
                    allowance.used >= allowance.limit
                  }
                  onClick={() => run("review")}
                >
                  {t("Review hardware job", "核对真机任务")}
                </button>
              </div>
            )}
          </div>
        </>
      )}{" "}
      {busy && <p role="status">{t("Working…", "处理中…")}</p>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
  return (
    <section
      aria-label="QUAFU"
      className={historyHost ? "fq-jobs-redesign" : undefined}
    >
      {historyHost ? createPortal(controls, historyHost) : controls}
      {historyHost && !connected && (
        <div className="fq-hardware-empty">
          <UIIcon name="circuit" size={28} />
          <h2>{t("QUAFU job history", "QUAFU 任务历史")}</h2>
          <p>
            {t(
              "Load accounts, then choose an account to retrieve up to 25 recent jobs saved on this workspace. You can also look up a job by ID.",
              "加载账号后，选择一个账号，查看本工作区最近保存的 25 条任务。也可以输入任务编号查询。",
            )}
          </p>
        </div>
      )}

      <fieldset className="ex-history" disabled={busy}>
        {connected && !plan && (
          <div className="fq-qpu-card fq-qpu-jobs">
            {!historyHost && (
              <>
                <h3>{t("Look up job", "查询任务")}</h3>
                {lookup}
              </>
            )}
            {historyHost && !result && (
              <div className="fq-hardware-empty">
                <h2>{t("Look up job", "查询任务")}</h2>
                <p>
                  {t(
                    "Choose a saved job or enter its ID, then check status and results.",
                    "选择历史任务或输入任务编号，再查询状态和结果。",
                  )}
                </p>
              </div>
            )}
            {result && (
              <>
                {historyHost ? (
                  <JobSummary
                    name={receipt?.device || t("Hardware job", "真机任务")}
                    status={result.status}
                    id={result.job}
                    source={"QUAFU · " + connected.owner}
                  >
                    {result.counts && (
                      <ResultsStudio
                        plot={probabilityPlot(
                          "QUAFU · " + result.job,
                          result.counts,
                        )}
                      />
                    )}
                    {download}
                  </JobSummary>
                ) : (
                  <p role="status">
                    {result.status} · {result.job}
                  </p>
                )}
                {result.counts && (
                  <>
                    {!historyHost && (
                      <strong>
                        {result.shots} shots · c0 {t("rightmost", "在最右侧")}
                      </strong>
                    )}
                    {historyHost && (
                      <>
                        <dl className="fq-job-metrics">
                          <div>
                            <dt>{t("Shots", "采样次数")}</dt>
                            <dd>{result.shots?.toLocaleString() ?? "—"}</dd>
                          </div>
                          <div>
                            <dt>{t("Observed states", "观测状态数")}</dt>
                            <dd>{Object.keys(result.counts).length}</dd>
                          </div>
                          <LeadingState
                            counts={result.counts}
                            total={result.shots ?? 0}
                          />
                        </dl>
                        <div
                          className="fq-count-bars"
                          aria-label={t("Measured states", "测量结果")}
                        >
                          <h3>{t("Measured states", "测量结果")}</h3>
                          <small>c0 {t("rightmost", "在最右侧")}</small>
                          {Object.keys(result.counts).length > 10 && (
                            <small>{t("Top 10 states", "前 10 个状态")}</small>
                          )}
                          {Object.entries(result.counts)
                            .sort((a, b) => b[1] - a[1])
                            .slice(0, 10)
                            .map(([bits, n]) => (
                              <div key={bits}>
                                <code title={bits}>{bits}</code>
                                <meter
                                  min={0}
                                  max={result.shots || 1}
                                  value={n}
                                  aria-label={bits}
                                />
                                <span>
                                  {n.toLocaleString()} ·{" "}
                                  {((100 * n) / (result.shots || 1)).toFixed(1)}
                                  %
                                </span>
                              </div>
                            ))}
                        </div>
                      </>
                    )}
                    {historyHost ? (
                      <details>
                        <summary>{t("All counts", "全部计数")}</summary>
                        <pre>{JSON.stringify(result.counts, null, 2)}</pre>
                      </details>
                    ) : (
                      <pre>{JSON.stringify(result.counts, null, 2)}</pre>
                    )}
                    {!historyHost && download}
                  </>
                )}
              </>
            )}
          </div>
        )}
      </fieldset>
      {manage && <Credentials close={close} back={close} />}
    </section>
  );
}
