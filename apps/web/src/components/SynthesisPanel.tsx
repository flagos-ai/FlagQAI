import { ChipSelector } from "./SynthesisChip";
import { hardwareError, withoutSwap } from "../state/synthesis-hardware";
import { savedOptimizationPair } from "../state/synthesis-evidence";
import {
  synthOptimizationSource,
  synthOptimizationTaskName,
} from "../tasks/synth-optimization.mjs";

import {
  synthValidationSource,
  synthValidationTaskName,
} from "../tasks/synth-constraints.mjs";
import { ScientificSynthesis } from "../components/ScientificSynthesis";

import { useLocale } from "./Locale";
import { UIIcon } from "./UIIcon";
import type {
  WorkspaceState,
  WorkspaceAction,
} from "../contracts/quantum-workspace";
import type { Studio } from "../hooks/useSynthesisStudio";
import type { Recipe } from "../state/synthesis-recipe";

export function SynthesisPanel({
  studio,
  state,
  dispatch,
  backend,
  disabled,
}: {
  studio: Studio;
  state: WorkspaceState;
  dispatch: React.Dispatch<WorkspaceAction>;
  backend?: string;
  disabled: boolean;
}) {
  const { chinese: cn } = useLocale();
  const { settings, select, drafts, draft, create } = studio;
  const optimized = savedOptimizationPair(state.programs);
  return (
    <>
      <div className="fq-pane-title">{cn ? "高层语义编程" : "Synthesis"}</div>
      <div className="fq-library-body fq-synth-config">
        <fieldset disabled={disabled}>
          <legend>{cn ? "我的程序" : "My programs"}</legend>
          <button
            className="fq-synth-new"
            onClick={() =>
              create(
                "polynomial",
                "def main(x: int, y: int) -> int:\n    return x + y\n",
                cn ? "未命名程序" : "Untitled program",
              )
            }
          >
            <UIIcon name="plus" size={16} />
            {cn ? "新建程序" : "New program"}
          </button>
          {drafts.map((d) => (
            <button
              key={d.id}
              title={d.name}
              aria-pressed={draft?.id === d.id}
              onClick={() => select(d.settings.input, d)}
            >
              <UIIcon name="file" size={15} />
              <span>{d.name}</span>
            </button>
          ))}
          <button
            aria-pressed={settings.input === "editor"}
            onClick={() => select("editor")}
          >
            <UIIcon name="code" size={16} />
            <span>
              {cn ? "当前编辑器" : "Current editor"}
              <small title={state.name}>{state.name}</small>
            </span>
          </button>
        </fieldset>
        <fieldset disabled={disabled}>
          <legend>{cn ? "高层语义示例" : "High-level examples"}</legend>
          {(["qft", "polynomial", "ghz"] as Recipe[]).map((k) => (
            <button
              key={k}
              title={
                k === "polynomial"
                  ? "x² + y"
                  : k === "qft"
                    ? "qft · @qfunc"
                    : "prepare_ghz_state"
              }
              aria-pressed={!draft && k === settings.input}
              onClick={() => select(k)}
            >
              <UIIcon
                name={k === "qft" ? "circuit" : k === "ghz" ? "tree" : "layers"}
                size={16}
              />
              <span>
                {k === "qft"
                  ? cn
                    ? "量子傅里叶变换"
                    : "Fourier transform"
                  : k === "ghz"
                    ? cn
                      ? "GHZ 态"
                      : "GHZ state"
                    : cn
                      ? "多项式"
                      : "Polynomial"}
              </span>
            </button>
          ))}
        </fieldset>
        <section className="fq-synth-lab">
          <h2>{cn ? "验证示例" : "Verification examples"}</h2>
          <details className="fq-synth-evidence">
            <summary>Verify synthesis across constraints</summary>
            <p>
              Generate and compare two circuits for the same arithmetic model
              with different topology and objective settings.
            </p>
            <button
              onClick={() =>
                dispatch({
                  type: "model",
                  model: {
                    name: synthValidationTaskName,
                    source: synthValidationSource,
                    language: "python",
                  },
                  preserveDraft: true,
                })
              }
            >
              Open constraint verification model
            </button>
          </details>
          <details className="fq-synth-evidence">
            <summary>Verify a compiler optimization</summary>
            <p>
              Run the saved baseline and candidate checks, then compare their
              recorded resources.
            </p>
            <button
              onClick={() =>
                dispatch({
                  type: "model",
                  model: {
                    name: synthOptimizationTaskName,
                    source: synthOptimizationSource,
                    language: "python",
                  },
                  preserveDraft: true,
                })
              }
            >
              Open optimization model
            </button>
            {optimized && (
              <button
                onClick={() =>
                  dispatch({
                    type: "compare-experiments",
                    ...optimized,
                  })
                }
              >
                Compare saved optimization pair
              </button>
            )}
          </details>
          <ScientificSynthesis programs={state.programs} dispatch={dispatch} />
        </section>

        <div className="fq-synth-engine">
          <strong>
            <UIIcon name="server" size={14} />
            FlagQuantum
          </strong>
          <small>{backend}</small>
        </div>
      </div>
    </>
  );
}

export function Constraints({
  studio,
  disabled,
}: {
  studio: Studio;
  disabled: boolean;
}) {
  const { settings, update } = studio;
  const { input, size, objective, line } = settings;
  const { chinese: cn } = useLocale();
  return (
    <fieldset disabled={disabled} data-arithmetic={input === "polynomial"}>
      <legend>
        <UIIcon name="settings" size={15} />
        {cn ? "综合约束" : "Constraints"}
      </legend>
      <ChipSelector settings={settings} update={update} />
      {input === "polynomial" && (
        <div className="fq-synth-widths">
          {(["x", "y"] as const).map((k) => (
            <label key={k}>
              {k} · UInt
              <select
                value={settings[k]}
                onChange={(e) =>
                  update({ ...settings, [k]: Number(e.target.value) })
                }
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n} bit{n > 1 ? "s" : ""}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
      {input !== "polynomial" && (
        <label>
          {cn ? "寄存器位数" : "Register size"}
          <select
            value={size}
            onChange={(e) =>
              update({ ...settings, size: Number(e.target.value) })
            }
          >
            {[2, 3, 4, 5, 6, 7, 8].map((n) => (
              <option key={n} value={n}>
                {n} qubits
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {cn ? "优化目标" : "Objective"}
        <select
          value={objective}
          onChange={(e) =>
            update({
              ...settings,
              objective: e.target.value === "depth" ? "depth" : "width",
            })
          }
        >
          <option value="width">{cn ? "宽度优先" : "Minimize width"}</option>
          <option value="depth">{cn ? "深度优先" : "Minimize depth"}</option>
        </select>
      </label>
      {!settings.chip && (
        <label>
          {cn ? "目标硬件 · 拓扑" : "Target Topology"}
          <select
            disabled={!!settings.calibration}
            value={line ? (settings.fabric ?? "line") : "none"}
            onChange={(e) =>
              update({
                ...settings,
                line: e.target.value !== "none",
                fabric: ["ring", "grid", "custom"].includes(e.target.value)
                  ? (e.target.value as "ring" | "grid" | "custom")
                  : undefined,
                edges: settings.edges ?? "0-1, 0-2, 0-3",
              })
            }
          >
            <option value="none">{cn ? "全连接" : "All-to-all"}</option>
            <option value="ring">{cn ? "环形" : "Ring"}</option>
            <option value="grid">{cn ? "二维网格" : "2D grid"}</option>
            <option value="custom">{cn ? "自定义" : "Custom"}</option>
            <option value="line">{cn ? "线性连接" : "Linear chain"}</option>
          </select>
        </label>
      )}

      <div className="fq-synth-widths">
        <label>
          {cn ? "量子比特上限" : "Max qubits"}
          <select
            value={settings.width}
            onChange={(e) =>
              update({ ...settings, width: Number(e.target.value) })
            }
          >
            {Array.from({ length: settings.calibration ? 3 : 16 }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select>
        </label>
        <label>
          {cn ? "最大深度" : "Max depth"}
          <input
            placeholder={cn ? "不限" : "No limit"}
            type="number"
            min={1}
            max={100000}
            value={settings.depth}
            onChange={(e) => update({ ...settings, depth: e.target.value })}
          />
        </label>
      </div>
      <label>
        {cn ? "基础门集" : "Gate basis"}
        <select
          value={
            settings.basis
              ? settings.native !== undefined
                ? "custom"
                : "line"
              : "auto"
          }
          onChange={(e) =>
            update({
              ...settings,
              basis: e.target.value !== "auto",
              native: e.target.value === "custom" ? withoutSwap : undefined,
            })
          }
        >
          <option value="custom">{cn ? "自定义" : "Custom"}</option>
          <option value="auto">{cn ? "自动" : "Automatic"}</option>
          <option value="line">
            {cn ? "线性拓扑门集" : "Linear gate set"}
          </option>
        </select>
      </label>
      {!settings.chip && (
        <label className="fq-hw-field">
          {cn ? "噪声模型" : "Noise model"}
          <select
            value={settings.calibration ? "ibm" : "off"}
            onChange={(e) =>
              update(
                e.target.value === "ibm"
                  ? {
                      ...settings,
                      calibration: {
                        line,
                        fabric: settings.fabric,
                        width: settings.width,
                      },
                      fabric: undefined,
                      line: true,
                      width: Math.min(settings.width, 3),
                    }
                  : {
                      ...settings,
                      ...settings.calibration,
                      calibration: undefined,
                    },
              )
            }
          >
            <option value="off">{cn ? "关闭" : "Off"}</option>
            <option value="ibm">IBM FakePittsburgh · 0–1–2 · 2026-04-17</option>
          </select>
        </label>
      )}
      {!settings.chip && line && settings.fabric === "custom" && (
        <label className="fq-hw-field">
          {cn
            ? "无向连接 · 只使用从 0 开始的前 N 个比特"
            : "Undirected links · first N device qubits used"}
          <input
            aria-label="Device edges"
            maxLength={750}
            value={settings.edges ?? ""}
            onChange={(e) => update({ ...settings, edges: e.target.value })}
          />
        </label>
      )}
      {settings.basis && settings.native !== undefined && (
        <label className="fq-hw-field">
          {cn ? "原生门 · 以空格分隔" : "Native gates · space separated"}
          <input
            aria-label="Native gates"
            maxLength={200}
            value={settings.native}
            onChange={(e) => update({ ...settings, native: e.target.value })}
          />
        </label>
      )}
      {hardwareError(settings, cn) && (
        <span role="alert" className="fq-hw-field">
          {hardwareError(settings, cn)}
        </span>
      )}
    </fieldset>
  );
}
