export type EditorLayout = {
  split?: { members?: string[]; id: string; left: boolean; ratio: number };
  pins?: string[];
  recent?: string[];
  closed?: { id: string; path?: string }[];
};

export function readLayout(layout?: EditorLayout): EditorLayout | undefined {
  if (!layout || typeof layout !== "object") return;
  const strings = (list?: string[]) => Array.isArray(list)
    ? list.filter(x => typeof x === "string").slice(0, 64) : [];
  const { split, pins, recent, closed } = layout;
  return {
    pins: strings(pins), recent: strings(recent),
    closed: Array.isArray(closed) ? closed.filter(c => typeof c?.id === "string" &&
      (c.path === undefined || typeof c.path === "string")).slice(0, 16) : [],
    split: typeof split?.id === "string" ? {
      ...(Array.isArray(split.members) ? {members: strings(split.members)} : {}),
      id: split.id, left: !!split.left,
      ratio: Number.isFinite(split.ratio) ? Math.max(.2, Math.min(.8, split.ratio)) : .5,
    } : undefined,
  };
}
