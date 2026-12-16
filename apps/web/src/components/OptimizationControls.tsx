import { useLocale } from "./Locale";
import {
  defaultAxis,
  jointDefaults,
  methods,
  type Joint,
} from "../../../../packages/workspace-service/joint.mts";
import {
  standard,
  invalid,
  type Optimization,
} from "../../../../packages/workspace-service/adaptive.mts";
export function OptimizationControls({
  value: o,
  change,
}: {
  value?: Optimization;
  change: (o?: Optimization) => void;
}) {
  const { t: tr } = useLocale();
  const j = o?.joint;
  const update = (joint?: Joint) => o && change({ ...o, joint });
  const input = (
    key: "lower" | "upper" | "target" | "patience" | "tolerance",
    title: string,
  ) =>
    o && (
      <label>
        {title}
        <input
          type="number"
          step={key === "patience" ? 1 : "any"}
          placeholder={key === "target" ? "Optional" : undefined}
          defaultValue={o[key]}
          onChange={(e) =>
            change({
              ...o,
              [key]:
                key === "target" &&
                !e.currentTarget.value &&
                !e.currentTarget.validity.badInput
                  ? undefined
                  : e.currentTarget.valueAsNumber,
            })
          }
        />
      </label>
    );
  return (
    <>
      <div>
        <label>
          Search strategy
          <select
            value={o?.direction ?? "off"}
            onChange={(e) =>
              change(
                e.target.value === "off"
                  ? undefined
                  : {
                      ...(o ?? standard),
                      direction: e.target.value === "max" ? "max" : "min",
                    },
              )
            }
          >
            <option value="off">Agent guided</option>
            <option value="max">Adaptive · maximize</option>
            <option value="min">Adaptive · minimize</option>
          </select>
        </label>
        {input("target", "Target score")}
      </div>
      {o && (
        <>
          <div>
            <label>
              Parameters
              <select
                value={j?.axes.length ?? 1}
                onChange={(e) => {
                  const size = +e.target.value;
                  update(
                    size === 1
                      ? undefined
                      : {
                          ...(j ?? jointDefaults()),
                          axes: Array.from(
                            { length: size },
                            (_, i) => j?.axes[i] ?? defaultAxis(i),
                          ),
                        },
                  );
                }}
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? "1 · θ" : n + " · joint"}
                  </option>
                ))}
              </select>
            </label>
            {j && (
              <label>
                Optimizer
                <select
                  value={j.method}
                  onChange={(e) =>
                    update({ ...j, method: e.target.value as Joint["method"] })
                  }
                >
                  {methods.map((m) => (
                    <option key={m} value={m}>
                      {
                        {
                          grid: "Adaptive grid",
                          random: "Random",
                          spsa: "SPSA",
                          cobyla: "COBYLA",
                        }[m]
                      }
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {j ? (
            j.axes.map((axis, i) => (
              <div key={i} className="joint-inputs">
                {(["name", "lower", "upper"] as const).map((key, k) => (
                  <label key={key}>
                    {!i && ["Variable", "Min", "Max"][k]}
                    <input
                      aria-label={"Parameter " + (i + 1) + " " + key}
                      type={k ? "number" : "text"}
                      step={k ? "any" : undefined}
                      defaultValue={axis[key]}
                      onChange={(e) =>
                        update({
                          ...j,
                          axes: j.axes.map((a, n) =>
                            i === n
                              ? {
                                  ...a,
                                  [key]: k
                                    ? e.target.valueAsNumber
                                    : e.target.value,
                                }
                              : a,
                          ),
                        })
                      }
                    />
                  </label>
                ))}
              </div>
            ))
          ) : (
            <div>
              {input("lower", "θ min")}
              {input("upper", "θ max")}
            </div>
          )}
          {j && ["random", "spsa"].includes(j.method) && (
            <div>
              <label>
                {tr("Seed")}
                <input
                  type="number"
                  defaultValue={j.seed}
                  onChange={(e) =>
                    update({ ...j, seed: e.target.valueAsNumber })
                  }
                />
              </label>
            </div>
          )}
          <div>
            {input("tolerance", "Min. improvement")}
            {input("patience", "Patience (rounds)")}
          </div>
          {invalid(o) ? (
            <small role="alert">{invalid(o)}</small>
          ) : j ? (
            <small>
              Describe how {j.axes.map((a) => a.name).join(", ")} affect one
              score.{" "}
              {
                {
                  grid: "Up to 16 samples per round.",
                  random: "9 samples per round.",
                  spsa: "3 samples per round.",
                  cobyla:
                    "1 sample per round. Requires SciPy. Choose 8–10 rounds.",
                }[j.method]
              }
            </small>
          ) : (
            <small>
              Describe one variable θ and its score. Scan up to 9 points, then
              refine near the best. Stop at target, plateau or budget.
            </small>
          )}
        </>
      )}
    </>
  );
}
