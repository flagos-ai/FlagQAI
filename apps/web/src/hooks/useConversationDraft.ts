import { useEffect, useState, type SetStateAction } from "react";
import {
  ATTACHMENT_KEY,
  restoreAttachments,
  type AgentAttachment,
} from "../state/agent-attachments";
import {
  conversationKey,
  projectAgentKey,
  stored,
  type SessionReference,
} from "../state/agent-recovery";

const promptKey = "fq-agent-prompt-draft-v1";
type Draft = { resumeKey?: string; scope: string; draft: string; attachments: AgentAttachment[] };

function read(scope: string, legacy?: string): Draft {
  try {
    const raw = localStorage.getItem(scope);
    if (raw) {
      const { draft, attachments, resumeKey } = JSON.parse(raw);
      return {
        scope,
        resumeKey: typeof resumeKey === "string" && draft ? resumeKey : undefined,
        draft: typeof draft === "string" ? draft.slice(0, 6000) : "",
        attachments: restoreAttachments(JSON.stringify(attachments)),
      };
    }
    if (legacy !== undefined)
      return {
        scope,
        draft: (localStorage.getItem(promptKey + legacy) || "").slice(0, 6000),
        attachments: restoreAttachments(
          localStorage.getItem(ATTACHMENT_KEY + legacy),
        ),
      };
  } catch {
    // Storage can be unavailable in a private window.
  }
  return { scope, draft: "", attachments: [] };
}

// A resource ID can change on reconnect. Store the prompt and its attachments
// atomically under the durable conversation, never under a transient resource.
export function useConversationDraft(
  project: string | undefined,
  session: SessionReference | null,
  adoptDraft: boolean | { parent: string },
) {
  const base = projectAgentKey("fq-agent-composer-v2", project);
  const legacy = projectAgentKey("", project);
  const [initial] = useState(() => stored(project));
  const owner = session ?? initial;
  const scope = owner ? base + ":" + conversationKey(owner) : base;
  const [failed] = useState(() => new Map<string, Draft>());
  const [state, update] = useState(() => read(scope, legacy));
  const [saved, setSaved] = useState(true);
  if (state.scope !== scope) {
    const next = failed.get(scope) ?? read(scope);
    // An explicit message fork copies the unsent follow-up, never attachments.
    // The original conversation keeps its own draft.
    const empty = !next.draft && !next.attachments.length;
    if (empty && adoptDraft === true && state.scope === base)
      update({ ...state, scope });
    else if (empty && !state.resumeKey && typeof adoptDraft === "object" && state.scope === base + ":" + adoptDraft.parent)
      update({ ...next, draft: state.draft });
    else update(next);
  }
  useEffect(() => {
    if (state.scope !== scope) return;
    try {
      const { draft, attachments } = state;
      if (draft || attachments.length)
        localStorage.setItem(scope, JSON.stringify({ draft, attachments, resumeKey: state.resumeKey }));
      else localStorage.removeItem(scope);
      if (adoptDraft === true) localStorage.removeItem(base);
      localStorage.removeItem(promptKey + legacy);
      localStorage.removeItem(ATTACHMENT_KEY + legacy);
      failed.delete(scope);
      setSaved(true);
    } catch {
      failed.set(scope, state);
      setSaved(false);
    }
  }, [state, scope, base, adoptDraft, legacy, failed]);
  // Async file reads and late submission receipts must not mutate another chat.
  const setDraft = (next: SetStateAction<string>) =>
    update(previous => {
      if (previous.scope !== scope) return previous;
      const draft = typeof next === "function" ? next(previous.draft) : next;
      return { ...previous, draft, resumeKey: draft ? previous.resumeKey : undefined };
    });
  const prepareContinuation = (value: { draft: string; resumeKey: string }, expectedDraft = "") =>
    update(previous => previous.scope === scope && previous.draft === expectedDraft && !previous.attachments.length
      ? { ...previous, ...value } : previous);
  const setAttachments = (next: SetStateAction<AgentAttachment[]>) =>
    update((previous) =>
      previous.scope !== scope
        ? previous
        : {
            ...previous,
            attachments:
              typeof next === "function" ? next(previous.attachments) : next,
          },
    );
  return { ...state, prepareContinuation, setDraft, setAttachments, saved };
}
