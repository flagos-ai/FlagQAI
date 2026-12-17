import { codeTokens } from "../state/code-tokens";
import { useMemo, useRef, useState } from "react";
import { CircuitCanvas, type CircuitSelection } from "./CircuitCanvas";
import type { ProgramSnapshot } from "../contracts/quantum-workspace";
import { useLocale } from "./Locale";
import { UIIcon } from "./UIIcon";

export const bellSource =
  'OPENQASM 2.0;\ninclude "qelib1.inc";\n\nqreg q[2];\ncreg c[2];\nh q[0];\ncx q[0], q[1];\nmeasure q -> c;';

function BellDiagram() {
  return (
    <svg
      className="ex-bell"
      viewBox="0 0 410 130"
      role="img"
      aria-label="Bell pair circuit"
    >
      {[36, 94].map((y, i) => (
        <g key={y} transform={"translate(0 " + y + ")"}>
          <text x="12" y="5" fill="currentColor">
            q[{i}]
          </text>
          <path d="M58 0H395" stroke="var(--quiet)" />
          <rect
            x="297"
            y="-17"
            width="34"
            height="34"
            rx="5"
            fill="var(--wash)"
            stroke="var(--quiet)"
          />
          <path
            d="M303 6a11 11 0 0 1 22 0M314 6l7-15"
            stroke="currentColor"
            strokeWidth="1.6"
            fill="none"
          />
        </g>
      ))}
      <rect x="100" y="19" width="34" height="34" rx="5" fill="var(--action)" />
      <text x="112" y="41" fill="white">
        H
      </text>
      <circle cx="215" cy="36" r="5" fill="var(--mark)" />
      <circle
        cx="215"
        cy="94"
        r="14"
        fill="var(--paper)"
        stroke="var(--mark)"
        strokeWidth="2"
      />
      <path d="M215 36V108M201 94H229" stroke="var(--mark)" strokeWidth="2" />
    </svg>
  );
}

export function ExecutionSource({
  source,
  program,
  language,
  edit,
  locked,
  actions,
}: {
  source: string;
  program?: ProgramSnapshot | null;
  language: string;
  edit?: (v: string) => void;
  locked?: boolean;
  actions?: React.ReactNode;
}) {
  const { chinese } = useLocale();
  const canvas = useRef<SVGSVGElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(90);
  const [selection, select] = useState<CircuitSelection | null>(null);
  const [preview, toggle] = useState(true);
  const compiled = program?.source === source ? program.compiled : null;
  const bell = source === bellSource;
  const tokens = useMemo(
    () =>
      !edit && source.length < 131072
        ? codeTokens(source, language === "python" ? "python" : "qasm")
        : null,
    [source, language, edit],
  );
  const lines = source.split("\n").length;
  return (
    <>
      {(compiled || bell) && (
        <div className="ex-diagram">
          <button aria-expanded={preview} onClick={() => toggle(!preview)}>
            <UIIcon name="circuit" size={16} />
            {chinese ? "电路" : "Circuit"}
            <span>
              {compiled ? compiled.qubits : 2} qubits ·{" "}
              {compiled ? compiled.instructions.length : 2} gates
              {compiled ? " · Depth " + compiled.depth : ""}
            </span>
            {preview ? "⌃" : "⌄"}
          </button>
          {preview &&
            (compiled ? (
              <CircuitCanvas
                key={program?.id}
                compiled={compiled}
                zoom={zoom}
                onZoom={setZoom}
                selection={selection}
                onSelect={select}
                svgRef={canvas}
              />
            ) : (
              <BellDiagram />
            ))}
        </div>
      )}
      <div className="ex-source-head">
        <UIIcon name="code" size={16} />
        {language === "python" ? "Python" : "OpenQASM 2.0"}
        {!edit && <small>{chinese ? "只读" : "Read only"}</small>}
        <div className="push" />
        {actions}
      </div>
      <div className="ex-editor">
        <div aria-hidden="true" ref={gutter}>
          {Array.from({ length: lines }, (_, i) => i + 1).join("\n")}
        </div>
        {tokens ? (
          <pre
            tabIndex={0}
            aria-label="Execution source code"
            onScroll={(e) => {
              if (gutter.current)
                gutter.current.scrollTop = e.currentTarget.scrollTop;
            }}
          >
            {tokens.map((token, i) => (
              <span key={i} className={"fq-token-" + token.kind}>
                {token.text}
              </span>
            ))}
          </pre>
        ) : (
          <textarea
            value={source}
            wrap="off"
            spellCheck={false}
            aria-label={edit ? "QUAFU OpenQASM" : "Execution source code"}
            onScroll={(event) => {
              if (gutter.current)
                gutter.current.scrollTop = event.currentTarget.scrollTop;
            }}
            readOnly={!edit || locked}
            onChange={(e) => edit?.(e.target.value)}
            placeholder={
              chinese
                ? "粘贴含测量的 OpenQASM 2 电路"
                : "Paste a measured OpenQASM 2 circuit"
            }
          />
        )}
      </div>
      <div className="ex-status">
        {program && compiled
          ? program.name
          : edit
            ? "QUAFU"
            : chinese
              ? "模型草稿"
              : "Model draft"}
        <span>
          {lines} {lines === 1 ? "line" : "lines"}
        </span>
      </div>
    </>
  );
}
