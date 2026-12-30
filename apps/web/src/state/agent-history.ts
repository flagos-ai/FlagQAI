import type {
  SessionCatalogResource,
  SessionResource,
} from "../../../../packages/sdk/index.d.ts";
export function filterSessionHistory(
  sessions: SessionCatalogResource[],
  query: string,
  cwd: string,
  worktrees: string[] = [],
) {
  const search = query.trim().toLocaleLowerCase();
  return sessions
    .filter(
      (s) =>
        (s.cwd === cwd || worktrees.includes(s.cwd)) &&
        [s.title, s.sessionId, s.backendId, s.model, s.branch]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase()
          .includes(search),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
}
// Only link visible, same-workspace records. A stale catalog may contain
// orphans or cycles. Emit every row once without recursive traversal.
export function conversationTree(items: SessionCatalogResource[], collapsed: Set<string>) {
  const id = (item: SessionCatalogResource, session = item.sessionId) =>
    JSON.stringify([item.backendId, item.cwd, session]);
  const nodes = new Map(items.map(item => [id(item), item]));
  const children = new Map<string, SessionCatalogResource[]>();
  const parents = new Map<string, SessionCatalogResource>();
  for (const item of items) {
    const parent = item.kind === "fork" && item.parentSessionId && id(item, item.parentSessionId);
    if (parent && nodes.has(parent) && parent !== id(item)) {
      parents.set(id(item), nodes.get(parent)!);
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(item);
    }
  }
  const result = [];
  const seen = new Set<string>();
  // The first pinned or recently active member determines family order.
  for (const candidate of items) {
    if (seen.has(id(candidate))) continue;
    let root = candidate;
    const path = new Set<string>();
    while (parents.has(id(root)) && !path.has(id(root))) {
      path.add(id(root));
      root = parents.get(id(root))!;
    }
    const stack = [{item: root, depth: 0, hidden: false}];
    while (stack.length) {
      const { item, depth, hidden } = stack.pop()!;
      const key = id(item);
      if (seen.has(key)) continue;
      seen.add(key);
      const branches = children.get(key) ?? [];
      if (!hidden) result.push({item, depth, key, hasBranches: branches.length > 0});
      for (let i = branches.length - 1; i >= 0; i--)
        stack.push({item: branches[i], depth: depth + 1, hidden: hidden || collapsed.has(key)});
    }
  }
  return result;
}

export function sessionResumeBlock(
  item: SessionCatalogResource,
  current: SessionResource | null,
  locked: boolean,
): string | undefined {
  if (locked) return "Finish the current turn and pending decisions first.";
  if (item.availability === "occupied")
    return "In use by the CLI or another client.";
  if (
    current?.sessionId === item.sessionId &&
    current.backendId === item.backendId
  )
    return "Current session";
}

export function historyActionBlock(
  item: SessionCatalogResource,
  current: SessionResource | null,
  locked: boolean,
  action: "rename" | "trash" | "restore",
): string | undefined {
  if (locked) return "Finish the current turn and pending decisions first.";
  if (action === "restore") return;
  if (item.availability === "occupied") return "In use by another client.";
  if (action === "rename" && item.actions?.rename === false)
    return "This backend does not support renaming.";
  if (
    action === "trash" &&
    current?.backendId === item.backendId &&
    current.sessionId === item.sessionId
  )
    return "Start or resume another chat before deleting the current conversation.";
}
