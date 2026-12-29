import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { EditorPosition } from "../state/workspace-continuity";
import { codeTokens, codeTokenLines } from "../state/code-tokens";
import { fonts, type EditorOptions } from "../state/editor-assist";
import {MonacoSource,type EditorHandle} from "./MonacoSource";
import { Separator } from "./Separator";
import { useResizePreview } from "../hooks/usePanelSize";
import { CloseButton } from "./CloseButton";
import { useLocale } from "./Locale";

export function EditorPair({ monaco, children, tabs, otherTabs, other, left, ratio: savedRatio, options, resize,
  close, activate, view, remember }: {
  monaco:boolean;
  children: React.ReactNode;
  tabs: React.ReactNode;
  otherTabs: React.ReactNode;
  other: { id: string; path: string; source: string; language?: string };
  left: boolean;
  ratio: number;
  options: EditorOptions;
  resize: (ratio: number) => void;
  close: () => void;
  activate: (view: EditorPosition, source?: string) => void;
  view: EditorPosition;
  remember: (view: EditorPosition) => void;
}) {
  const { chinese } = useLocale();
  const host = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [width, setWidth] = useState(800);
  const [size, resizePair] = useResizePreview(savedRatio * width, value => resize(value / width));
  const ratio = size / width;
  const [scroll, setScroll] = useState(view);
  const handle=useRef<EditorHandle|null>(null);
  const [failed,fallback]=useState(false);
  const advanced=monaco&&!failed;
  const rows = useMemo(() => advanced?[]:codeTokenLines(codeTokens(other.source,
    other.language === "python" ? "python" : "qasm")), [other.source, other.language,advanced]);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(1, entry.contentRect.width - 6)));
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if(advanced) return;
    const el = field.current!;
    el.setSelectionRange(view.start, view.end, view.direction);
    el.scrollTo(view.left, view.top);
    setScroll(view);
  }, [other.id, left,advanced]);
  const position = (el: HTMLTextAreaElement): EditorPosition => ({
    start: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection,
    top: el.scrollTop, left: el.scrollLeft,
  });
  const join = <CloseButton label={chinese ? "关闭分屏" : "Close split"} onClick={close} />;
  return (
    <div ref={host} className="fq-editor-pair"
      style={{ gridTemplateColumns: `minmax(0,${ratio}fr) 6px minmax(0,${1-ratio}fr)` }}>
      <div className="fq-model-center fq-pair-active" style={{gridColumn: left ? 3 : 1}}>
        <div className="fq-group-tabs">{tabs}{left && join}</div>
        {children}
      </div>
      <Separator label={chinese ? "调整编辑器分屏" : "Resize split editors"}
        value={ratio * width} initial={width / 2} min={width * .2} max={width * .8}
        onChange={resizePair} />
      <div className="fq-model-center" style={{gridColumn: left ? 1 : 3}}>
        <div className="fq-group-tabs">
          {otherTabs}
          {!left && join}
        </div>
        {advanced ? <MonacoSource key={other.id} passive readOnly reviewing
          options={options} source={other.source} language={other.language==="python"?"python":"qasm"}
          handle={handle} activate={activate} position={{read:()=>view,remember}}
          changed={[]} issues={[]} symbols={[]} select={()=>{}} change={()=>{}}
          save={()=>{}} askTab={async()=>""} fallback={()=>fallback(true)}/> :
        <div className="fq-editor" style={{fontSize: options.size || undefined,
          fontFamily: fonts[options.font], lineHeight: options.height + "px",
          "--fq-indent": options.indent, "--fq-digits": String(rows.length).length} as React.CSSProperties}>
          <div className="fq-line-numbers" aria-hidden="true"
            style={{transform: `translateY(${-scroll.top}px)`, lineHeight: options.height+"px"}}>
            {rows.map((_, i) => <div key={i}>{i+1}</div>)}
          </div>
          <pre className="fq-highlight" aria-hidden="true"
            style={{transform: `translate(${-scroll.left}px,${-scroll.top}px)`}}>
            {rows.map((row,i) => <span key={i}>{row.map((token,j) =>
              <span key={j} className={"fq-token-"+token.kind}>{token.text}</span>)}<br/></span>)}
          </pre>
          <textarea key={other.id} ref={field} spellCheck={false} wrap="off" value={other.source}
            aria-label={other.path} tabIndex={-1}
            onScroll={e => {
              const next = position(e.currentTarget);
              setScroll(next);
              remember(next);
            }}
            onChange={e => activate(position(e.currentTarget), e.currentTarget.value)}
            onMouseUp={e => { if (e.button === 0) activate(position(e.currentTarget)); }}
            onClick={e => { if (!e.detail) activate(position(e.currentTarget)); }}
          />
        </div>}
      </div>
    </div>
  );
}
