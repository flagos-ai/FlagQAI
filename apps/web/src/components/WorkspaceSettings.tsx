import { Credentials } from "./Credentials";
import { useState, useContext, type ReactNode } from "react";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { WorkspaceTheme } from "./WorkspaceTheme";
import { UIIcon } from "./UIIcon";
import { useLocale } from "./Locale";

type Action = "diagnostics" | "agent" | "compute" | "guide";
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
  const [credentials, showCredentials] = useState(false);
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
  return (
    <Modal
      className="fq-pref-dialog"
      label={title}
      onClose={close}
      layout="flush"
    >
      <header>
        <h2>{title}</h2>
        <CloseButton
          label={cn ? "关闭设置" : "Close settings"}
          onClick={close}
        />
      </header>
      <div className="fq-pref-body">
        <h3>{cn ? "外观与布局" : "Appearance & layout"}</h3>
        <Choice
          label={cn ? "语言 / Language" : "Language / 语言"}
          options={["English", "简体中文"]}
          selected={cn}
          choose={(v) => change(v ? "zh-CN" : "en")}
        />
        <Choice
          label={cn ? "主题" : "Theme"}
          options={cn ? ["浅色", "深色"] : ["Light", "Dark"]}
          selected={theme === "dark"}
          choose={(dark) => {
            if (dark !== (theme === "dark")) toggle();
          }}
        />
        <Choice
          label={cn ? "左侧导航" : "Navigation"}
          options={cn ? ["图标和文字", "仅图标"] : ["Labels", "Icons only"]}
          selected={slim}
          choose={setSlim}
        />
        <Choice
          label={cn ? "Agent 停靠位置" : "Agent position"}
          options={cn ? ["左侧", "右侧"] : ["Left", "Right"]}
          selected={!left}
          choose={(right) => setLeft(!right)}
        />
        <Choice
          label={cn ? "代码编辑器" : "Code editor"}
          options={[cn ? "基础" : "Basic", "Monaco"]}
          selected={monaco}
          choose={setMonaco}
        />
        <Choice
          label={cn ? "底部面板" : "Bottom panel"}
          options={cn ? ["展开", "折叠"] : ["Expanded", "Collapsed"]}
          selected={collapsed}
          choose={collapse}
        />
        <h3>{cn ? "配置与帮助" : "Setup & help"}</h3>
        {link("diagnostics", <UIIcon name="workspace" />, cn ? "运行环境诊断" : "Runtime diagnostics")}
        <button className="fq-pref-link" onClick={() => showCredentials(true)}>
          <UIIcon name="lock" />
          <span>{cn ? "凭证管理" : "Credentials"}</span>
          <UIIcon name="chevron" size={15} />
        </button>
        {link(
          "agent",
          <UIIcon name="plug" />,
          cn ? "Agent 模型与供应商" : "Agent models & providers",
        )}
        {link(
          "compute",
          <UIIcon name="workspace" />,
          cn ? "计算环境" : "Compute environment",
        )}
        {link("guide", <UIIcon name="book" />, cn ? "快速入门" : "Quick start")}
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
      <div>
        <strong>{cn ? "首次使用 FlagQAI？" : "New to FlagQAI?"}</strong>
        <CloseButton
          title={cn ? "不再显示" : "Dismiss"}
          label={cn ? "关闭入门提示" : "Dismiss welcome"}
          onClick={dismiss}
        />
      </div>
      <p>
        {cn
          ? "用内置示例运行第一个量子电路，或连接自己的 Agent。"
          : "Try a sample circuit or connect your own Agent."}
      </p>
      <div>
        <button onClick={start}>
          {cn ? "快速入门" : "Quick start"} <UIIcon name="arrow" size={13} />
        </button>
        <button onClick={() => change(cn ? "en" : "zh-CN")}>
          {cn ? "English" : "简体中文"}
        </button>
      </div>
    </section>
  );
}
export function QuickStart({
  close,
  open,
}: {
  close: () => void;
  open: (destination: "diagnostics" | "model" | "agent" | "compute" | "experiments") => void;
}) {
  const { chinese: cn } = useLocale();
  const steps = [
    [
      "diagnostics",
      cn ? "检查运行环境" : "Check your setup",
      cn ? "查看 Agent、模型、计算环境和可用空间。" : "Check the Agent, model configuration, compute environment and disk space.",
    ],
    [
      "model",
      cn ? "打开模型编辑器" : "Open the model editor",
      cn
        ? "首次打开时可以直接查看贝尔态示例。检查代码后点击「运行 Python」，在底部查看输出。"
        : "The starter file prepares a Bell pair. Review your code, then choose Run Python to see output below.",
    ],
    [
      "compute",
      cn ? "检查计算环境" : "Check your compute environment",
      cn
        ? "选择本地或 SSH 环境。运行前可检查 Python 和 FlagQuantum 是否可用。"
        : "Choose local or SSH and check Python and FlagQuantum before running.",
    ],
    [
      "agent",
      cn ? "连接 Agent（可选）" : "Connect an Agent (optional)",
      cn
        ? "选择框架、配置供应商和模型，再开启新对话。运行示例无需模型密钥。"
        : "Choose a backend, provider and model, then start a chat. Sample circuits need no model key.",
    ],
    [
      "experiments",
      cn ? "查看实验结果" : "Explore experiments",
      cn
        ? "查看和比较研究结果，或到队列创建研究。"
        : "Inspect and compare studies, or start a study in Queue.",
    ],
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
        {steps.map(([key, label, detail], i) => (
          <button key={key} onClick={() => open(key)}>
            <b>{i + 1}</b>
            <span>
              <strong>{label}</strong>
              <small>{detail}</small>
            </span>
            <UIIcon name="chevron" size={16} />
          </button>
        ))}
        <p>
          {cn
            ? "在编辑器中编写 OpenQASM，在综合或电路页打开运行配置，在任务页查看结果。"
            : "Write OpenQASM in Editor. Open Run setup from Editor, Synthesis or Circuits and review results in Jobs."}
        </p>
      </div>
    </Modal>
  );
}
