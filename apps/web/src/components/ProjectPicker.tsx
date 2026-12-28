import { useEffect, useId, useRef, useState } from "react";
import { projectsAPI } from "../api/projects";
import { pathHint, pathIssue, projectTarget } from "../state/project-picker";
import { CloseButton } from "./CloseButton";
import { Modal } from "./Modal";
import { UIIcon } from "./UIIcon";
import { useLocale } from "./Locale";
import "./project-picker.css";

export function ProjectPicker({
  root,
  initialPath = "",
  pending: operation,
  error,
  edit,
  close,
  submit,
}: {
  root: string;
  initialPath?: string;
  pending?: "waiting" | "opening" | "creating";
  error: string;
  edit: () => void;
  close: () => void;
  submit: (path: string, create?: boolean) => Promise<void>;
}) {
  const { chinese: cn } = useLocale();
  const t = (en: string, zh: string) => (cn ? zh : en);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLElement>(null);
  const picker = useRef<AbortController | null>(null);
  useEffect(() => () => picker.current?.abort(), []);
  const [picking, setPicking] = useState(false);
  const [beforeBrowse, setBeforeBrowse] = useState<{
    folder: string;
    text: string;
    active: number;
    create: boolean;
  }>();
  const [pickerError, setPickerError] = useState("");
  const pending = operation || picking;
  const [folder, setFolder] = useState(".");
  const [text, setText] = useState(initialPath);
  const [create, setCreate] = useState(false);
  const [active, setActive] = useState(-1);
  const [retry, refresh] = useState(0);
  const [listing, setListing] = useState<Awaited<
    ReturnType<typeof projectsAPI.folders>
  > | null>();
  const crumbs = folder === "." ? [] : folder.split("/");
  const workspace = root.split("/").pop() || t("Workspace", "工作区");
  const full = (path: string) =>
    path === "." ? root : [root.replace(/\/$/, ""), path].join("/");
  useEffect(() => {
    if (nav.current) nav.current.scrollLeft = nav.current.scrollWidth;
    const controller = new AbortController();
    setListing(undefined);
    projectsAPI
      .folders(folder, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setListing(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setListing(null);
      });
    return () => controller.abort();
  }, [folder, retry]);
  const filtered = (listing?.folders || []).filter(
    (name) => create || name.toLowerCase().includes(text.toLowerCase()),
  );
  const target = projectTarget(root, folder, text);
  const choice =
    active >= 0
      ? active
      : !create &&
          !error &&
          text.trim() &&
          !pathIssue(target) &&
          !text.includes("/") &&
          filtered.length === 1 &&
          !listing?.truncated
        ? 0
        : -1;
  const selected =
    !create && filtered[choice]
      ? projectTarget(root, folder, filtered[choice])
      : target;
  const duplicate =
    create &&
    !!text &&
    (target === folder ||
      listing?.folders.some(
        (name) => projectTarget(root, folder, name) === target,
      ));
  const problem = pathHint(pathIssue(selected), cn);
  const exists = duplicate || error === "Folder already exists.";
  const missing = error.includes("No such file or directory");
  const warning =
    pickerError ||
    problem ||
    (exists
      ? t("This folder already exists.", "这个文件夹已存在。")
      : missing
        ? t(
            "Folder not found. Check the path or create it here.",
            "找不到文件夹。请检查路径，或在这里新建。",
          )
        : error && (cn ? "无法打开此目录，请检查路径和访问权限。" : error));
  function change(value: string) {
    edit();
    setPickerError("");
    setText(value);
    setActive(-1);
    if (scroll.current) scroll.current.scrollTop = 0;
  }
  function browse(path: string) {
    if (pending) return;
    if (path !== folder) setListing(undefined);
    setFolder(path);
    change(create ? text : "");
    input.current?.focus();
  }
  function startBrowser() {
    setBeforeBrowse({ folder, text, active, create });
    setCreate(false);
    change("");
    input.current?.focus();
  }
  function finishBrowser(path?: string) {
    if (!beforeBrowse) return close();
    const previous = beforeBrowse;
    setBeforeBrowse(undefined);
    setCreate(previous.create);
    browse(path ?? previous.folder);
    if (!path || previous.create) setText(previous.text);
    if (!path) setActive(previous.active);
  }
  async function pickFolder() {
    if (pending || picker.current) return;
    if (!listing?.nativePicker) return startBrowser();
    const controller = new AbortController();
    picker.current = controller;
    setPicking(true);
    setPickerError("");
    try {
      const result = await projectsAPI.pickFolder(folder, controller.signal);
      if (controller.signal.aborted) return;
      if (result.outside) setPickerError(pathHint("outside", cn)!);
      else if (result.path) browse(result.path);
    } catch {
      if (!controller.signal.aborted) startBrowser();
    } finally {
      picker.current = null;
      if (!controller.signal.aborted) {
        setPicking(false);
        input.current?.focus();
      }
    }
  }
  function mode(next: boolean) {
    setCreate(next);
    change(missing || exists ? text : "");
    input.current?.focus();
  }
  useEffect(() => {
    if (active >= 0)
      list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const disabled =
    !!pending ||
    (!!beforeBrowse && (!listing || (!!text && !filtered[choice]))) ||
    !!pickerError ||
    (create && exists) ||
    !selected ||
    !!problem ||
    (create && !text.trim());
  const action = beforeBrowse
    ? t("Select folder", "选择文件夹")
    : pending === "waiting"
      ? t("Waiting…", "等待中…")
      : pending === "opening"
        ? t("Opening…", "正在打开…")
        : pending === "creating"
          ? t("Creating…", "正在创建…")
          : create
            ? t("Create folder", "创建文件夹")
            : t("Open folder", "打开文件夹");
  const up = () => browse(crumbs.slice(0, -1).join("/") || ".");
  const label = beforeBrowse
    ? t("Browse folders", "浏览文件夹")
    : t("Open local project", "打开本地项目");
  return (
    <Modal
      className="fq-picker"
      label={label}
      layout="flush"
      initialFocus={input}
      onClose={() => finishBrowser()}
    >
      <header>
        <h2>
          <UIIcon name="folder" size={18} />
          {beforeBrowse
            ? label
            : create
              ? t("New project", "新建项目")
              : t("Open project", "打开项目")}
        </h2>
        {!beforeBrowse && (
          <button
            className="pick-mode"
            disabled={!!pending}
            onClick={() => mode(!create)}
          >
            <UIIcon name={create ? "undo" : "plus"} size={14} />
            {create
              ? t("Open existing", "打开已有项目")
              : t("Create new", "新建项目")}
          </button>
        )}
        <CloseButton
          label={t("Close project chooser", "关闭项目选择器")}
          title={t("Close (Esc)", "关闭 (Esc)")}
          onClick={() => finishBrowser()}
        />
      </header>
      <div className="pick-tools">
        <button
          title={t("Up one level (Alt + ↑)", "上一级 (Alt + ↑)")}
          aria-label={t("Parent folder", "上一级")}
          disabled={!crumbs.length || !!pending}
          onClick={up}
        >
          <UIIcon name="moveUp" size={15} />
        </button>
        <nav ref={nav} aria-label={t("Location", "当前位置")}>
          {[workspace, ...crumbs].map((name, i) => (
            <span key={i}>
              {i > 0 && <UIIcon name="chevron" size={12} />}
              <button
                disabled={!!pending}
                title={full(crumbs.slice(0, i).join("/") || ".")}
                aria-current={i === crumbs.length ? "location" : undefined}
                onClick={() => browse(crumbs.slice(0, i).join("/") || ".")}
              >
                {name}
              </button>
            </span>
          ))}
        </nav>
        <button
          disabled={!!pending}
          aria-label={t("Refresh folders", "刷新文件夹")}
          title={t("Refresh folders", "刷新文件夹")}
          onClick={() => {
            setActive(-1);
            refresh((v) => v + 1);
          }}
        >
          <UIIcon name="refresh" size={15} />
        </button>
      </div>
      <form
        id={id}
        onSubmit={(event) => {
          event.preventDefault();
          if (disabled || !selected) return;
          if (beforeBrowse) finishBrowser(selected);
          else void submit(selected, create);
        }}
      >
        <UIIcon name={create ? "folder" : "search"} size={16} />
        <input
          ref={input}
          readOnly={!!pending}
          autoComplete="off"
          spellCheck={false}
          aria-label={t("Project directory", "项目目录")}
          placeholder={
            beforeBrowse
              ? t("Filter folders", "筛选文件夹")
              : create
                ? t("New folder name", "新文件夹名称")
                : t("Filter folders or paste a path", "筛选文件夹或粘贴路径")
          }
          value={text}
          onChange={(event) => change(event.target.value)}
          aria-invalid={!!warning}
          aria-describedby={warning ? id + "-error" : undefined}
          aria-controls={id + "-list"}
          aria-activedescendant={
            filtered[choice] ? id + "-" + choice : undefined
          }
          onKeyDown={(event) => {
            if (pending) return;
            if (event.nativeEvent.isComposing) {
              if (event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
              }
              return;
            }
            if (event.altKey && event.key === "ArrowUp") {
              event.preventDefault();
              up();
              return;
            }
            if (create || !filtered.length) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              edit();
              setActive((i) =>
                event.key === "ArrowDown"
                  ? (i + 1) % filtered.length
                  : i <= 0
                    ? filtered.length - 1
                    : i - 1,
              );
            } else if (event.key === "ArrowRight" && choice >= 0 && selected) {
              event.preventDefault();
              browse(selected);
            }
          }}
        />
        {text && (
          <button
            type="button"
            disabled={!!pending}
            aria-label={t("Clear path", "清除路径")}
            onClick={() => {
              change("");
              input.current?.focus();
            }}
          >
            <UIIcon name="close" size={14} />
          </button>
        )}
      </form>
      <div className="pick-scroll" ref={scroll}>
        <h3>
          {create
            ? t("Choose parent folder", "选择上级文件夹")
            : t("Folders", "文件夹")}
        </h3>
        <div
          ref={list}
          id={id + "-list"}
          role="listbox"
          aria-label={t("Workspace folders", "工作区文件夹")}
        >
          {filtered.map((name, i) => {
            const path = projectTarget(root, folder, name)!;
            return (
              <div className="pick-row" key={name} role="presentation">
                <button
                  type="button"
                  id={id + "-" + i}
                  role="option"
                  tabIndex={create ? 0 : -1}
                  aria-selected={choice === i}
                  className="pick-item"
                  disabled={!!pending}
                  title={full(path)}
                  onClick={() => {
                    if (create || beforeBrowse) return browse(path);
                    edit();
                    setPickerError("");
                    setActive(i);
                    input.current?.focus({ preventScroll: true });
                  }}
                  onDoubleClick={() => {
                    if (!create && !beforeBrowse) browse(path);
                  }}
                >
                  <UIIcon name="folder" size={16} />
                  <span>{name}</span>
                  {choice === i && <UIIcon name="check" size={15} />}
                </button>
                <button
                  type="button"
                  className="pick-enter"
                  disabled={!!pending}
                  aria-label={t("Browse ", "浏览 ") + name}
                  title={t("Browse ", "浏览 ") + name}
                  onClick={() => browse(path)}
                >
                  <UIIcon name="chevron" size={14} />
                </button>
              </div>
            );
          })}
        </div>
        {!filtered.length && (
          <div className="pick-empty" role="status">
            {listing === undefined
              ? t("Loading folders…", "正在加载文件夹…")
              : listing === null
                ? t(
                    "Cannot list this folder. Go up or refresh to retry.",
                    "无法读取目录，请返回上一级或刷新重试。",
                  )
                : text && !create
                  ? t("No matching folders", "没有匹配的文件夹")
                  : t("No subfolders", "没有子文件夹")}
          </div>
        )}
        {listing?.truncated && (
          <div className="pick-empty">
            {t("Partial list", "仅显示部分目录")}
          </div>
        )}
      </div>
      {pending === "creating" && (
        <div role="status" className="pick-warning">
          {t(
            "Closing stops the switch. The folder may still be created.",
            "关闭后不会切换项目，目录可能仍会创建。",
          )}
        </div>
      )}
      {warning && (
        <div role="alert" id={id + "-error"} className="pick-warning">
          <UIIcon name="warning" size={15} />
          {warning}
          {(exists || (missing && !create)) && (
            <button
              disabled={!!pending}
              onClick={() =>
                exists && target ? void submit(target) : mode(true)
              }
            >
              {exists
                ? t("Use this folder", "使用此目录")
                : t("Create instead", "改为新建")}
            </button>
          )}
        </div>
      )}
      <footer>
        {!beforeBrowse && (
          <button
            className="pick-native"
            disabled={!!pending}
            onClick={pickFolder}
          >
            <UIIcon name="folder" size={15} />
            {picking ? t("Browsing…", "浏览中…") : t("Browse…", "浏览…")}
          </button>
        )}
        <button onClick={() => finishBrowser()}>
          {pending === "creating" ? t("Close", "关闭") : t("Cancel", "取消")}
        </button>
        <button
          className="primary"
          title={selected ? full(selected) : undefined}
          form={id}
          type="submit"
          disabled={disabled}
        >
          {action}
        </button>
      </footer>
    </Modal>
  );
}
