import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  sourceTree,
  loadSynthesisFile,
  synthesisFileModel,
  synthesisFilesRevision,
  synthesisFiles,
  type SynthesisFile,
  type SourceFolder,
} from "../state/synthesis-files";
import type { Model } from "../contracts/quantum-workspace";
import { notebookSessions } from "../api/notebook-sessions";
import { UIIcon } from "./UIIcon";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { AgentMarkdown } from "./AgentMarkdown";

import { useLocale } from "./Locale";

const starters = [
  [
    "functions/state_preparation/prepare_bell_state/main.py",
    "Bell state",
    "贝尔态",
  ],
  ["functions/qft/main.py", "Quantum Fourier transform", "量子傅里叶变换"],
  ["algorithms/grover/grover/main.py", "Grover search", "Grover 搜索"],
].map(([path, label, zh]) => ({
  file: synthesisFiles.find((f) => f.path === path),
  label,
  zh,
}));

const topics: Record<string, string> = {
  algorithms: "算法",
  applications: "应用",
  functions: "函数",
  community: "社区",
  tutorials: "教程",
};
const titleCase = (name: string) =>
  name.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

export function SynthesisFileTree({
  selected,
  query,
  onSelect,
  onOpenNotebook,
}: {
  selected?: string;
  query: string;
  onSelect: (model: Model, tab: "preview" | "pinned") => void;
  onOpenNotebook: (id: string) => void;
}) {
  const { chinese: cn } = useLocale();
  const tree = useMemo(() => sourceTree(), []);
  const term = query.trim().toLowerCase();
  const [limit, setLimit] = useState(60);
  useEffect(() => setLimit(60), [term]);
  const matches = useMemo(() => {
    if (!term) return [];
    const words = term.split(/\s+/);
    const featured = starters
      .filter(
        (s) => s.label.toLowerCase().includes(term) || s.zh.includes(term),
      )
      .map((s) => s.file);
    const rank = (f: SynthesisFile) =>
      f.path.toLowerCase() === term
        ? 0
        : featured.includes(f)
          ? 1
          : f.path.endsWith("/main.py")
            ? 2
            : f.notebookId
              ? 3
              : f.path.endsWith(".py")
                ? 4
                : 5;
    return synthesisFiles
      .filter(
        (f) =>
          featured.includes(f) ||
          words.every((word) => f.path.toLowerCase().includes(word)),
      )
      .sort((a, b) => rank(a) - rank(b) || a.path.length - b.path.length);
  }, [term]);
  const [expanded, setExpanded] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem("fq-synthesis-files-expanded-v1") || "[]",
      );
      return Array.isArray(saved)
        ? saved.filter((value) => typeof value === "string")
        : [];
    } catch {
      return [];
    }
  });

  const [loading, setLoading] = useState("");
  const [error, setError] = useState<{ path: string; message: string }>();
  const [preview, setPreview] = useState<{
    file: SynthesisFile;
    text?: string;
  }>();
  const current = useRef<AbortController | undefined>(undefined);
  const notebookRequests = useRef(new Map<string, string>());
  useEffect(() => () => current.current?.abort(), []);
  const toggle = (path: string) => {
    const next = expanded.includes(path)
      ? expanded.filter((value) => value !== path)
      : [...expanded, path];
    setExpanded(next);
    try {
      localStorage.setItem(
        "fq-synthesis-files-expanded-v1",
        JSON.stringify(next),
      );
    } catch {
      /* Navigation remains available. */
    }
  };
  const open = async (file: SynthesisFile, pinned: boolean) => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setLoading(file.path);
    setError(undefined);
    try {
      if (file.notebookId) {
        // A source-bound session preserves older saved notebooks and local drafts.
        const key = `fq-synthesis-notebook-v1:${file.path}:${file.sha256}`;
        let request = notebookRequests.current.get(key);
        if (!request) {
          try {
            request = localStorage.getItem(key) || undefined;
          } catch {
            /* Use the in-memory receipt. */
          }
          if (!request || !/^[a-f0-9]{32}$/.test(request))
            request = crypto.randomUUID().replaceAll("-", "");
          notebookRequests.current.set(key, request);
          try {
            localStorage.setItem(key, request);
          } catch {
            /* Same-tab retries retain the receipt. */
          }
        }
        const copy = await notebookSessions.open(file.notebookId, request);
        if (!controller.signal.aborted) onOpenNotebook("import:" + copy.id);
      } else if (file.path.endsWith(".png")) {
        setPreview({ file });
      } else {
        const source = await loadSynthesisFile(file, controller.signal);
        if (controller.signal.aborted) return;
        if (file.path.endsWith(".py"))
          onSelect(
            synthesisFileModel(file, source),
            pinned ? "pinned" : "preview",
          );
        else setPreview({ file, text: source });
      }
    } catch (problem) {
      if (!controller.signal.aborted)
        setError({ path: file.path, message: String(problem) });
    } finally {
      if (!controller.signal.aborted) setLoading("");
    }
  };
  const renderFile = (file: SynthesisFile, label?: string) => (
    <Fragment key={file.path}>
      <button
        className="fq-source-row fq-source-file"
        title={file.path}
        aria-label={label || file.path}
        aria-current={
          (preview?.file.path ?? selected) === file.path ? "true" : undefined
        }
        aria-busy={loading === file.path}
        onClick={(e) => void open(file, e.detail >= 2)}
      >
        <UIIcon
          name={
            file.notebookId
              ? "book"
              : file.path.endsWith(".py")
                ? "code"
                : "file"
          }
          size={14}
        />
        <span>
          {label || file.path.split("/").at(-1)}
          {term && file.path.includes("/") && (
            <small dir="auto">
              {file.path.slice(0, file.path.lastIndexOf("/"))}
            </small>
          )}
        </span>
        {loading === file.path && <small role="status">Opening…</small>}
      </button>
      {error?.path === file.path && (
        <small className="fq-source-problem" role="alert">
          {error.message}
        </small>
      )}
    </Fragment>
  );
  const render = (node: SourceFolder): React.ReactNode => (
    <>
      {node.folders.map((folder) => {
        const visible = expanded.includes(folder.path);
        return (
          <div className="fq-source-folder" key={folder.path}>
            <button
              className="fq-source-row fq-source-folder-toggle"
              aria-expanded={visible}
              title={folder.path}
              aria-label={(cn && topics[folder.path]) || folder.name}
              onClick={() => toggle(folder.path)}
            >
              <UIIcon
                name="chevron"
                size={12}
                className={visible ? "expanded" : ""}
              />
              <UIIcon name="folder" size={15} />
              <span>
                {(cn && topics[folder.path]) || titleCase(folder.name)}
              </span>
            </button>
            {visible && (
              <div className="fq-source-children">{render(folder)}</div>
            )}
          </div>
        );
      })}
      {node.path && node.files.map((file) => renderFile(file))}
    </>
  );
  const group = (id: string, label: string, files: SynthesisFile[]) => {
    const visible = expanded.includes(id);
    return (
      <div key={id}>
        <button
          className="fq-source-row fq-source-folder-toggle"
          aria-expanded={visible}
          aria-label={label}
          onClick={() => toggle(id)}
        >
          <UIIcon
            name="chevron"
            size={12}
            className={visible ? "expanded" : ""}
          />
          <UIIcon name={id === ":docs" ? "book" : "code"} size={15} />
          <span>{label}</span>
          <small>{files.length}</small>
        </button>
        {visible && (
          <div className="fq-source-children">
            {files.map((file) => renderFile(file))}
          </div>
        )}
      </div>
    );
  };
  return (
    <section
      className="fq-source-library"
      aria-label="FlagQuantum synthesis files"
    >
      {term ? (
        <>
          <h3>
            {cn ? "匹配文件" : "Matching files"} <small>{matches.length}</small>
          </h3>
          {!matches.length && (
            <p role="status">
              {cn ? "没有匹配的文件。" : "No matching files."}
            </p>
          )}
          <div className="fq-example-results">
            {matches.slice(0, limit).map((file) => renderFile(file))}
            {limit < matches.length && (
              <button
                className="fq-source-row"
                onClick={() => setLimit((n) => n + 60)}
              >
                {cn ? "显示更多" : "Show more"} · {matches.length - limit}
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <h3>{cn ? "快速开始" : "Quick start"}</h3>
          <div className="fq-example-starters">
            {starters.map(
              ({ file, label, zh }) =>
                file && renderFile(file, cn ? zh : label),
            )}
          </div>
          <h3>{cn ? "按主题浏览" : "Browse by topic"}</h3>
          {render(tree)}
          <h3 title={synthesisFilesRevision}>
            {cn ? "参考资料" : "Reference"}
          </h3>
          {group(
            ":scripts",
            cn ? "辅助脚本" : "Helper scripts",
            tree.files.filter((f) => f.path.endsWith(".py")),
          )}
          {group(
            ":docs",
            cn ? "文档与许可" : "Docs & licenses",
            tree.files.filter((f) => !f.path.endsWith(".py")),
          )}
        </>
      )}
      {preview && (
        <Modal
          className="fq-source-preview"
          label={preview.file.path}
          onClose={() => setPreview(undefined)}
        >
          <header>
            <h2>{preview.file.path}</h2>
            <CloseButton
              label="Close file"
              onClick={() => setPreview(undefined)}
            />
          </header>
          {preview.file.path.endsWith(".png") ? (
            <img src={preview.file.url} alt={preview.file.path} />
          ) : preview.file.path.endsWith(".md") ? (
            <AgentMarkdown text={preview.text || ""} />
          ) : (
            <pre>{preview.text}</pre>
          )}
          <a
            href={preview.file.url}
            download={preview.file.path.split("/").at(-1)}
          >
            Download original file
          </a>
        </Modal>
      )}
    </section>
  );
}
