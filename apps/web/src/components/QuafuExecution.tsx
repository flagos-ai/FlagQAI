import { createPortal } from "react-dom";
import { ExecutionSource, bellSource } from "./ExecutionSource";
import type { ProgramSnapshot } from "../contracts/quantum-workspace";
import { request } from "../api/quafu";
import { useState } from "react";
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

export function QuafuExecution({
  slot,
  setWorking,
  compiled,
  initialQasm,
  draft,
  edit,
}: {
  slot: HTMLDivElement | null;
  setWorking: (busy: boolean) => void;
  compiled: ProgramSnapshot | null;
  initialQasm: string;
  draft?: string;
  edit: (value: string) => void;
}) {
  const { chinese } = useLocale();
  const t = (en: string, zh: string) => (chinese ? zh : en);
  const [accounts, setAccounts] = useState<Account[]>();
  const [account, select] = useState("");
  const [connected, connect] = useState<Connection>();
  const [device, pick] = useState("");
  const [shots, setShots] = useState(1024);
  const qasm = draft ?? initialQasm;
  const [plan, review] = useState<Review>();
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
    if (busy) return;
    fail("");
    wait(true);
    setWorking(true);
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
        review(
          await request<Review>("review", { ...identity, device, shots, qasm }),
        );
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
      setWorking(false);
    }
  }
  function close() {
    settings(false);
    void run("accounts");
  }
  return (
    <>
      <div className="ex-title">
        <strong>QUAFU</strong>
        <span>{t("Real hardware", "真机")}</span>
      </div>
      <ExecutionSource
        source={qasm}
        language="qasm"
        program={compiled}
        edit={edit}
        locked={!!plan || busy}
        actions={
          !plan && (
            <>
              {!qasm && (
                <button disabled={busy} onClick={() => edit(bellSource)}>
                  {t("Load Bell example", "加载贝尔态示例")}
                </button>
              )}
              {initialQasm && (
                <button disabled={busy} onClick={() => edit(initialQasm)}>
                  {t("Use model source", "使用模型源码")}
                </button>
              )}
            </>
          )
        }
      />
      {slot &&
        createPortal(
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
                        {t("Check devices & quota", "查询设备和额度")}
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
            {connected && (
              <p>
                {selected?.name} · {connected.owner}
                <br />
                {allowance ? (
                  <>
                    {t(
                      "Daily tasks used / hard limit",
                      "今日已用任务 / 硬上限",
                    )}{" "}
                    · {allowance.used} / {allowance.limit}
                    {allowance.degraded &&
                      t(" · Reduced priority", " · 低优先级")}
                    <br />
                    {t("Remaining", "剩余额度")} ·{" "}
                    {allowance.limit - allowance.used}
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
                {t("Queued", "排队任务")} ·{" "}
                {(plan?.device ?? chip).queue ?? "—"}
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

            {busy && <p role="status">{t("Working…", "处理中…")}</p>}
            {error && <p role="alert">{error}</p>}
            <div className="ex-review">
              {" "}
              {plan ? (
                <>
                  <strong>
                    {selected?.name} · {plan.owner}
                  </strong>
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
          </fieldset>,
          slot,
        )}
      <fieldset className="ex-history" disabled={busy}>
        {" "}
        {connected && !plan && (
          <div className="fq-qpu-card fq-qpu-jobs">
            <h3>{t("Retrieve job", "回收任务")}</h3>
            <div className="fq-qpu-actions">
              {connected.jobs.length > 0 && (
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
                  setJob(e.target.value.trim());
                  show(undefined);
                }}
              />
              <button disabled={!job} onClick={() => run("status")}>
                {t("Check status & results", "查询状态和结果")}
              </button>
            </div>
            {result && (
              <>
                <p role="status">
                  {result.status} · {result.job}
                </p>
                {result.counts && (
                  <>
                    <strong>
                      {result.shots} shots · c0 {t("rightmost", "在最右侧")}
                    </strong>
                    <pre>{JSON.stringify(result.counts, null, 2)}</pre>
                    <a
                      download={"quafu-" + job + ".json"}
                      href={
                        "data:application/json;charset=utf-8," +
                        encodeURIComponent(
                          JSON.stringify(
                            {
                              ...result,
                              bit_order: "c0_rightmost",
                              receipt: connected.jobs.find(
                                (j) => j.job === job,
                              ),
                            },
                            null,
                            2,
                          ),
                        )
                      }
                    >
                      {t("Download JSON", "下载 JSON")}
                    </a>
                  </>
                )}
              </>
            )}
          </div>
        )}
      </fieldset>
      {manage && <Credentials close={close} back={close} />}
    </>
  );
}
