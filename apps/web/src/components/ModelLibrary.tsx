import { useLocale } from "./Locale";

import { SynthesisExamples } from "./SynthesisExamples";
import type { ProgramSnapshot } from "../contracts/quantum-workspace";
import { SynthesisFileTree } from "./SynthesisFileTree";
import { ToolbarMenu } from "./ToolbarMenu";
import { ModelFolderLibrary } from "./ModelFolderLibrary";
import { modelFolderTree } from "../state/model-folders";
import {
  synthesisExamples,
  synthesisExampleCopy,
} from "../state/synthesis-catalog";
import { UIIcon } from "./UIIcon";
import { CodeExample } from "./CodeExample";
import { useEffect, useRef, useState } from "react";
import type { Model, WorkspaceAction } from "../contracts/quantum-workspace";
import {
  pythonExamples as examples,
  interpretPythonPrompt as interpretPrompt,
} from "../state/python-templates";

const presets = [
  ["Bell pair", "贝尔态", "2 qubits", "2 个量子比特"],
  ["GHZ state", "GHZ 态", "3 qubits", "3 个量子比特"],
  ["Quantum arithmetic", "量子算术", "3x + 2", "3x + 2", "3*x + 2"],
];

function TemplateGlyph({ index }: { index: number }) {
  if (index === 2) return <UIIcon name="code" size={18} />;
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      {index === 0 ? (
        <>
          <path d="M2 6h20M2 18h6m8 0h6M12 6v16" />
          <circle cx="12" cy="6" r="2" fill="currentColor" />
          <circle cx="12" cy="18" r="4" />
          <path d="M8 18h8" />
        </>
      ) : (
        <>
          <path d="M2 4h20M2 12h20M2 20h20M7 4v11M17 12v11" />
          <circle cx="7" cy="4" r="1.6" fill="currentColor" />
          <circle cx="17" cy="12" r="1.6" fill="currentColor" />
          <circle cx="7" cy="12" r="3" />
          <circle cx="17" cy="20" r="3" />
        </>
      )}
    </svg>
  );
}

export function ModelLibrary({
  activeExample,
  models,
  programs = [],
  folders,
  dispatch,
  onSelect,
  onUpload,
  busy,
  importing,
  projectPanel,
  libraryRequest,
  onOpenNotebook,
}: {
  activeExample?: string;
  onOpenNotebook: (id: string) => void;
  onCreateNotebook: (
    id: string,
    request: string,
  ) => Promise<boolean | undefined>;
  projectPanel?: React.ReactNode;
  libraryRequest?: { tab: "project" | "models" };
  busy?: boolean;
  importing?: boolean;
  models: Model[];
  programs?: ProgramSnapshot[];
  folders?: string[];
  dispatch: (action: WorkspaceAction) => void;
  onSelect: (model: Model, tab?: "saved" | "preview" | "pinned") => void;
  onUpload: (file: File) => void;
}) {
  const { t: tr, chinese: cn } = useLocale();
  const [tab, setTab] = useState<"models" | "templates" | "project">(() => {
      if (libraryRequest) return libraryRequest.tab;
      try {
        const saved = localStorage.getItem("fq-model-library-tab-v1");
        if (
          saved === "models" ||
          saved === "templates" ||
          (saved === "project" && projectPanel)
        )
          return saved;
      } catch {
        /* Use the default library. */
      }
      return projectPanel ? "project" : "models";
    }),
    [libraryView, setLibraryView] = useState<"files" | "examples">(() => {
      try {
        return localStorage.getItem("fq-model-library-view-v1") === "examples"
          ? "examples"
          : "files";
      } catch {
        return "files";
      }
    }),
    [query, setQuery] = useState(""),
    [prompt, setPrompt] = useState(""),
    [candidate, setCandidate] = useState<Model | null>(null);
  const [attempted, setAttempted] = useState(false);
  function preview(text: string) {
    setPrompt(text);
    setAttempted(true);
    setCandidate(interpretPrompt(text) || null);
  }
  const upload = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const term = query.trim().toLowerCase();
  const folderPaths = modelFolderTree(models, folders);
  const folderMatches = term
    ? modelFolderTree(models, folders, term)
    : folderPaths;
  useEffect(() => {
    try {
      localStorage.setItem("fq-model-library-view-v1", libraryView);
    } catch {
      /* Navigation remains usable without storage. */
    }
  }, [libraryView]);
  const clearSearch = () => {
    setQuery("");
    search.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    try {
      localStorage.setItem("fq-model-library-tab-v1", tab);
    } catch {
      /* Tab switching still works without storage. */
    }
  }, [tab]);
  useEffect(() => {
    if (!libraryRequest) return;
    setTab(libraryRequest.tab);
    if (libraryRequest.tab === "models") {
      setLibraryView("files");
      setQuery("");
    }
  }, [libraryRequest]);
  return (
    <>
      <div className="fq-tabs fq-model-library-tabs">
        {projectPanel && (
          <button
            aria-pressed={tab === "project"}
            className={tab === "project" ? "active" : ""}
            onClick={() => setTab("project")}
          >
            {tr("Project")}
          </button>
        )}
        <button
          aria-pressed={tab === "models"}
          className={tab === "models" ? "active" : ""}
          onClick={() => setTab("models")}
        >
          {tr("Models")}
        </button>
        <button
          aria-pressed={tab === "templates"}
          className={tab === "templates" ? "active" : ""}
          onClick={() => setTab("templates")}
        >
          {tr("Templates")}
        </button>
      </div>
      {tab === "project" ? (
        projectPanel
      ) : tab === "models" ? (
        <div className="fq-library-body fq-model-library">
          <div className="fq-model-library-tools">
            <div className="fq-library-create-row">
              <ToolbarMenu
                label={cn ? "新建模型" : "New Model"}
                closeOnSelect
                trigger={
                  <>
                    <UIIcon name="plus" size={14} />
                    <span>{cn ? "新建模型" : "New Model"}</span>
                    <UIIcon name="chevron" size={12} />
                  </>
                }
              >
                <button
                  onClick={() =>
                    onSelect({
                      name: "Untitled Model",
                      source: examples[0].source,
                      language: "python",
                      pythonStyle: "gates",
                    })
                  }
                >
                  {cn ? "门级电路" : "Gate-level circuit"}
                </button>
                <button
                  onClick={() => {
                    const starter = synthesisExamples.find(
                      (item) => item.id === "functions/qft" && item.source,
                    );
                    if (starter)
                      onSelect({
                        ...synthesisExampleCopy(starter, models),
                        pythonStyle: "synthesis",
                      });
                  }}
                >
                  {cn ? "高层综合" : "High-level synthesis"}
                </button>
              </ToolbarMenu>
              <button
                className="fq-model-import"
                aria-label="Import model or experiment"
                title="Import Python / OpenQASM (up to 32 KiB) or .fqx (up to 16 MiB)"
                disabled={busy || importing}
                onClick={() => upload.current?.click()}
              >
                <UIIcon name="upload" size={14} />
                <span>{importing ? tr("Importing…") : tr("Import")}</span>
              </button>
            </div>
            <input
              hidden
              type="file"
              ref={upload}
              accept=".qasm,.txt,.py,.fqx"
              onChange={(e) => {
                if (e.target.files?.[0]) onUpload(e.target.files[0]);
                e.target.value = "";
              }}
            />
            <div className="fq-library-search">
              <UIIcon name="search" size={15} />
              <input
                ref={search}
                aria-label={tr("Search models")}
                placeholder={cn ? "搜索" : "Search…"}
                value={query}
                maxLength={128}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") return;
                  if (event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.stopPropagation();
                  } else if (query) {
                    event.preventDefault();
                    event.stopPropagation();
                    clearSearch();
                  }
                }}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button
                  className="fq-control-icon"
                  aria-label="Clear model search"
                  title="Clear search (Esc)"
                  onClick={clearSearch}
                >
                  <UIIcon name="close" size={14} />
                </button>
              )}
            </div>
          </div>
          <div
            className="fq-library-view-switch"
            role="group"
            aria-label="Model library view"
          >
            <button
              aria-pressed={libraryView === "files"}
              onClick={() => {
                setLibraryView("files");
                setQuery("");
              }}
            >
              {cn ? "我的文件" : "My files"}
            </button>
            <button
              aria-pressed={libraryView === "examples"}
              onClick={() => {
                setLibraryView("examples");
                setQuery("");
              }}
            >
              {cn ? "示例" : "Examples"}
            </button>
          </div>
          {(term || libraryView === "files") &&
            (!term || folderMatches.length > 0) && (
              <ModelFolderLibrary
                models={models}
                tree={folderMatches}
                paths={folderPaths}
                searching={!!term}
                onSelect={(model) => onSelect(model, "saved")}
                dispatch={dispatch}
              />
            )}
          {(term || libraryView === "examples") && (
            <>
              <SynthesisFileTree
                selected={activeExample}
                query={query}
                onSelect={onSelect}
                onOpenNotebook={onOpenNotebook}
              />
            </>
          )}
        </div>
      ) : (
        <div className="fq-library-body fq-template-library">
          <h2>{cn ? "电路模板" : "Circuit templates"}</h2>
          <div className="fq-preset-list">
            {presets.map(([name, title, hint, hintZh, text = name], index) => (
              <button
                key={text}
                aria-pressed={!!candidate && prompt === text}
                onClick={() => preview(text)}
              >
                <span className="fq-preset-icon">
                  <TemplateGlyph index={index} />
                </span>
                <span>
                  {cn ? title : name}
                  <small>{cn ? hintZh : hint}</small>
                </span>
                <UIIcon name="chevron" size={14} />
              </button>
            ))}
          </div>
          <form
            className="fq-template-input"
            onSubmit={(e) => {
              e.preventDefault();
              if (prompt.trim()) preview(prompt);
            }}
          >
            <label>
              {cn ? "模板表达式" : "Template expression"}
              <textarea
                aria-label={cn ? "模板表达式" : "Template description"}
                rows={2}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    if (prompt.trim()) preview(prompt);
                  }
                }}
                value={prompt}
                onChange={(e) => {
                  setPrompt(e.target.value);
                  setCandidate(null);
                  setAttempted(false);
                }}
                placeholder="Bell, GHZ, 3*x + 2"
              />
            </label>
            {candidate ? (
              <button
                type="button"
                key="apply"
                className="primary"
                onClick={() => onSelect(candidate)}
              >
                {tr("Apply model →")}
              </button>
            ) : (
              <button type="submit" key="generate" disabled={!prompt.trim()}>
                {cn ? "生成模型 →" : "Generate model →"}
              </button>
            )}
          </form>
          {candidate ? (
            <CodeExample
              key={candidate.name}
              title={candidate.name}
              code={candidate.source}
              language="python"
            />
          ) : attempted ? (
            <p role="alert">
              {cn
                ? "未匹配到模板。请使用 Bell、GHZ 或 a*x + b，a 为 1–7，b 为 0–3。"
                : "No matching local template. Try Bell, GHZ, or a*x + b with a from 1–7 and b from 0–3."}
            </p>
          ) : (
            <p>
              Choose a supported template, then review and apply its source.
            </p>
          )}
          <SynthesisExamples
            programs={programs}
            dispatch={dispatch}
            onSelect={onSelect}
          />
        </div>
      )}
      <footer>
        {tab === "project"
          ? tr("Local project files · browser drafts retained")
          : tab === "templates"
            ? cn
              ? "本地生成 · 应用前可预览源码"
              : "Local templates · Preview before applying"
            : libraryView === "examples"
              ? cn
                ? "单击预览 · 双击固定 Python 文件"
                : "Click to preview · Double-click to pin Python"
              : tr("Models stored locally")}
      </footer>
    </>
  );
}
