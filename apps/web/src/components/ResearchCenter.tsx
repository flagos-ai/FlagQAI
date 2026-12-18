import { useLocale } from "./Locale";
import { JointChart } from "./JointChart";
import { ReportPanel } from "./StudyExport";
import "./research-center.css";
import { useState, useEffect } from "react";
import {
  tree,
  studyName,
  diagnose,
  comparison,
  repairText,
  type Folder,
  type Entry,
} from "../../../../packages/workspace-service/research-center.mts";
import { request, type Task, type useStudies } from "../hooks/useStudies";
import { studyPlot } from "../state/studio";

import { Studio } from "./ResultsStudio";
import { StudyReplay } from "./StudyReplay";

type Jobs = ReturnType<typeof useStudies>;
export function ResearchCenter({
  jobs,
  close,
  revision,
  target,
  consume,
  start,
  showRun,
}: {
  jobs: Jobs;
  close: () => void;
  revision: number;
  target?: string;
  consume: (value: undefined) => void;
  start: () => void;
  showRun: (id: string) => void;
}) {
  const { t: tr } = useLocale();
  const [loaded, setLoaded] = useState(false);
  const [libraryError, setLibraryError] = useState("");
  useEffect(() => {
    fail("");
  }, [revision]);
  const [rows, setRows] = useState<Entry[]>([]),
    [folder, setFolder] = useState<Folder>("Studies"),
    [query, search] = useState(""),
    [selected, select] = useState(jobs.task?.id ?? ""),
    [pin, setPin] = useState(""),
    [data, setData] = useState<Task>(),
    [other, setOther] = useState<Task>(),
    [parent, setParent] = useState<Task>(),
    [error, fail] = useState(""),
    [busy, setBusy] = useState(false),
    [version, refresh] = useState(0);
  const visible = tree(rows, folder, query);
  const entry =
    visible.find((v) => v.row.id === selected)?.row ?? visible[0]?.row;
  const id = entry?.id;
  const pinned = rows.find((r) => r.id === pin && !r.trashed);
  const compareId = pin !== id && folder !== "Trash" ? pinned?.id : undefined;
  useEffect(() => {
    const controller = new AbortController();
    const load = () =>
      request<Entry[]>("/library", undefined, controller.signal)
        .then((list) => {
          if (controller.signal.aborted) return;
          setLibraryError("");
          setRows(list);
          setLoaded(true);
          if (target) {
            const item = list.find((r) => r.id === target);
            if (item) {
              setFolder(
                item.trashed ? "Trash" : item.archived ? "Archive" : "Studies",
              );
              select(item.id);
              search("");
              fail("");
            } else {
              search(target);
              fail("This study is no longer available.");
            }
            consume(undefined);
          }
        })
        .catch((e) => {
          if (!controller.signal.aborted) setLibraryError(e.message);
        });
    void load();
    const timer = window.setInterval(load, 5500);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [revision, version, jobs.task?.status, jobs.task?.id, target, consume]);
  useEffect(() => {
    if (!id || target) return;
    const controller = new AbortController();
    const read = (key?: string) =>
      key ? request<Task>("/" + key, undefined, controller.signal) : undefined;
    Promise.all([
      read(id),
      read(compareId),
      read(entry?.parent ?? undefined)?.catch(() => undefined),
    ])
      .then(([a, b, c]) => {
        if (!controller.signal.aborted) {
          setData(a);
          setOther(b);
          setParent(c);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [id, compareId, entry?.parent, entry?.updated, version, revision, target]);
  const task = data?.id === id ? data : undefined;
  const b = other?.id === compareId ? other : undefined;
  const source = parent?.id === entry?.parent ? parent : undefined;
  async function manage(action: string, title?: string) {
    if (!id || busy) return;
    setBusy(true);
    fail("");
    try {
      await request("/" + id + "/organize", { action, title });
      if (action === "trash" && pin === id) setPin("");
      refresh((v) => v + 1);
      jobs.reload();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function jump(key: string) {
    const item = rows.find((r) => r.id === key);
    if (!item) return;
    setFolder(item.trashed ? "Trash" : item.archived ? "Archive" : "Studies");
    search("");
    select(key);
  }
  return (
    <div className="fq-center" role="region" aria-label={tr("Research Center")}>
      {(libraryError || error) && <p role="alert">{libraryError || error}{" "}
        {libraryError && <button className="link" onClick={() => refresh(n => n + 1)}>{tr("Retry")}</button>}
      </p>}
      <div className="rc-grid">
        <section className="rc-side">
          <input
            type="search"
            aria-label={tr("Search studies")}
            placeholder={tr("Search studies, IDs, agents…")}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <div className="rc-folders">
            {(["Studies", "Favorites", "Archive", "Trash"] as Folder[]).map(
              (f) => (
                <button
                  aria-pressed={folder === f}
                  key={f}
                  onClick={() => {
                    setFolder(f);
                    search("");
                  }}
                >
                  {f === "Studies" ? tr("All studies") : tr(f)}
                </button>
              ),
            )}
          </div>
          <div className="rc-list" aria-label="Experiment versions">
            {visible.map(({ row: r, depth }) => (
              <div key={r.id} style={{ paddingLeft: Math.min(depth, 5) * 13 }}>
                <button
                  aria-current={id === r.id}
                  title={r.goal}
                  onClick={() => {
                    select(r.id);
                    fail("");
                  }}
                >
                  <small>
                    {depth > 0 ? "↳ " : ""}
                    {r.favorite ? "★ " : ""}
                    {r.kind} · {r.group} {pin === r.id ? " · A" : ""}
                  </small>
                  <strong>{studyName(r)}</strong>
                  <small>
                    {r.backend} · {tr(r.status)}
                  </small>
                </button>
              </div>
            ))}
          </div>
        </section>
        <section className="rc-body" key={id}>
          {pinned && folder !== "Trash" && (
            <div className="rc-pin">
              A · {pinned.group}{" "}
              {pin === id ? "— Select another study to compare" : ""}
              <button onClick={() => setPin("")}>Clear comparison</button>
            </div>
          )}
          {libraryError && (!entry || target) ? null : target ||
            (!loaded && !error) ? (
            <p>{tr("Loading studies…")}</p>
          ) : entry && task ? (
            <Detail
              key={id}
              {...{
                task,
                entry,
                manage,
                jump,
                busy,
                jobs,
                close,
                source,
                showRun,
              }}
              other={b}
              pin={() => setPin(entry.id)}
              pinned={!!pinned}
            />
          ) : entry && !error ? (
            <p>{tr("Loading study…")}</p>
          ) : (
            !error && (
              <div className="fq-hub-empty">
                <h3>
                  {query
                    ? tr("No matching studies")
                    : folder === "Studies"
                      ? tr("No studies yet")
                      : tr("Nothing in " + folder)}
                </h3>
                {query ? (
                  <button onClick={() => search("")}>{tr("Clear search")}</button>
                ) : (
                  folder === "Studies" && (
                    <>
                      <p>
                        {tr("Set a research goal, choose an Agent and track each round here.")}
                      </p>
                      <button className="primary" onClick={start}>
                        {tr("New study")}
                      </button>
                    </>
                  )
                )}
              </div>
            )
          )}
        </section>
      </div>
    </div>
  );
}
function Detail({
  task,
  entry,
  manage,
  jump,
  busy,
  jobs,
  close,
  source,
  other,
  pin,
  pinned,
  showRun,
}: {
  task: Task;
  entry: Entry;
  manage: (a: string, t?: string) => Promise<void>;
  jump: (id: string) => void;
  busy: boolean;
  jobs: Jobs;
  close: () => void;
  source?: Task;
  other?: Task;
  pin: () => void;
  pinned: boolean;
  showRun: (id: string) => void;
}) {
  const { t: tr } = useLocale();
  const s = task.study;
  const [edit, rename] = useState(false),
    [title, setTitle] = useState(studyName(entry)),
    [text, write] = useState(""),
    [mode, setMode] = useState<"ask" | "branch">("branch");
  const report = diagnose(task, source);
  const plot = studyPlot(s);
  const compare = other && comparison(other.study, s);
  const complete = ["completed", "failed"].includes(task.status);
  const open = () => {
    jobs.select(task.id);
    jobs.setOpen(true);
    close();
  };
  return (
    <>
      {!entry.trashed &&
        task.status === "completed" &&
        (!other || other.status === "completed") && (
          <ReportPanel
            key={other?.id ?? task.id}
            study={s}
            baseline={other?.study}
          />
        )}
      {!compare && (
        <>
          {" "}
          <small>
            {entry.group} · {entry.backend} · {task.label}
          </small>
          <h3>{studyName(entry)}</h3>
          {studyName(entry) !== s.goal && (
            <details>
              <summary>Original request</summary>
              <p>{s.goal}</p>
            </details>
          )}
          <div className="rc-actions">
            {entry.parent && (
              <button onClick={() => jump(entry.parent!)}>
                ← Parent {entry.parent.slice(0, 8)}
              </button>
            )}
            {entry.trashed ? (
              <button
                className="primary"
                disabled={busy}
                onClick={() => void manage("restore")}
              >
                {tr("Restore")}
              </button>
            ) : (
              <>
                {!entry.archived && (
                  <button className="primary" onClick={open}>
                    Open study
                  </button>
                )}
                {!pinned && <button onClick={pin}>Compare with…</button>}
                <button
                  disabled={busy}
                  onClick={() =>
                    void manage(entry.favorite ? "unfavorite" : "favorite")
                  }
                >
                  {entry.favorite ? "★ Favorited" : "☆ Favorite"}
                </button>
                <button onClick={() => rename(!edit)}>{tr("Rename")}</button>
                <button
                  disabled={busy || (!complete && task.status !== "cancelled")}
                  onClick={() =>
                    void manage(entry.archived ? "unarchive" : "archive")
                  }
                >
                  {entry.archived ? "Unarchive" : "Archive"}
                </button>
                <button
                  disabled={busy || (!complete && task.status !== "cancelled")}
                  onClick={() => void manage("trash")}
                >
                  Move to trash
                </button>
              </>
            )}
          </div>
          {edit && (
            <form
              className="rc-actions"
              onSubmit={(e) => {
                e.preventDefault();
                void manage("rename", title).then(() => rename(false));
              }}
            >
              <input
                autoFocus
                aria-label="Study name"
                maxLength={120}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <button disabled={busy || !title.trim()}>Save name</button>
            </form>
          )}
        </>
      )}
      {compare && other ? (
        <section className="rc-compare">
          <h4>
            A · {other.study.group} &nbsp; / &nbsp; B · {s.group}
          </h4>
          <p>
            {compare.code
              ? "Same recorded programs"
              : "Programs or parameters differ"}{" "}
            ·{" "}
            {compare.compatible
              ? "Matching axis labels"
              : "Different axes · shown separately"}
          </p>
          {compare.strategies.map((text) => (
            <p key={text}>{text}</p>
          ))}
          {compare.differences.map((d) => (
            <div key={d.metric}>
              {d.metric} · {d.common} common points · max |Δy|{" "}
              {Number(d.max.toPrecision(6))}
            </div>
          ))}
          {!compare.differences.length && (
            <p>No directly comparable coordinates and metrics.</p>
          )}
          {compare.compatible &&
          compare.left.series.length > 0 &&
          compare.right.series.length > 0 ? (
            <Studio plot={compare.plot} key={other.id} />
          ) : (
            [compare.left, compare.right].map((p, i) => (
              <div key={i}>
                <h4>
                  {i ? "B" : "A"} · {p.title}
                </h4>
                {p.series.length ? (
                  <Studio plot={p} />
                ) : (
                  <p>No measurements.</p>
                )}
              </div>
            ))
          )}
          <details>
            <summary>Compare recorded code</summary>
            {[other.study, s].map((side, i) => (
              <div key={i}>
                <strong>
                  {i ? "B" : "A"} · {side.group}
                </strong>
                <pre>
                  {(side.link?.mode === "ask" ? side.link.trials : side.trials)
                    .map((t) => t.code)
                    .join("\n\n") || "No program recorded."}
                </pre>
              </div>
            ))}
          </details>
        </section>
      ) : (
        <>
          {s.replay && (
            <StudyReplay report={s.replay} group={s.group} select={jump} />
          )}
          {s.trials.some((t) => t.id) && (
            <details className="fq-round-links">
              <summary>Python runs by round</summary>
              {s.trials.map(
                (trial, i) =>
                  trial.id && (
                    <button key={i} onClick={() => showRun(trial.id!)}>
                      Round {i + 1} · {trial.id.slice(-8)} →
                    </button>
                  ),
              )}
            </details>
          )}
          <div className="rc-diagnosis">
            <h4>Local diagnostics</h4>
            {report.facts.map((f, i) => (
              <p key={i}>{f}</p>
            ))}
            {report.steps.map((step) => (
              <p key={step}>
                <strong>→ </strong>
                {step}
              </p>
            ))}
          </div>
          {complete && !entry.trashed && (
            <div className="rc-follow">
              <div className="rc-actions">
                <button
                  aria-pressed={mode === "branch"}
                  onClick={() => {
                    setMode("branch");
                    write("");
                  }}
                >
                  Continue experiment
                </button>
                <button
                  aria-pressed={mode === "ask"}
                  onClick={() => {
                    setMode("ask");
                    write(
                      (
                        "Explain the following findings, separate observations from hypotheses, and propose a verification plan.\n" +
                        report.facts.join("\n")
                      ).slice(0, 2000),
                    );
                  }}
                >
                  Agent diagnosis
                </button>
                {(report.steps.length > 0 || task.status === "failed") && (
                  <button
                    onClick={() => {
                      setMode("branch");
                      write(repairText(task, source));
                    }}
                  >
                    Prepare repair
                  </button>
                )}
              </div>
              <textarea
                aria-label="Research request"
                placeholder="Describe a new branch…"
                maxLength={2000}
                rows={text ? 5 : 2}
                value={text}
                onChange={(e) => write(e.target.value)}
              />
              <small>
                Sends your request, recorded code, diagnostics and measurements
                to {entry.backend}.{" "}
                {mode === "ask"
                  ? "Analysis only."
                  : "Runs a separate experiment."}
              </small>
              <div className="rc-actions">
                <button
                  className="primary"
                  disabled={!text.trim() || jobs.busy}
                  onClick={async () => {
                    if (await jobs.follow(mode, text, "", task)) close();
                  }}
                >
                  {mode === "ask"
                    ? "Send for diagnosis"
                    : "Confirm & run branch"}
                </button>
              </div>
              {jobs.error && <p role="alert">{jobs.error}</p>}
            </div>
          )}
          <JointChart study={s} />
          {plot.series.length > 0 && <Studio plot={plot} />}
          {!plot.series.length && s.analysis && <article>{s.analysis}</article>}
        </>
      )}
    </>
  );
}
