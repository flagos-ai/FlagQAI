import { sourceRevision } from "./code-diff.ts";

type Snapshot = {
  origin?: { name: string; head: string };
  changes: { path: string; before: string | null; after: string | null; ranges: number[][] }[];
};

export type ReviewDraft = {
  revision: string;
  index: number;
  choices: Record<number, boolean>[];
};

export function reviewRevision({ origin, changes }: Snapshot) {
  return sourceRevision(JSON.stringify([
    origin?.name, origin?.head,
    changes.map(f => [f.path, f.before, f.after, f.ranges]),
  ]));
}

export function reviewDrafts(project: string, session: string | null, message: string) {
  const key = "fq-turn-review-v1:" + project;
  const id = JSON.stringify([session, message]);
  function entries(): (ReviewDraft & { id: string })[] {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    try {
      const list = JSON.parse(raw);
      return Array.isArray(list) ? list.filter(d => typeof d?.id === "string") : [];
    } catch {
      return [];
    }
  }
  return {
    read(revision: string, { changes }: Snapshot, fallback?: ReviewDraft) {
      try {
        const draft = fallback ?? entries().find(d => d.id === id);
        if (!draft || draft.revision !== revision || (!revision && !fallback) ||
            !Number.isInteger(draft.index) || draft.index < 0 || draft.index >= changes.length ||
            !Array.isArray(draft.choices) || draft.choices.length !== changes.length) return;
        if (draft.choices.every((row, i) =>
          row && typeof row === "object" && !Array.isArray(row) &&
          Object.entries(row).every(([k, v]) => Number.isInteger(+k) && String(+k) === k &&
            +k >= 0 && +k < changes[i].ranges.length && typeof v === "boolean")
        )) return draft;
      } catch {
        // Storage may be unavailable in private browsing.
      }
    },
    write(draft?: ReviewDraft) {
      try {
        const all = entries();
        const rest = all.filter(d => d.id !== id);
        if (draft?.revision) rest.push({ id, ...draft });
        else if (rest.length === all.length) return !draft;
        // Match the server's per-project checkpoint retention.
        if (rest.length) localStorage.setItem(key, JSON.stringify(rest.slice(-20)));
        else localStorage.removeItem(key);
        return !draft || !!draft.revision;
      } catch {
        return false;
      }
    },
  };
}
