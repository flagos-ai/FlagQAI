import { useDecision } from "./DecisionDialog";
import { Credentials } from "./Credentials";
import { Fragment, useState, useRef, useContext, type ReactNode } from "react";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { WorkspaceTheme } from "./WorkspaceTheme";
import { UIIcon } from "./UIIcon";
import { useLocale } from "./Locale";

type Action =
  | "research"
  | "backups"
  | "diagnostics"
  | "agent"
  | "compute"
  | "guide";
function PartnerLogos() {
  return (
    <div className="fq-partner-logos" aria-label="BAAI and FlagOS">
      <img
        className="fq-partner-baai"
        src="/assets/baai-logo-white.png"
        alt="BAAI 智源研究院"
        title="北京智源人工智能研究院"
        width="93"
        height="30"
      />
      <span className="fq-partner-divider" aria-hidden="true" />
      <img
        className="fq-partner-flagos"
        src="/assets/flagos-logo-white.svg"
        alt="FlagOS"
        title="FlagOS"
        width="80"
        height="24"
      />
    </div>
  );
}
function Choice({
  label,
  options,
  selected,
  choose,
}: {
  label: string;
  options: [string, string];
  selected: boolean;
  choose: (value: boolean) => void;
}) {
  return (
    <div className="fq-pref-row">
      <span>{label}</span>
      <div className="fq-pref-choice" role="group" aria-label={label}>
        {options.map((name, i) => (
          <button
            key={i}
            aria-pressed={selected === !!i}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              const sibling = i ? event.currentTarget.previousElementSibling : event.currentTarget.nextElementSibling;
              if (sibling instanceof HTMLButtonElement) sibling.focus();
            }}
            onClick={() => choose(!!i)}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}
export function WorkspaceSettings({
  slim,
  left,
  monaco,
  collapsed,
  setSlim,
  setLeft,
  setMonaco,
  collapse,
  open,
  close,
}: {
  slim: boolean;
  left: boolean;
  monaco: boolean;
  collapsed: boolean;
  setSlim: (v: boolean) => void;
  setLeft: (v: boolean) => void;
  setMonaco: (v: boolean) => void;
  collapse: (v: boolean) => void;
  open: (action: Action) => void;
  close: () => void;
}) {
  const { theme, toggle } = useContext(WorkspaceTheme);
  const { chinese: cn, change } = useLocale();
  const { ask, decision } = useDecision();
  const [credentials, showCredentials] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().trim().split(/\s+/);
  const clear = () => {
    setQuery("");
    search.current?.focus();
  };
  if (credentials)
    return <Credentials back={() => showCredentials(false)} close={close} />;
  const title = cn ? "工作台设置" : "Workspace settings";
  const link = (action: Action, icon: ReactNode, label: string) => (
    <button className="fq-pref-link" onClick={() => open(action)}>
      {icon}
      <span>{label}</span>
      <UIIcon name="chevron" size={15} />
    </button>
  );
  const filter = (group: string, rows: [string, ReactNode][]) =>
    rows
      .filter(([terms]) =>
        words.every((word) => (group + " " + terms).includes(word)),
      )
      .map(([terms, node]) => <Fragment key={terms}>{node}</Fragment>);
  const appearance = filter("appearance layout 外观与布局", [
    [
      "language english chinese 中文 简体中文 语言",
      <Choice
        label={cn ? "语言 / Language" : "Language / 语言"}
        options={["English", "简体中文"]}
        selected={cn}
        choose={(v) => change(v ? "zh-CN" : "en")}
      />,
    ],
    [
      "theme color dark light 主题 颜色 深色 浅色 暗色",
      <Choice
        label={cn ? "主题" : "Theme"}
        options={cn ? ["浅色", "深色"] : ["Light", "Dark"]}
        selected={theme === "dark"}
        choose={(dark) => {
          if (dark !== (theme === "dark")) toggle();
        }}
      />,
    ],
    [
      "navigation labels icons only sidebar 左侧导航 图标和文字 仅图标 侧栏",
      <Choice
        label={cn ? "左侧导航" : "Navigation"}
        options={cn ? ["图标和文字", "仅图标"] : ["Labels", "Icons only"]}
        selected={slim}
        choose={setSlim}
      />,
    ],
    [
      "agent position dock left right agent 停靠位置 左侧 右侧",
      <Choice
        label={cn ? "Agent 停靠位置" : "Agent position"}
        options={cn ? ["左侧", "右侧"] : ["Left", "Right"]}
        selected={!left}
        choose={(right) => setLeft(!right)}
      />,
    ],
    [
      "code editor monaco basic 代码编辑器 基础",
      <Choice
        label={cn ? "代码编辑器" : "Code editor"}
        options={[cn ? "基础" : "Basic", "Monaco"]}
        selected={monaco}
        choose={setMonaco}
      />,
    ],
    [
      "bottom panel expanded collapsed 底部面板 展开 折叠",
      <Choice
        label={cn ? "底部面板" : "Bottom panel"}
        options={cn ? ["展开", "折叠"] : ["Expanded", "Collapsed"]}
        selected={collapsed}
        choose={collapse}
      />,
    ],
  ]);
  const resetLayout = async () => {
    if (
      !(await ask({
        title: cn ? "恢复默认布局？" : "Reset layout?",
        message: cn
          ? "仅显示导航图标，将 Agent 停靠在右侧并展开底部面板。保留语言、主题、编辑器和草稿。"
          : "Use navigation icons only, dock Agent on the right and expand the bottom panel. Keep your language, theme, editor and drafts.",
        action: cn ? "恢复布局" : "Reset layout",
      }))
    )
      return;
    setSlim(true);
    setLeft(false);
    collapse(false);
    clear();
    body.current?.scrollTo(0, 0);
  };
  const setup = filter("setup help 配置与帮助", [
    [
      "runtime diagnostics agent status disk 运行环境诊断 磁盘 状态",
      link(
        "diagnostics",
        <UIIcon name="workspace" />,
        cn ? "运行环境诊断" : "Runtime diagnostics",
      ),
    ],
    [
      "credentials token api key password 凭证管理 密钥 密码",
      <button className="fq-pref-link" onClick={() => showCredentials(true)}>
        <UIIcon name="lock" />
        <span>{cn ? "凭证管理" : "Credentials"}</span>
        <UIIcon name="chevron" size={15} />
      </button>,
    ],
    [
      "agent models providers api key 模型 供应商 密钥",
      link(
        "agent",
        <UIIcon name="plug" />,
        cn ? "Agent 模型与供应商" : "Agent models & providers",
      ),
    ],
    [
      "compute environment python ssh sdk local remote node 计算环境 本地 远程 节点",
      link(
        "compute",
        <UIIcon name="workspace" />,
        cn ? "计算环境" : "Compute environment",
      ),
    ],
    [
      "research packages 研究 研究包",
      link("research", <UIIcon name="layers" />, cn ? "研究包" : "Research"),
    ],
    [
      "backups restore export import 备份与恢复 导入 导出",
      link("backups", <UIIcon name="restore" />, cn ? "备份与恢复" : "Backups"),
    ],
    [
      "quick start guide tutorial 快速入门 指南 教程",
      link("guide", <UIIcon name="book" />, cn ? "快速入门" : "Quick start"),
    ],
    [
      "reset layout defaults restore 恢复默认布局 重置",
      <button className="fq-pref-link" onClick={resetLayout}>
        <UIIcon name="undo" />
        <span>{cn ? "恢复默认布局" : "Reset layout"}</span>
        <UIIcon name="chevron" size={15} />
      </button>,
    ],
    [
      "about flagqai flagquantum baai flagos 关于 智源",
      <details className="fq-about">
        <summary>{cn ? "关于 FlagQAI" : "About FlagQAI"}</summary>
        <PartnerLogos />
      </details>,
    ],
  ]);
  const total = appearance.length + setup.length;
  return (
    <Modal
      className="fq-pref-dialog fq-settings-search"
      initialFocus={search}
      label={title}
      onClose={close}
      layout="flush"
    >
      {decision}
      <header>
        <h2>{title}</h2>
        <CloseButton
          label={cn ? "关闭设置" : "Close settings"}
          onClick={close}
        />
      </header>
      <div className="fq-pref-filter">
        <UIIcon name="search" size={15} />
        <input
          ref={search}
          type="text"
          role="searchbox"
          aria-label={cn ? "搜索设置" : "Search settings"}
          placeholder={
            cn ? "搜索设置、模型、SSH…" : "Search settings, models, SSH…"
          }
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            body.current?.scrollTo(0, 0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && query) {
              event.preventDefault();
              event.stopPropagation();
              clear();
            }
            if (event.key === "ArrowDown" || event.key === "Enter") {
              event.preventDefault();
              const first = body.current?.querySelector<HTMLElement>(
                'button[aria-pressed="true"], .fq-pref-link, .fq-about summary',
              );
              if (
                event.key === "Enter" &&
                total === 1 &&
                first?.matches(".fq-pref-link, .fq-about summary")
              )
                first.click();
              else first?.focus();
            }
          }}
        />
        <span role="status">
          {query.trim() ? (cn ? total + " 项" : total + " results") : ""}
        </span>
        {query && (
          <CloseButton
            label={cn ? "清空搜索" : "Clear search"}
            title={cn ? "清空搜索 (Esc)" : "Clear search (Esc)"}
            onClick={clear}
          />
        )}
      </div>
      <div ref={body} className="fq-pref-body">
        {appearance.length > 0 && (
          <h3>{cn ? "外观与布局" : "Appearance & layout"}</h3>
        )}
        {appearance}
        {setup.length > 0 && <h3>{cn ? "配置与帮助" : "Setup & help"}</h3>}
        {setup}
        {!total && (
          <div className="fq-pref-empty">
            <strong>{cn ? "未找到匹配的设置" : "No matching settings"}</strong>
            <button onClick={clear}>
              {cn ? "显示全部设置" : "Show all settings"}
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
export function Welcome({
  start,
  dismiss,
}: {
  start: () => void;
  dismiss: () => void;
}) {
  const { chinese: cn, change } = useLocale();
  return (
    <section
      className="fq-welcome"
      aria-label={cn ? "欢迎使用 FlagQAI" : "Welcome to FlagQAI"}
    >
      <PartnerLogos />
      <div>
        <button onClick={start}>
          {cn ? "快速入门" : "Quick start"} <UIIcon name="arrow" size={13} />
        </button>
        <button onClick={() => change(cn ? "en" : "zh-CN")}>
          {cn ? "English" : "简体中文"}
        </button>
        <CloseButton
          title={cn ? "不再显示" : "Dismiss"}
          label={cn ? "关闭入门提示" : "Dismiss welcome"}
          onClick={dismiss}
        />
      </div>
    </section>
  );
}
export function QuickStart({
  close,
  open,
}: {
  close: () => void;
  open: (
    destination: "diagnostics" | "model" | "agent" | "compute" | "experiments",
  ) => void;
}) {
  const { chinese: cn } = useLocale();
  const steps = [
    ["diagnostics", cn ? "检查运行环境" : "Check your setup"],
    ["model", cn ? "打开模型编辑器" : "Open the model editor"],
    ["compute", cn ? "检查计算环境" : "Check your compute environment"],
    ["agent", cn ? "连接 Agent（可选）" : "Connect an Agent (optional)"],
    ["experiments", cn ? "查看实验结果" : "Explore experiments"],
  ] as const;
  return (
    <Modal
      className="fq-pref-dialog"
      layout="flush"
      label={cn ? "FlagQuantum 使用指南" : "FlagQuantum guide"}
      onClose={close}
    >
      <header>
        <h2>{cn ? "快速入门" : "Quick start"}</h2>
        <CloseButton label={cn ? "关闭指南" : "Close guide"} onClick={close} />
      </header>
      <div className="fq-pref-body fq-start-steps">
        {steps.map(([key, label], i) => (
          <button key={key} onClick={() => open(key)}>
            <b>{i + 1}</b>
            <span>
              <strong>{label}</strong>
            </span>
            <UIIcon name="chevron" size={16} />
          </button>
        ))}
      </div>
    </Modal>
  );
}
