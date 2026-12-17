import { useMemo, useState } from "react";
import type {
  ProgramSnapshot,
  Instruction,
} from "../contracts/quantum-workspace";
import {
  gateIndex,
  resourceTotals,
  resourceDelta,
} from "../state/circuit-resources";
import { UIIcon } from "./UIIcon";

export function CircuitResources({
  result,
  programs,
  inspectGate,
  children,
}: {
  children?: React.ReactNode;
  result: ProgramSnapshot;
  programs: ProgramSnapshot[];
  inspectGate: (id: string, index: number) => void;
}) {
  const [id, setId] = useState("");
  const others = programs.filter((p) => p.id !== result.id);
  const base = others.find((p) => p.id === id);
  const totals = resourceTotals(result.compiled);
  const before = base && resourceTotals(base.compiled);
  const now = useMemo(() => gateIndex(result.compiled.instructions), [result]);
  const prior = useMemo(
    () => base && gateIndex(base.compiled.instructions),
    [base],
  );
  const names = [...new Set([...now.keys(), ...(prior?.keys() || [])])];
  const peak = names.reduce(
    (max, n) =>
      Math.max(max, now.get(n)?.length || 0, prior?.get(n)?.length || 0),
    1,
  );
  return (
    <>
      <dl className="fq-synthesis-metrics">
        {(Object.keys(totals) as (keyof typeof totals)[]).map((key) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{totals[key]}</dd>
            {before && (
              <small>
                vs {before[key]} ·{" "}
                <Delta value={totals[key]} base={before[key]} />
              </small>
            )}
          </div>
        ))}
      </dl>
      {children}
      <div className="fq-resource-heading">
        <strong>Compiled gates</strong>
        {others.length > 0 ? (
          <label>
            Compare with
            <select
              value={base?.id || ""}
              onChange={(e) => setId(e.target.value)}
            >
              <option value="">No baseline</option>
              {others.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ·{p.compiled.instructions.length} gates ·{" "}
                  {p.id.slice(-6)}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <small>Compile another version to compare.</small>
        )}
      </div>
      {base && (
        <p className="fq-compare-note">
          Baseline · {base.name} · {new Date(base.created).toLocaleString()} ·
          FlagQuantum {base.compiled.version} · {base.id.slice(-6)}
          {base.name !== result.name ? " · Different model names" : ""}
        </p>
      )}
      {names.length > 0 && (
        <div
          className="fq-resource-chart"
          data-compare={!!base}
          role="table"
          aria-label="Compiled gate counts"
        >
          <div role="row">
            <span role="columnheader">Gate</span>
            <span role="columnheader">Count</span>
            {base && (
              <>
                <span role="columnheader">Baseline</span>
                <span role="columnheader">Change</span>
              </>
            )}
          </div>
          {names.map((n) => {
            const value = now.get(n)?.length || 0,
              old = prior?.get(n)?.length || 0;
            return (
              <div role="row" key={n}>
                <strong role="cell" title={n}>
                  {value ? (
                    <button
                      className="fq-inspect-gate"
                      aria-label={`Find ${n} in compiled circuit`}
                      onClick={() => inspectGate(result.id, now.get(n)![0])}
                    >
                      {n}
                      <UIIcon name="arrow" size={12} />
                    </button>
                  ) : (
                    n
                  )}
                </strong>
                <span role="cell">
                  <i
                    aria-hidden
                    style={{ width: (value / peak) * 100 + "%" }}
                  />
                  {value}
                </span>
                {base && (
                  <>
                    <span role="cell">
                      <i
                        aria-hidden
                        style={{ width: (old / peak) * 100 + "%" }}
                      />
                      {old}
                    </span>
                    <span role="cell">
                      <Delta value={value} base={old} />
                    </span>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
function Delta({ value, base }: { value: number; base: number }) {
  return (
    <b className="fq-resource-delta" data-direction={Math.sign(value - base)}>
      {resourceDelta(value, base)}
    </b>
  );
}

export function GateFinder({
  gates,
  qubits,
  selected,
  jump,
}: {
  gates: Instruction[];
  qubits: number;
  selected?: number;
  jump: (index: number) => void;
}) {
  const [wire, setWire] = useState<number | null>(null);
  const groups = useMemo(() => gateIndex(gates, wire), [gates, wire]);
  const name =
    selected === undefined ? undefined : gates[selected]?.name.toUpperCase();
  const matches = name ? groups.get(name) : undefined;
  const position = matches?.indexOf(selected!) ?? -1;
  const move = (direction: number) => {
    if (matches && position >= 0)
      jump(matches[(position + direction + matches.length) % matches.length]);
  };
  return (
    <div className="fq-gate-finder" role="group" aria-label="Find gates">
      <select
        aria-label="Filter gates by qubit"
        value={wire ?? ""}
        onChange={(e) =>
          setWire(e.target.value === "" ? null : Number(e.target.value))
        }
      >
        <option value="">All qubits</option>
        {Array.from({ length: qubits }, (_, i) => (
          <option key={i} value={i}>
            q{i}
          </option>
        ))}
      </select>
      <div className="fq-gate-choices">
        {[...groups].map(([n, indices]) => (
          <button
            key={n}
            aria-pressed={position >= 0 && name === n}
            onClick={() => jump(indices[0])}
          >
            {n} <span>{indices.length}</span>
          </button>
        ))}
        {!groups.size && <span>No gates</span>}
      </div>
      {position >= 0 && matches && (
        <div className="fq-gate-step">
          <span aria-live="polite">
            {name} · {position + 1}/{matches.length}
          </span>
          <button
            aria-label="Previous matching gate"
            disabled={matches.length < 2}
            onClick={() => move(-1)}
          >
            <UIIcon name="chevron" size={14} />
          </button>
          <button
            aria-label="Next matching gate"
            disabled={matches.length < 2}
            onClick={() => move(1)}
          >
            <UIIcon name="chevron" size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
