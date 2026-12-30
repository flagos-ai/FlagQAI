import type { editor } from "../monaco-entry";
import type { MonacoReview } from "../hooks/useMonacoReview";

export function monacoReview(instance: editor.IStandaloneCodeEditor, options: typeof editor.EditorOption) {
  const marks = instance.createDecorationsCollection();
  let current: MonacoReview | undefined;
  let lastFont: editor.FontInfo | undefined;
  let zones: string[] = [];
  // Monaco hides view zones from assistive technology. Keep the actions
  // in an accessible overlay and use the zones only for spacing and old text.
  const actions = document.createElement("div");
  actions.className = "fq-review-overlay";
  const widget = {getId:() => "fq-review-actions", getDomNode:() => actions, getPosition:() => null};
  function navigate(e: KeyboardEvent) {
    if (current?.undo && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey &&
        e.key.toLowerCase() === "z" && instance.hasTextFocus()) {
      e.preventDefault();
      e.stopPropagation();
      if (!current.busy) current.undo();
      return;
    }
    if (!current?.choices || e.key !== "F7" || e.ctrlKey || e.metaKey || e.altKey) return;
    const lines = current.ranges.flatMap((range,i) => {
      const delta = current?.offsets?.[i];
      return delta === null || current?.choices?.[i] !== undefined ? [] : [Math.min(instance.getModel()!.getLineCount(), range[2] + 1 + (delta ?? 0))];
    });
    if (!lines.length) return;
    e.preventDefault();
    e.stopPropagation();
    const line = instance.getPosition()!.lineNumber;
    if (e.shiftKey) lines.reverse();
    const target = lines.find(n => e.shiftKey ? n < line : n > line) ?? lines[0];
    instance.setPosition({lineNumber:target, column:1});
    instance.revealLineInCenter(target);
  }
  // Take precedence over Monaco's word-highlight navigation only during review.
  const host = instance.getDomNode()!;
  host.addEventListener("keydown", navigate, true);
  instance.onDidDispose(() => host.removeEventListener("keydown", navigate, true));
  function layoutActions(layout: editor.EditorLayoutInfo) {
    actions.style.left = layout.contentLeft + "px";
    actions.style.width = layout.contentWidth + "px";
    actions.style.height = layout.height + "px";
  }
  instance.onDidLayoutChange(layoutActions);
  function update(next?: MonacoReview) {
    const last = current;
    current = next;
    const font = instance.getOption(options.fontInfo);
    if (last === next && (!next || lastFont === font)) return;
    if (last && next && lastFont === font && last.ranges === next.ranges &&
      ((!last.offsets && !next.offsets) || last.offsets?.every((n,i) => n === next.offsets?.[i])) &&
      last.choices === next.choices && last.cn === next.cn && last.busy === next.busy && last.dirty === next.dirty) return;
    const changed = next?.choices && last?.choices !== next.choices;
    lastFont = font;
    if (!last && next) instance.addOverlayWidget(widget);
    if (last && !next) instance.removeOverlayWidget(widget);
    const anchor = instance.getVisibleRanges()[0]?.startLineNumber;
    const offset = anchor && instance.getTopForLineNumber(anchor) - instance.getScrollTop();
    const decorations: editor.IModelDeltaDecoration[] = [];
    instance.changeViewZones(access => {
      zones.forEach(id => access.removeZone(id));
      zones = [];
      actions.replaceChildren();
      layoutActions(instance.getLayoutInfo());
      if (!next) return;
      const {before, ranges, cn, choices} = next;
      const old = before.split("\n");
      const {lineHeight} = font;
      for (const [i, [a,b,start,end]] of ranges.entries()) {
        const delta = next.offsets?.[i];
        if (delta === null) continue;
        const c = start + (delta ?? 0), d = end + (delta ?? 0);
        if (choices?.[i] !== undefined) continue;
        if (d > c) decorations.push({
          range:{startLineNumber:c+1, startColumn:1, endLineNumber:d, endColumn:1},
          options:{isWholeLine:true, className:"fq-review-addition", linesDecorationsClassName:"fq-review-stripe"},
        });
        // Limit DOM work for generated files. The full review has all blocks.
        if (i >= 100 || (!choices && a === b)) continue;
        const node = document.createElement("div");
        node.className = "fq-monaco-review";
        const removed = Math.min(4, b-a);
        if (removed) {
          const code = document.createElement("div");
          code.className = "fq-review-removal";
          code.style.lineHeight = lineHeight + "px";
          code.style.fontSize = font.fontSize + "px";
          code.style.fontFamily = font.fontFamily;
          code.style.tabSize = String(instance.getModel()!.getOptions().tabSize);
          code.textContent = old.slice(a,a+removed).map((text,j) =>
            "− " + (j === removed-1 && removed < b-a ? "…" : text.slice(0,500))).join("\n");
          node.append(code);
        }
        const bar = choices ? document.createElement("div") : undefined;
        if (bar && choices) {
          bar.setAttribute("role", "group");
          bar.setAttribute("aria-label", (cn ? "第 " : "Line ") + (c+1) + (cn ? " 行" : ""));
          bar.className = "fq-review-decisions";
          const button = (label:string, run:()=>void) => {
            const el = document.createElement("button");
            el.type = "button";
            el.disabled = !!next.busy;
            el.textContent = label;
            el.onmousedown = e => e.preventDefault();
            el.onclick = e => { e.stopPropagation(); instance.focus(); run(); };
            bar.append(el);
          };
          if (next.dirty) {
            button(cn ? "审查更改" : "Review changes", () => current?.review?.());
          } else {
            button(cn ? "接受" : "Accept", () => current?.decide?.(i,true));
            if (next.added) button(cn ? "审查删除" : "Review deletion", () => current?.review?.());
            else button(cn ? "拒绝" : "Reject", () => current?.decide?.(i,false));
          }
          bar.style.display = "none";
          actions.append(bar);
          node.style.paddingTop = "26px";
        }
        zones.push(access.addZone({afterLineNumber:c, domNode:node, suppressMouseDown:true,
          onDomNodeTop(top) {
            if (!bar) return;
            bar.style.display = top < -26 ? "none" : "flex";
            bar.style.top = top + "px";
          },
          heightInPx:removed * lineHeight + (choices ? 26 : 0)}));
      }
    });
    marks.set(decorations);
    if (anchor && offset !== undefined && anchor > 1)
      instance.setScrollTop(instance.getTopForLineNumber(anchor) - offset);
    if (changed && last?.choices && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      actions.animate([{opacity:0.65}, {opacity:1}], {duration:110});
  }
  return update;
}
