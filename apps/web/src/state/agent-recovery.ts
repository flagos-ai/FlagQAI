import { FlagQaiApiError } from "../../../../packages/sdk/index.mjs";
import type {
  FlagQaiClient,
  SessionResource,
  TaskBudget,
} from "../../../../packages/sdk/index.d.ts";

export type SessionReference = Pick<
  SessionResource,
  "id" | "backendId" | "sessionId" | "cwd"
>;
const KEY = "fq-agent-session-v1";
export function remember(session: SessionResource, project?: string) {
  try {
    localStorage.setItem(conversationKey(session), project ?? "");
    localStorage.setItem(
      projectAgentKey(KEY, project),
      JSON.stringify({
        id: session.id,
        backendId: session.backendId,
        sessionId: session.sessionId,
        cwd: session.cwd,
      }),
    );
  } catch {
    /* Native history remains authoritative. */
  }
}
export function stored(project?: string): SessionReference | null {
  try {
    const value = JSON.parse(localStorage.getItem(projectAgentKey(KEY, project)) || "null");
    return value &&
      ["id", "backendId", "sessionId", "cwd"].every(
        (key) => typeof value[key] === "string" && value[key].length > 0,
      )
      ? value
      : null;
  } catch {
    return null;
  }
}
export type PendingDelivery = {
  expectedTurn?: number;
  budget?: TaskBudget;
  resumeKey?: string;
  session: string;
  clientMessageId: string;
  text: string;
  draft: string;
  status?: "unconfirmed" | "not_received" | "refused";
  reason?: string;
};
export function projectAgentKey(key: string, project?: string) {
  return project ? key + ":" + project : key;
}

type Conversation = Pick<SessionReference, "cwd" | "backendId" | "sessionId">;
export function conversationKey(item: Conversation) {
  return (
    "fq-agent-project-v1:" +
    JSON.stringify([item.cwd, item.backendId, item.sessionId])
  );
}

export function availableInProject(item: Conversation, project?: string) {
  try {
    const owner = localStorage.getItem(conversationKey(item));
    // Unassigned native history remains available for explicit adoption.
    return owner === null || owner === (project ?? "");
  } catch {
    return true;
  }
}

export const DELIVERY_KEY = "fq-agent-pending-delivery-v1";
export function canRetryDelivery(pending: PendingDelivery | null) {
  return pending?.status === "not_received" || pending?.status === "refused";
}

export function rebindPendingDelivery(
  pending: PendingDelivery | null,
  previous: SessionReference | null,
  current: SessionReference,
): PendingDelivery | null {
  if (!pending || pending.session === current.id) return pending;
  if (
    previous?.id !== pending.session ||
    previous.backendId !== current.backendId ||
    previous.sessionId !== current.sessionId ||
    previous.cwd !== current.cwd
  )
    return pending;
  return {
    ...pending,
    session: current.id,
    status: "unconfirmed",
    reason: undefined,
  };
}
export function deliveryWasObserved(
  pending: PendingDelivery | null,
  resourceId: string,
  event: { type: string; id?: unknown },
) {
  return (
    !!pending &&
    pending.session === resourceId &&
    event.type === "user.message" &&
    event.id === pending.clientMessageId
  );
}

export function readPendingDelivery(
  storage: Pick<Storage, "getItem">,
  project?: string,
): PendingDelivery | null {
  try {
    const value = JSON.parse(
      storage.getItem(projectAgentKey(DELIVERY_KEY, project)) || "null",
    );
    return value &&
      ["session", "clientMessageId", "text", "draft"].every(
        (key) => typeof value[key] === "string" && value[key].length > 0,
      )
      ? // A saved negative lookup is only a point-in-time observation. Refresh
        // must recheck the original ID before offering another send.
        {
          session: value.session,
          clientMessageId: value.clientMessageId,
          text: value.text,
          draft: value.draft,
          ...(value.budget && {budget: value.budget}),
          ...(Number.isSafeInteger(value.expectedTurn) && {expectedTurn:value.expectedTurn}),
          ...(typeof value.resumeKey === "string" ? { resumeKey: value.resumeKey } : {}),
        }
      : null;
  } catch {
    return null;
  }
}

// Rebind an existing native conversation only. A transient failure must never
// fall through to opening a fresh conversation or resubmitting a message.
export async function recoverNativeSession(
  client: Pick<FlagQaiClient, "getSession" | "openSession"> & Partial<Pick<FlagQaiClient, "listSessions">>,
  reference: SessionReference,
  cwd: string,
  signal?: AbortSignal,
) {
  if (reference.cwd !== cwd)
    throw new Error("The saved Agent session belongs to another workspace.");
  try {
    const current = await client.getSession(reference.id, { signal });
    if (conversationKey(current) !== conversationKey(reference))
      throw new Error(
        "The saved Agent session no longer matches the native conversation.",
      );
    return current;
  } catch (problem) {
    if (!(problem instanceof FlagQaiApiError) || problem.status !== 404)
      throw problem;
  }
  let resumed: SessionResource;
  try {
    resumed = await client.openSession({
      backendId: reference.backendId,
      cwd,
      sessionId: reference.sessionId,
    }, { signal });
  } catch (error) {
    // Another window can win the resume race after the old resource disappears.
    if (!(error instanceof FlagQaiApiError) || error.code !== "session_already_active" || !client.listSessions)
      throw error;
    const active = (await client.listSessions({ signal })).find(item =>
      item.availability === "active" && conversationKey(item) === conversationKey(reference));
    if (!active?.resourceId) throw error;
    resumed = await client.getSession(active.resourceId, { signal });
  }
  if (conversationKey(resumed) !== conversationKey(reference))
    throw new Error("The resumed session does not match the saved conversation.");
  return resumed;
}
