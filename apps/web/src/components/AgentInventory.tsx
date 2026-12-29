import { useEffect, useRef, useState } from "react";
import { harnessClient } from "../api/harness";
import { CloseButton } from "./CloseButton";
import { useLocale } from "./Locale";
import { Modal } from "./Modal";
import { UIIcon } from "./UIIcon";

type Inventory = Awaited<ReturnType<typeof harnessClient.sessionInventory>>;
type Change = Parameters<typeof harnessClient.updateSessionInventory>[1];

const serverLabels: Record<string, string> = {
  missing: "Not installed", "install-failed": "Installation failed", offline: "Disconnected",
  installing: "Installing…", connecting: "Connecting…", connected: "Connected",
  failed: "Connection failed", external: "Managed by preset",
};

export function AgentInventory({ session, kind, locked, onClose }: {
  session: string;
  locked: boolean;
  kind: "skills" | "mcp";
  onClose: () => void;
}) {
  const { t } = useLocale();
  const title = t(kind === "skills" ? "Loaded skills" : "MCP tools");
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [inventory, setInventory] = useState<Inventory>();
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const names = inventory?.[kind];
  const server = inventory?.server;
  const pending = server === "installing" || server === "connecting";
  const install = server === "missing" || server === "install-failed";
  const update = async (change: Change) => {
    if (saving || loading || locked || pending) return;
    if (change.action === "add" && names?.includes(change.name)) {
      setError(t("Skill already exists"));
      return;
    }
    setSaving(true);
    setError("");
    try {
      await harnessClient.updateSessionInventory(session, change);
      if (change.action === "add") {
        setQuery("");
        setAdding(false);
      }
      setLoading(true);
      reload(n => n + 1);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : t("Inventory unavailable"));
    } finally {
      setSaving(false);
    }
  };
  const [refresh, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    async function read() {
      try {
        const result = await harnessClient.sessionInventory(session, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setInventory(result);
        if (result.server === "installing" || result.server === "connecting")
          timer = window.setTimeout(read, 1000);
        else if (kind === "mcp" && result.server === "connected")
          timer = window.setTimeout(read, 5000);
      } catch {
        if (!controller.signal.aborted) setInventory({ skills: null, mcp: null });
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    setLoading(true);
    void read();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [session, kind, refresh]);
  const busy = locked || saving || loading || pending;
  const term = query.trim().toLowerCase();
  const results = names?.filter(name => name.toLowerCase().includes(term));
  return (
    <Modal className="fq-quick-open fq-agent-inventory" label={title} layout="flush"
      initialFocus={input} onClose={() => { if (!saving) onClose(); }}>
      <header>
        <strong>{title}<small>{results?.length}</small></strong>
        {inventory?.editable && kind === "skills" && names && !adding &&
          <button type="button" disabled={busy} onClick={() => setAdding(true)}>{t("Add skill")}</button>}
        {!adding && <button type="button" className="fq-icon-close" aria-label={t("Refresh")}
          disabled={saving || loading} onClick={() => { setError(""); reload(n => n + 1); }}>
          <UIIcon name="refresh" size={15} />
        </button>}
        <CloseButton label={t("Close")} onClick={() => { if (!saving) onClose(); }} />
      </header>
      {kind === "mcp" && server && serverLabels[server] &&
        <div className="fq-mcp-server">
          <strong>FlagQuantum</strong>
          <span role="status">{t(serverLabels[server])}</span>
          {inventory?.editable && !pending && server !== "external" &&
            <button type="button" disabled={busy} title={install ? "flagquantum-mcp-server 0.3.2" : undefined}
              onClick={() => void update({ name: "flagquantum",
                action: install ? "install" : server === "connected" ? "disconnect" : "connect" })}>
              {t(install ? "Install & connect" : server === "connected" ? "Disconnect" :
                server === "failed" ? "Reconnect" : "Connect")}
            </button>}
        </div>}
      {error && <p role="alert">{error}</p>}
      {adding ? (
        <form onSubmit={event => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          void update({action: "add", name: String(values.get("name")),
            description: String(values.get("description")), content: String(values.get("content"))});
        }}>
          <label>{t("Skill name")}<input autoFocus required name="name" pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={64} placeholder="circuit-review" /></label>
          <label>{t("Description")}<input name="description" required maxLength={512} /></label>
          <label>{t("Instructions")}<textarea name="content" required maxLength={32768} rows={6} /></label>
          <footer>
            <button type="button" disabled={saving} onClick={() => {setAdding(false); setError("");}}>{t("Cancel")}</button>
            <button className="primary" disabled={busy}>{t("Add to session")}</button>
          </footer>
        </form>
      ) : <>
      <input ref={input} aria-label={t("Filter by name")} placeholder={t("Filter by name")}
        value={query} onChange={event => setQuery(event.target.value)} />
      <ul aria-label={title} aria-busy={loading || saving}>
        {results?.map(name => {
          const match = kind === "mcp" && /^mcp__(.+?)__(.+)$/.exec(name);
          const blocked = inventory?.disabled?.includes(name);
          const action = blocked ? "enable" : "disable";
          const label = t(blocked ? "Enable" : "Disable");
          return <li key={name} title={name}>
            <div>{match ? <><span>{match[1]} / </span>{match[2]}</> : name}</div>
            {inventory?.editable && <>
              <button type="button" disabled={busy} aria-label={label + " " + name}
                onClick={() => void update({name, action})}>{label}</button>
              {inventory.added?.includes(name) &&
                <button type="button" disabled={busy} aria-label={t("Remove") + " " + name}
                  onClick={() => void update({name, action: "remove"})}>{t("Remove")}</button>}
            </>}
          </li>;
        })}
        {!results?.length && !(kind === "mcp" && server && names?.length === 0 && server !== "connected" && server !== "external") && <li><span role={names === null ? "alert" : "status"}>
          {t(names === undefined ? "Loading…" : names === null ? "Inventory unavailable" :
            names.length ? "No matching entries" : kind === "skills" ? "No skills loaded" : "No tools registered")}
        </span></li>}
      </ul>
      </>}
    </Modal>
  );
}
