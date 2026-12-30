import { useEffect, useMemo, useRef, useState } from "react";
import { sourceControlRequest } from "../api/source-control";
import { lineDiff, reviewOffsets } from "../state/code-diff";
import { reviewDrafts, reviewRevision, type ReviewDraft } from "../state/review-draft";
import type { AgentConversation } from "./useAgentConversation";
import type { WorkspaceState, WorkspaceAction } from "../contracts/quantum-workspace";

type Range = [number, number, number, number];
type Turn = {
  status: string;
  blocks?: Record<number, boolean>[];
  blockVersion?: string;
  origin?: { name: string; head: string };
  changes: { path: string; before: string | null; after: string | null; ranges: Range[] }[];
};
type Loaded = { revision:string; key:string; scope:string; message:string; turn:Turn; index:number; history:number[] };
type Result = Required<Pick<Turn, "blocks" | "blockVersion" | "status">> & {
  file: Extract<WorkspaceAction, {type:"disk-reviewed"}>["files"][number];
};

// Rejected blocks change the length of the synchronized file, but block
// identifiers always refer to the immutable checkpoint.
function projected(file: Turn["changes"][number], choices: Record<number, boolean>) {
  const old = (file.before ?? "").split("\n");
  const lines = (file.after ?? "").split("\n");
  let shift = 0;
  const ranges = file.ranges.map(([a,b,c,d], i): Range => {
    const start = c + shift;
    if (choices[i] === false) {
      lines.splice(start, d-c, ...old.slice(a,b));
      shift += b-a-(d-c);
    }
    return [a,b,start,d+shift];
  });
  return {source:lines.join("\n"), ranges};
}

// Live ranges are visual only. Decisions always use the server's final coordinates.
function liveRanges(before: string, after: string) {
  const ranges: Range[] = [];
  let a = 0, b = 0, current: Range | undefined;
  for (const row of lineDiff(before, after)) {
    if (row.kind === "equal") {
      current = undefined;
      a++; b++;
      continue;
    }
    if (!current) ranges.push(current = [a, a, b, b]);
    if (row.kind === "removed") current[1] = ++a;
    else current[3] = ++b;
  }
  return ranges;
}

export function useMonacoReview(state: WorkspaceState, dispatch: React.Dispatch<WorkspaceAction>, agent: AgentConversation, enabled: boolean, cn: boolean): MonacoReview | undefined {
  const { changes } = agent;
  const link = state.editorLink;
  const project = link?.project?.id;
  const path = link?.project?.path;
  const session = changes.session;
  const visible = enabled && project && project === state.project?.id && path && session &&
    !agent.isolated && !changes.open && !link?.incoming;
  const live = visible && changes.live;
  const [loaded, setLoaded] = useState<Loaded>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const activeKey = useRef("");
  const scope = JSON.stringify([project,session,path]);
  // The list refresh can lag the final decision or its undo by one response.
  const pinned = loaded?.scope === scope && loaded.history.length && changes.turns.some(t => t.message === loaded.message);
  const message = visible && !live && (pinned ? loaded.message :
    changes.turns.find(t => t.paths?.includes(path) && t.status === "review")?.message);
  const key = JSON.stringify([project, session, path, message]);
  const liveKey = JSON.stringify([project, session, path, live]);
  const [baseline, pin] = useState<{key:string; source:string}>();
  const drafts = changes.drafts.current;
  const base = link?.base;
  useEffect(() => {
    if (live && base !== undefined) pin({key:liveKey, source:base});
    else pin(undefined);
    // Keep the first synchronized version throughout successive writes.
  }, [liveKey]);
  useEffect(() => {
    activeKey.current = key;
    setLoaded(undefined);
    if (!project || !session || !path || !message) return;
    const controller = new AbortController();
    sourceControlRequest<Turn>(project, "turn-show", {session, message}, controller.signal)
      .then(async turn => {
        if (turn.status !== "review" || turn.origin) return;
        const index = turn.changes.findIndex(f => f.path === path);
        if (index < 0) return;
        const revision = await reviewRevision(turn);
        if (!controller.signal.aborted) setLoaded({revision,key,scope,message,turn,index,history:[]});
      }).catch(() => { /* The full review handles unavailable checkpoints. */ });
    return () => controller.abort();
  }, [key, drafts]);

  const preview = useMemo(() => {
    if (!live || baseline?.key !== liveKey || base === undefined || base === baseline.source ||
        Math.max(base.length, baseline.source.length) > 32768) return;
    return {before:baseline.source, ranges:liveRanges(baseline.source, base)};
  }, [live, baseline, liveKey, base]);
  const projection = useMemo(() => loaded && projected(loaded.turn.changes[loaded.index],
    loaded.turn.blocks?.[loaded.index] ?? {}), [loaded]);
  if (!visible || !project || !path || !session || base === undefined) return;
  if (preview && state.source === base) return {...preview, cn};
  if (!message || loaded?.key !== key || !projection || projection.source !== base) return;
  const {turn, index, history} = loaded;
  const file = turn.changes[index];
  const dirty = state.source !== base;
  const open = () => changes.setOpen(message, path);
  async function decide(block:number, keep:boolean | null) {
    if (pending.current || !project || !path || !session || !message || !loaded) return;
    if (dirty || (keep === false && file.before === null)) return open();
    pending.current = true;
    setBusy(true);
    try {
      const result = await sourceControlRequest<Result>(project, "turn-block", {
        session, message, status:turn.status, blockVersion:turn.blockVersion,
        path, file:index, block, keep, revision:link?.revision,
      });
      dispatch({type:"disk-reviewed", files:[result.file], time:Date.now()});
      const next = {...turn, blocks:result.blocks, blockVersion:result.blockVersion, status:result.status};
      setLoaded(active => active === loaded ? {...loaded, turn:next,
        history:keep === null ? history.slice(0,-1) : [...history,block]} : active);
      changes.reload();
      const storage = reviewDrafts(project,session,message);
      const saved = storage.read(loaded.revision,turn,drafts.get(message));
      if (result.status === "reviewed") {
        drafts.delete(message);
        storage.write();
      } else if (saved) {
        const row = {...saved.choices[index]};
        if (keep === null) delete row[block];
        else row[block] = keep;
        const draft:ReviewDraft = {...saved, index, choices:saved.choices.map((r,i)=>i === index ? row : r)};
        if (storage.write(draft)) drafts.delete(message);
        else drafts.set(message,draft);
      }
    } catch {
      changes.reload();
      if (activeKey.current === key) open();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return {
    offsets:reviewOffsets(base,state.source,projection.ranges),
    cn, before:file.before ?? "", ranges:projection.ranges,
    choices:turn.blocks?.[index] ?? emptyChoices, busy, dirty, added:file.before === null,
    review:open, decide, undo:!dirty && history.length ? () => decide(history[history.length-1],null) : undefined,
  };
}
const emptyChoices = {};
export type MonacoReview = {
  offsets?:(number | null)[];
  cn:boolean; before:string; ranges:Range[]; choices?:Record<number,boolean>;
  busy?:boolean; dirty?:boolean; added?:boolean;
  review?:()=>void; decide?:(i:number, keep:boolean)=>void; undo?:()=>void;
};
