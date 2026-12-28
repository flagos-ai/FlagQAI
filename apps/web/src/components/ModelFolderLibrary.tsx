import { useLocale } from "./Locale";
import { pythonStyleLabels, validPythonStyle } from "../state/python-style";
import { useRef, useState, useId } from "react";
import type { Model, WorkspaceAction } from "../contracts/quantum-workspace";
import {
  defaultModelFolders,
  modelFolder,
  modelKey,
  normalizeModelFolder,
  type ModelFolderNode,
} from "../state/model-folders";
import { UIIcon } from "./UIIcon";

export function ModelFolderLibrary({
  models,
  tree,
  paths,
  searching,
  onSelect,
  dispatch,
}: {
  models: Model[];
  tree: ModelFolderNode[];
  paths: ModelFolderNode[];
  searching: boolean;
  onSelect: (model: Model) => void;
  dispatch: (action: WorkspaceAction) => void;
}) {
  const { t: tr, chinese: cn } = useLocale();
  const [collapsed, setCollapsed] = useState<string[]>(() => {
    try {
      const value = JSON.parse(
        localStorage.getItem("fq-model-folders-collapsed-v1") || "[]",
      );
      return Array.isArray(value)
        ? value.filter((item) => typeof item === "string")
        : [];
    } catch {
      return [];
    }
  });
  const [editing, setEditing] = useState<{ model?: Model; path: string }>();
  const origin = useRef<HTMLElement | null>(null);
  const entry = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const [error, setError] = useState("");
  const options = new Set(defaultModelFolders);
  const collect = (nodes: ModelFolderNode[]) =>
    nodes.forEach((node) => {
      options.add(node.path);
      collect(node.children);
    });
  collect(paths);
  const dismiss = () => {
    setEditing(undefined);
    origin.current?.focus({ preventScroll: true });
  };
  const edit = (trigger: HTMLButtonElement, model?: Model) => {
    origin.current = trigger;
    setEditing({ model, path: model ? modelFolder(model) : "" });
    setError("");
  };
  const rememberCollapsed = (next: string[]) => {
    setCollapsed(next);
    try {
      localStorage.setItem(
        "fq-model-folders-collapsed-v1",
        JSON.stringify(next),
      );
    } catch {
      /* Tree remains usable without storage. */
    }
  };
  const render = (nodes: ModelFolderNode[]) =>
    nodes.map((node) => {
      const expanded = searching || !collapsed.includes(node.path);
      return (
        <div key={node.path} className="fq-model-folder">
          <button
            className="fq-model-folder-toggle"
            aria-expanded={expanded}
            aria-disabled={searching}
            onClick={() => {
              if (!searching)
                rememberCollapsed(
                  expanded
                    ? [...collapsed, node.path]
                    : collapsed.filter((item) => item !== node.path),
                );
            }}
            title={node.path}
          >
            <svg
              className="fq-model-folder-chevron"
              data-expanded={expanded}
              aria-hidden="true"
              viewBox="0 0 16 16"
            >
              <path d="m6 4 4 4-4 4" />
            </svg>
            <UIIcon name="folder" size={15} />
            <span>{node.name}</span>
            <small>{node.count}</small>
          </button>
          {expanded && (
            <div className="fq-model-folder-contents">
              {render(node.children)}
              {node.models.map((model) => {
                const style =
                  model.language === "python" &&
                  validPythonStyle(model.pythonStyle);
                return (
                  <div className="fq-model-folder-file" key={modelKey(model)}>
                    <button
                      className="fq-library-card"
                      onClick={() => onSelect(model)}
                      title={`${model.name} · ${model.language === "python" ? "Python" : "OpenQASM"}${style ? " · " + pythonStyleLabels[style] : ""}${model.reviewOrigin ? " · Reviewed snapshot" : ""}`}
                    >
                      <span className="fq-library-title">
                        <UIIcon name="file" size={14} />
                        <span>{model.name}</span>
                      </span>
                    </button>
                    <button
                      className="fq-control-icon fq-model-folder-move"
                      aria-label={cn ? "移动到文件夹" : "Move to folder"}
                      aria-description={model.name}
                      title={cn ? "移动到文件夹" : "Move to folder"}
                      onClick={(e) => edit(e.currentTarget, model)}
                    >
                      <UIIcon name="tree" size={14} />
                    </button>
                  </div>
                );
              })}
              {!node.count && !node.children.length && (
                <small className="fq-model-folder-empty">
                  {cn ? "暂无模型" : "No models"}
                </small>
              )}
            </div>
          )}
        </div>
      );
    });
  return (
    <section
      className="fq-model-library-group"
      aria-label={cn ? "我的模型" : "My models"}
    >
      <div className="fq-model-folders-heading">
        <strong>
          {cn ? "模型" : "Models"} <small>{models.length}</small>
        </strong>
        <button
          aria-label={cn ? "新建模型文件夹" : "New model folder"}
          title={
            cn
              ? "新建文件夹，用 / 分隔层级"
              : "New folder; use / for nested folders"
          }
          onClick={(e) => edit(e.currentTarget)}
        >
          <UIIcon name="plus" size={14} />
          <span>{cn ? "新建文件夹" : "New folder"}</span>
        </button>
      </div>
      {editing && (
        <form
          className="fq-model-folder-form"
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) {
              if (event.key === "Enter") event.preventDefault();
              return;
            }
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              dismiss();
            }
          }}
          onSubmit={(event) => {
            event.preventDefault();
            const path = normalizeModelFolder(editing.path);
            if (!path) {
              setError(
                cn
                  ? "请输入 1 至 8 层文件夹名，用 / 分隔，不能使用 . 或 ..。"
                  : "Use 1–8 folder names separated by /. Avoid . or .. segments.",
              );
              return;
            }
            if (!editing.model && options.has(path)) {
              setError(
                cn
                  ? "文件夹已存在，请更改名称。"
                  : "Folder already exists. Choose another name.",
              );
              entry.current?.select();
              return;
            }
            dispatch(
              editing.model
                ? {
                    type: "model-folder-move",
                    key: modelKey(editing.model),
                    path,
                  }
                : { type: "model-folder-create", path },
            );
            rememberCollapsed(
              collapsed.filter(
                (item) => path !== item && !path.startsWith(item + "/"),
              ),
            );
            dismiss();
          }}
        >
          <label>
            {editing.model
              ? (cn ? "移动 " : "Move ") + editing.model.name
              : cn
                ? "新建文件夹"
                : "New folder"}
            <input
              autoFocus
              aria-label={cn ? "模型文件夹路径" : "Model folder path"}
              ref={entry}
              aria-invalid={!!error}
              aria-describedby={error ? errorId : undefined}
              onFocus={(e) => e.target.select()}
              autoComplete="off"
              maxLength={240}
              placeholder="Research / QAOA"
              value={editing.path}
              onChange={(event) => {
                setError("");
                setEditing({ ...editing, path: event.target.value });
              }}
            />
          </label>
          {editing.model && (
            <section
              className="fq-move-targets"
              aria-label={cn ? "目标文件夹" : "Destination folders"}
            >
              {[...options].map((path) => (
                <button
                  type="button"
                  key={path}
                  title={path}
                  aria-pressed={editing.path === path}
                  onClick={() => {
                    setError("");
                    setEditing({ ...editing, path });
                  }}
                >
                  <UIIcon name="folder" size={14} />
                  <span>{path}</span>
                  {editing.path === path && <UIIcon name="check" size={13} />}
                </button>
              ))}
            </section>
          )}
          {error && (
            <small id={errorId} role="alert">
              {error}
            </small>
          )}
          <div>
            <button
              type="submit"
              disabled={
                !editing.path.trim() ||
                (!!editing.model &&
                  normalizeModelFolder(editing.path) ===
                    modelFolder(editing.model))
              }
            >
              {editing.model ? (cn ? "移动" : "Move") : cn ? "创建" : "Create"}
            </button>
            <button type="button" onClick={dismiss}>
              {tr("Cancel")}
            </button>
          </div>
        </form>
      )}
      {!tree.length && !editing && (
        <div className="fq-model-empty">
          <UIIcon name="folder" size={24} />
          <strong>{cn ? "暂无模型" : "No saved models"}</strong>
        </div>
      )}
      {render(tree)}
    </section>
  );
}
