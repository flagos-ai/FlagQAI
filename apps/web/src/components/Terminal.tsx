import { useLocale } from "./Locale";
import { useEffect, useRef, useState } from "react";
import {
  notebookSessions as api,
  type NotebookSession,
} from "../api/notebook-sessions";
const id = () => crypto.randomUUID().replaceAll("-", "");
const key = "fq-terminal-session";
import { pythonAPI, type PythonRun } from "../api/python-runs";
export function Terminal() {
  const [interactive, setInteractive] = useState(false);
  const [started, start] = useState(false);
  return (
    <div className="fq-terminal-shell">
      <div className="fq-terminal-modes">
        <select
          aria-label="Terminal runtime"
          value={interactive ? "ipython" : "python"}
          onChange={(e) => {
            start(true);
            setInteractive(e.target.value === "ipython");
          }}
        >
          <option value="python">Python</option>
          <option value="ipython">IPython</option>
        </select>
        <span>
          {interactive
            ? "Persistent · local kernel required"
            : "Independent commands · saved in Runs"}
        </span>
      </div>
      <div className="fq-terminal-runtime" hidden={interactive}>
        <SingleRun />
      </div>
      {started && (
        <div className="fq-terminal-runtime" hidden={!interactive}>
          <Kernel />
        </div>
      )}
    </div>
  );
}
function SingleRun() {
  const { t: tr } = useLocale();
  const [runs, setRuns] = useState<PythonRun[]>([]),
    [input, setInput] = useState(""),
    [error, setError] = useState(""),
    [pending, setPending] = useState(false),
    [index, setIndex] = useState(-1);
  const output = useRef<HTMLPreElement>(null);
  const current = runs[0];
  const active = current && ["running", "queued"].includes(current.status);
  const fail = (e: unknown) =>
    setError(e instanceof Error ? e.message : String(e));
  useEffect(() => {
    if (output.current) output.current.scrollTop = output.current.scrollHeight;
    if (!active) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () =>
        pythonAPI
          .read(current.id, controller.signal)
          .then((next) => {
            if (!controller.signal.aborted)
              setRuns((old) => [next, ...old.slice(1)]);
          })
          .catch((e) => {
            if (!controller.signal.aborted) fail(e);
          }),
      500,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [runs]);
  async function submit() {
    if (pending || !input.trim() || active) return;
    setPending(true);
    setError("");
    try {
      const run = await pythonAPI.run(input, "Terminal");
      setRuns((old) => [run, ...old.slice(0, 29)]);
      setInput("");
      setIndex(-1);
    } catch (e) {
      fail(e);
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="fq-terminal">
      <pre role="log" ref={output}>
        {runs
          .slice()
          .reverse()
          .map((run) => (
            <div key={run.id}>
              <b>❯ {run.source}</b>
              {"\n"}
              {run.logs.map((l) => l.text).join("")}
              {run.error ||
                (["running", "queued"].includes(run.status) ? run.status : "")}
            </div>
          ))}
        {error && <span role="alert">{error}</span>}
      </pre>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <span>❯</span>
        <input
          aria-label="Terminal command"
          autoComplete="off"
          placeholder="Enter a Python statement"
          value={input}
          readOnly={pending}
          onChange={(e) => {
            setInput(e.target.value);
            setIndex(-1);
          }}
          onKeyDown={(e) => {
            if (["ArrowUp", "ArrowDown"].includes(e.key)) {
              e.preventDefault();
              const i = Math.max(
                -1,
                Math.min(
                  runs.length - 1,
                  index + (e.key === "ArrowUp" ? 1 : -1),
                ),
              );
              setIndex(i);
              setInput(runs[i]?.source ?? "");
            }
          }}
        />
        {active ? (
          <button
            type="button"
            onClick={() =>
              pythonAPI
                .cancel(current.id)
                .then((next) => setRuns((old) => [next, ...old.slice(1)]))
                .catch(fail)
            }
          >
            {tr("Cancel")}
          </button>
        ) : (
          <button disabled={pending || !input.trim()}>{tr("Execute")}</button>
        )}
      </form>
    </div>
  );
}
function Kernel() {
  const { t: tr } = useLocale();
  const [session, setSession] = useState<NotebookSession>(),
    [input, setInput] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [history, setHistory] = useState(-1);
  const output = useRef<HTMLPreElement>(null);
  const active = busy || session?.kernel === "busy";
  const fail = (e: unknown) =>
    setError(e instanceof Error ? e.message : String(e));
  useEffect(() => {
    let done = false;
    const saved = sessionStorage.getItem(key);
    if (saved) {
      setBusy(true);
      api
        .read(saved)
        .then((s) => {
          if (!done) setSession(s);
        })
        .catch(fail)
        .finally(() => {
          if (!done) setBusy(false);
        });
    }
    return () => {
      done = true;
    };
  }, []);
  useEffect(() => {
    if (output.current) output.current.scrollTop = output.current.scrollHeight;
    if (!session || session.kernel !== "busy" || busy) return;
    let live = true;
    const timer = setTimeout(
      () =>
        api
          .read(session.id)
          .then((s) => {
            if (live) setSession(s);
          })
          .catch(fail),
      450,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [session, busy]);
  async function doAction(action: "run" | "restart" | "interrupt") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (action !== "run") {
        if (session) setSession(await api.control(session.id, action));
        return;
      }
      if (!input.trim() || active) return;
      let s = session;
      if (!s) {
        s = await api.import(id(), "Workspace terminal", {
          nbformat: 4,
          nbformat_minor: 5,
          metadata: {},
          cells: [
            {
              cell_type: "code",
              source: input,
              metadata: {},
              outputs: [],
              execution_count: null,
            },
          ],
        });
        sessionStorage.setItem(key, s.id);
      } else
        s = await api.save(s.id, s.revision, [
          { id: s.cells[0].id, cell_type: "code", source: input },
        ]);
      setSession(s);
      setSession(
        await api.execute(s.id, {
          request_id: id(),
          revision: s.revision,
          cell_ids: [s.cells[0].id],
        }),
      );
      setHistory(-1);
      setInput("");
    } catch (e) {
      fail(e);
      if (session)
        try {
          setSession(await api.read(session.id));
        } catch {}
    } finally {
      setBusy(false);
    }
  }
  const runs = session?.runs ?? [];
  return (
    <div className="fq-terminal">
      <header>
        IPython · {active ? tr("Running…") : (session?.kernel ?? "Ready")}
        <span>Local notebook history · ! for shell commands</span>
        {session && session.kernel !== "stopped" && (
          <button
            disabled={busy}
            onClick={() => void doAction(active ? "interrupt" : "restart")}
          >
            {active ? "Interrupt" : "Stop kernel"}
          </button>
        )}
      </header>
      <pre ref={output} role="log">
        {runs
          .slice(0, 30)
          .reverse()
          .map((run) => (
            <div key={run.id}>
              <b>❯ {run.cells[0]?.source}</b>
              {"\n"}
              {run.cells[0]?.outputs
                .map(
                  (o) =>
                    o.text ??
                    o.data?.["text/plain"] ??
                    o.traceback?.join("\n") ??
                    o.evalue ??
                    "",
                )
                .join("\n")
                .replace(/\x1b\[[0-9;]*m/g, "")}
              {run.error}
            </div>
          ))}
        {error && <span role="alert">{error}</span>}
      </pre>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void doAction("run");
        }}
      >
        <span>❯</span>
        <input
          aria-label="Terminal command"
          placeholder="Enter Python or !command"
          autoComplete="off"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            setHistory(-1);
          }}
          onKeyDown={(e) => {
            if (["ArrowUp", "ArrowDown"].includes(e.key)) {
              e.preventDefault();
              const i = Math.max(
                -1,
                Math.min(
                  runs.length - 1,
                  history + (e.key === "ArrowUp" ? 1 : -1),
                ),
              );
              setHistory(i);
              setInput(runs[i]?.cells[0]?.source ?? "");
            }
          }}
        />
        <button disabled={active || !input.trim()}>{tr("Execute")}</button>
      </form>
    </div>
  );
}
