import { useLocale } from "./Locale";
import type { WorkspaceState } from "../contracts/quantum-workspace";
import { workspaceBackup, type BackupStatus } from "../state/persistence";
import { download } from "../state/exports";

export function WorkspaceBackupNotice({
  status,
  state,
  onRetry,
}: {
  status: BackupStatus;
  state: WorkspaceState;
  onRetry: () => void;
}) {
  const { chinese: cn } = useLocale();
  const t = (en: string, zh: string) => (cn ? zh : en);
  if (status.saved) return null;
  return (
    <section
      className="fq-backup-notice"
      role="alert"
      aria-label={t("Workspace backup unavailable", "工作区备份不可用")}
    >
      <div>
        <strong>
          {status.reason === "conflict"
            ? t("Draft changed in another tab", "其他标签页已更改草稿")
            : t("Browser backup unavailable", "无法在浏览器中备份")}
        </strong>
        <p>
          {status.reason === "conflict"
            ? t(
                "Autosave paused to protect both versions. Download this tab’s draft before reloading the saved workspace.",
                "自动保存已暂停。请先下载本页备份，再重新加载其他标签页保存的版本。",
              )
            : (status.reason === "quota"
                ? t("Browser storage is full. ", "浏览器存储空间已满。")
                : t(
                    "Browser storage could not be updated. ",
                    "浏览器存储无法更新。",
                  )) +
              t(
                "Your latest edits are still in this tab. Keep it open or download a backup before leaving.",
                "最新编辑仍在本页。请保持页面打开，或在离开前下载备份。",
              )}
        </p>
      </div>
      <div>
        {status.reason === "conflict" ? (
          <button onClick={() => window.location.reload()}>
            {t("Reload saved version", "重新加载已保存版本")}
          </button>
        ) : (
          <button onClick={onRetry}>{t("Retry backup", "重试备份")}</button>
        )}
        <button
          onClick={() =>
            download(
              "flagquantum-workspace-backup.json",
              workspaceBackup(state),
              "application/json",
            )
          }
        >
          {t("Download workspace backup", "下载本页备份")}
        </button>
      </div>
    </section>
  );
}
