import { useEffect, useRef, useState } from "react";
import type {
  Model,
  WorkspaceAction,
  WorkspaceState,
} from "../contracts/quantum-workspace";
import {
  backupDrafts,
  MAX_BACKUP_BYTES,
  mergeBackupDrafts,
} from "../state/backup-import";
import { workspaceBackup } from "../state/persistence";
import { download } from "../state/exports";
import { useLocale } from "./Locale";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { CodeExample } from "./CodeExample";

export function WorkspaceBackups({
  state,
  dispatch,
  onClose,
}: {
  onClose: () => void;
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
}) {
  const { chinese: cn } = useLocale();
  const t = (en: string, zh: string) => (cn ? zh : en);
  const [loading, setLoading] = useState(false);
  const [drafts, setDrafts] = useState<Model[]>([]),
    [chosen, setChosen] = useState<number[]>([]);
  const [preview, setPreview] = useState<number | null>(null),
    [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [filename, setFilename] = useState("");
  const version = useRef(0);
  useEffect(
    () => () => {
      version.current++;
    },
    [],
  );
  const close = () => {
    version.current++;
    onClose();
  };
  const selected = drafts.filter((_, index) => chosen.includes(index));
  const merged = mergeBackupDrafts(state.models, selected);
  const added = merged.length - state.models.length;
  const [exportWarning, setExportWarning] = useState("");
  const exportFile = () => {
    const content = workspaceBackup(state);
    try {
      backupDrafts(content);
      setExportWarning("");
    } catch {
      setExportWarning(
        t(
          "This snapshot exceeds recovery limits or contains unsupported drafts. Save a raw copy for manual recovery.",
          "快照超出恢复限制或包含无法导入的草稿。可下载原始副本以便手动恢复。",
        ),
      );
      return;
    }
    download("flagquantum-workspace-backup.json", content, "application/json");
  };
  const read = async (file: File) => {
    const request = ++version.current;
    setLoading(true);
    setFilename(file.name);
    setDrafts([]);
    setChosen([]);
    setPreview(null);
    setError("");
    setMessage("");
    try {
      if (file.size > MAX_BACKUP_BYTES)
        throw Error("Choose a backup no larger than 16 MiB.");
      const data = backupDrafts(
        new TextDecoder("utf-8", { fatal: true }).decode(
          await file.arrayBuffer(),
        ),
      );
      if (request !== version.current) return;
      setDrafts(data);
      setChosen(data.map((_, i) => i));
    } catch (problem) {
      if (request === version.current)
        setError(
          cn
            ? "无法读取备份。请检查 JSON 格式、版本、文件大小和草稿数量。"
            : problem instanceof Error
              ? problem.message
              : "Cannot read backup.",
        );
    } finally {
      if (request === version.current) setLoading(false);
    }
  };
  return (
    <Modal
      className="fq-attachment-preview fq-backup-dialog"
      label={t("Workspace backups", "备份与恢复")}
      onClose={close}
    >
      <header>
        <h2>{t("Workspace backups", "备份与恢复")}</h2>
        <CloseButton
          label={t("Close workspace backups", "关闭备份与恢复")}
          onClick={close}
        />
      </header>
      <button onClick={exportFile}>
        {t("Download workspace backup", "下载工作区备份")}
      </button>
      {exportWarning && (
        <div role="alert">
          {exportWarning}{" "}
          <button
            onClick={() =>
              download(
                "flagquantum-raw-snapshot.json",
                workspaceBackup(state),
                "application/json",
              )
            }
          >
            {t("Download raw snapshot", "下载原始快照")}
          </button>
        </div>
      )}
      <label className="fq-backup-file">
        {t("Choose workspace backup (.json)", "选择备份文件 (.json)")}
        <input
          type="file"
          accept=".json,application/json"
          aria-label={t("Choose workspace backup", "选择备份文件")}
          disabled={loading}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void read(file);
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {filename && (
        <small>
          {t("Selected backup: ", "已选择 ")}
          {filename}
        </small>
      )}
      <p role="status">
        {loading
          ? t("Reading backup…", "正在读取备份…")
          : message ||
            (drafts.length
              ? cn
                ? `发现 ${drafts.length} 份草稿，已选择 ${added} 个新模型`
                : `${drafts.length} drafts found · ${added} new ${added === 1 ? "model" : "models"} selected`
              : t(
                  "Choose a backup to preview its drafts.",
                  "选择备份后可预览草稿。",
                ))}
      </p>
      {!!drafts.length && (
        <>
          <div className="fq-backup-drafts">
            {drafts.map((draft, i) => (
              <div key={i}>
                <label>
                  <input
                    type="checkbox"
                    checked={chosen.includes(i)}
                    onChange={(e) =>
                      setChosen((old) =>
                        e.target.checked
                          ? [...old, i]
                          : old.filter((n) => n !== i),
                      )
                    }
                  />
                  {draft.name}
                  <small>
                    {draft.language} · {draft.source.length}{" "}
                    {t("characters", "个字符")}
                    {state.models.some(
                      (model) =>
                        model.source === draft.source &&
                        (model.language || "qasm") === draft.language,
                    )
                      ? t(" · Already in Models", " · 模型库中已有")
                      : (() => {
                          const name = merged.find(
                            (model) =>
                              model.source === draft.source &&
                              model.language === draft.language,
                          )?.name;
                          return name && name !== draft.name
                            ? cn
                              ? ` · 恢复为 ${name}`
                              : ` · Recover as ${name}`
                            : "";
                        })()}
                  </small>
                </label>
                <button
                  aria-label={
                    cn ? `预览草稿 ${i + 1}` : `Preview backup draft ${i + 1}`
                  }
                  onClick={() => setPreview(i)}
                >
                  {t("Preview", "预览")}
                </button>
              </div>
            ))}
          </div>
          {preview !== null && drafts[preview] && (
            <>
              <CodeExample
                title={t("Backup draft preview", "草稿预览")}
                language={drafts[preview].language || "qasm"}
                code={drafts[preview].source.slice(0, 20000)}
              />
              {drafts[preview].source.length > 20000 && (
                <small>
                  {t(
                    "Preview limited to 20,000 characters. Recovery keeps the full source.",
                    "只预览前 20,000 个字符，恢复时将保留完整代码。",
                  )}
                </small>
              )}
            </>
          )}
          <footer>
            <button
              disabled={!added || loading}
              onClick={() => {
                dispatch({
                  type: "import-backup-drafts",
                  models: selected,
                });
                setMessage(
                  cn
                    ? `已恢复 ${added} 份草稿，可在模型库中查看。重名模型已自动改名。`
                    : `${added} ${added === 1 ? "draft" : "drafts"} recovered. Find them under Models. Existing names receive a Restored suffix.`,
                );
                setDrafts([]);
                setChosen([]);
                setPreview(null);
              }}
            >
              {t("Recover selected drafts", "恢复选中的草稿")}
            </button>
          </footer>
        </>
      )}
    </Modal>
  );
}
