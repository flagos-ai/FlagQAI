import { onWorkspaceSuspend } from "../state/workspace-lifecycle";
import { useLayoutEffect, useRef } from "react";
import {
  type EditorPosition,
  editorPosition,
  readPositions,
  rememberPosition,
} from "../state/workspace-continuity";
export function useEditorPosition(
  key: string,
  editor: React.RefObject<HTMLTextAreaElement | null>,
  basic: boolean,
  onRestore: (view: EditorPosition) => void,
  paired = false,
) {
  const cache = useRef<ReturnType<typeof readPositions> | undefined>(undefined);
  if (!cache.current) {
    try {
      cache.current = readPositions(localStorage);
    } catch {
      cache.current = {};
    }
  }
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dirty = useRef(new Set<string>());
  const flush = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (!dirty.current.size) return;
    try {
      let merged = readPositions(localStorage);
      for (const id of dirty.current) {
        const position = cache.current![id];
        if (position) merged = rememberPosition(merged, id, position);
      }
      localStorage.setItem(
        "fq-editor-positions-v1",
        JSON.stringify(merged),
      );
      dirty.current.clear();
    } catch {
      /* Position recovery remains available in memory. */
    }
  };
  const read = (length: number) => editorPosition(cache.current![key], length);
  const rememberOther = (id: string, view: EditorPosition) => {
    cache.current = rememberPosition(cache.current!, id, view);
    dirty.current.add(id);
    if (timer.current === undefined) timer.current = setTimeout(flush, 100);
  };
  const remember = (view: EditorPosition) => rememberOther(key, view);
  const capture = (element: HTMLTextAreaElement) => {
    if (!basic) return;
    remember({
      start: element.selectionStart,
      end: element.selectionEnd,
      direction: element.selectionDirection,
      top: element.scrollTop,
      left: element.scrollLeft,
    });
  };
  useLayoutEffect(() => {
    const element = basic && editor.current;
    if (element) {
      const view = read(element.value.length);
      element.setSelectionRange(view.start, view.end, view.direction);
      element.scrollTop = view.top;
      element.scrollLeft = view.left;
      onRestore({ ...view, top: element.scrollTop, left: element.scrollLeft });
    }
    return flush;
  }, [key, basic, paired]);
  useLayoutEffect(() => {
    const stop = onWorkspaceSuspend(flush);
    return () => {
      stop();
      flush();
    };
  }, []);
  return { capture, read, remember,
    readOther: (id: string, length: number) => editorPosition(cache.current![id], length),
    rememberOther,
  };
}
