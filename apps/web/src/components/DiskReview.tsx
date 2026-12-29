import { useLocale } from "./Locale";
import { ChangeBlocks } from "./ChangeBlocks";
import { useMemo, useState } from "react";
import { CloseButton } from "./CloseButton";
import { CodeDiff } from "./CodeDiff";
import { reviewBlocks, selectedSource } from "../state/code-diff";
import {
  pending,
  type DiskFile,
  type DiskReviews,
} from "../hooks/useDiskReviews";

type Choices = Record<number, boolean>;
function FileReview({
  file,
  jobs,
  choices,
  setChoices,
}: {
  file: DiskFile;
  jobs: DiskReviews;
  choices: Choices;
  setChoices: (next: Choices) => void;
}) {
  const { chinese: cn } = useLocale();
  const [version, setVersion] = useState("");
  const diff = useMemo(
    () => reviewBlocks(file.before ?? "", file.after ?? ""),
    [file.before, file.after],
  );
  const history =
    file.versions?.filter((v) => v.revision !== file.revision) ?? [];
  const past = history.find((v) => v.revision === version);
  const decided = Object.keys(choices).length;
  const complete = decided === diff.blocks.length && decided > 0;
  return (
    <>
      {(pending(file) || history.length > 0) && (
        <div className="dr-title">
          <strong title={file.path}>{file.path}</strong>
          {!!history.length && (
            <select
              aria-label={cn ? "版本历史" : "Version history"}
              value={version}
              onChange={(e) => setVersion(e.target.value)}
            >
              <option value="">{cn ? "当前版本" : "Current"} · {file.revision.slice(0, 8)}</option>
              {history.map((v) => (
                <option key={v.revision} value={v.revision}>
                  {new Date(v.stamp).toLocaleString()} · {v.revision.slice(0, 8)}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      <section className="dr-diff">
        {past ? (
          <CodeDiff
            before={file.after ?? ""}
            after={past.source}
            beforeLabel={cn ? "磁盘版本" : "On disk"}
            afterLabel={cn ? "恢复预览" : "Restore preview"}
            language={file.path.endsWith(".py") ? "python" : "qasm"}
          />
        ) : pending(file) ? (
          <ChangeBlocks diff={diff} choices={choices} setChoices={setChoices} />
        ) : (
          <div className="dr-empty">
            <strong>{cn ? "暂无待处理的更改" : "No pending edits"}</strong>
          </div>
        )}
      </section>
      {(past || pending(file)) && (
        <footer>
          {past ? (
            <>
              <button
                title={cn ? "替换磁盘文件并保留本地草稿" : "Replaces the disk file and keeps your local draft"}
                disabled={jobs.busy}
                onClick={() =>
                  void jobs.apply([file], { restore: past.revision })
                }
              >
                {cn ? "恢复此版本" : "Restore version"}
              </button>
            </>
          ) : (
            <>
              <span>
                {decided}/{diff.blocks.length} {cn ? "已处理" : "decided"}
              </span>
              <button
                disabled={jobs.busy}
                onClick={() => void jobs.apply([file], { decision: "reject" })}
              >
                {cn ? "拒绝文件更改" : "Reject file"}
              </button>
              <button
                disabled={jobs.busy}
                onClick={() => void jobs.apply([file], { decision: "accept" })}
              >
                {cn ? "接受文件更改" : "Accept file"}
              </button>
              <button
                disabled={!complete || jobs.busy}
                className="primary"
                onClick={() =>
                  void jobs.apply([file], {
                    source: selectedSource(diff, choices),
                  })
                }
              >
                {cn ? "应用选择" : "Apply choices"}
              </button>
            </>
          )}
        </footer>
      )}
    </>
  );
}

export function DiskReview({ jobs, onAgentTurn }: {
  jobs: DiskReviews;
  onAgentTurn?: () => void;
}) {
  const { t: tr, chinese: cn } = useLocale();
  const f = jobs.current;
  const files = [...jobs.changes, ...jobs.files.filter((x) => !pending(x))];
  const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const file of files) {
    const name = basename(file.path);
    if (names.has(name)) duplicates.add(name);
    names.add(name);
  }
  const [selections, remember] = useState<Record<string, Choices>>({});
  const key = f ? f.id + ":" + f.generation : "";
  const [confirm, setConfirm] = useState("");
  const batch = jobs.changes.map((t) => t.id + ":" + t.generation).join("|");
  return (
    <section className="fq-disk-review" aria-label={cn ? "查看磁盘更改" : "Review disk changes"}>
      <header>
        <h2>{tr("Changes")}</h2>
        {onAgentTurn && (
          <button disabled={jobs.busy} onClick={onAgentTurn}>
            {cn ? "Agent 更改" : "Agent changes"}
          </button>
        )}
        {jobs.changes.length > 1 && (
          <>
            <button
              disabled={jobs.busy}
              onClick={() => {
                if (confirm === batch)
                  void jobs.apply(jobs.changes, { decision: "reject" });
                else setConfirm(batch);
              }}
            >
              {confirm === batch
                ? (cn ? "确认全部拒绝" : "Confirm reject all")
                : (cn ? "全部拒绝" : "Reject all")}
            </button>
            <button
              disabled={jobs.busy}
              onClick={() =>
                void jobs.apply(jobs.changes, { decision: "accept" })
              }
            >
              {cn ? "全部接受" : "Accept all"}
            </button>
          </>
        )}
        <CloseButton label={cn ? "关闭文件审查" : "Close file review"} onClick={jobs.close} />
      </header>
      {(jobs.error || jobs.notice) && (
        <div className="dr-alert" role={jobs.error ? "alert" : "status"}>
          {jobs.error || jobs.notice}
        </div>
      )}
      {f ? (
        <div className="dr-grid">
          <aside>
            {files.map(
              (x) => (
                <button
                  key={x.id}
                  title={x.path}
                  aria-current={f?.id === x.id}
                  onClick={() => jobs.select(x.id)}
                >
                  {pending(x) && <span>●</span>}
                  <bdi>{duplicates.has(basename(x.path)) ? x.path : basename(x.path)}</bdi>
                  {selections[x.id + ":" + x.generation] &&
                    " · " +
                      Object.keys(selections[x.id + ":" + x.generation]).length +
                      (cn ? " 项已选" : " chosen")}
                </button>
              ),
            )}
          </aside>
          <div className="dr-detail">
            <FileReview
              key={key}
              file={f}
              jobs={jobs}
              choices={selections[key] ?? {}}
              setChoices={(next) =>
                remember((prev) => ({ ...prev, [key]: next }))
              }
            />
          </div>
        </div>
      ) : !jobs.error && (
        <div className="fq-empty fq-workspace-empty">
          <h3>{cn ? "暂无跟踪的源文件" : "No tracked source files"}</h3>
        </div>
      )}
    </section>
  );
}
