import { readPlan, type PlanRef } from "../state/optimization-history";
import type { ProgramSnapshot } from "../contracts/quantum-workspace";
import { parseChip } from "../state/synthesis-chip";
import { useEffect, useState, useRef } from "react";
import type { WorkspaceState } from "../contracts/quantum-workspace";
import {
  initialSettings,
  recipes,
  synthesisInput,
  type Recipe,
  type SynthesisSettings,
} from "../state/synthesis-recipe";

const baseKey = "fq-synth-programs-v1";
type Draft = {
  archived?: PlanRef;
  id: string;
  name: string;
  body: string;
  settings: SynthesisSettings;
};
function validChip(c: unknown) {
  try {
    parseChip(c);
    return true;
  } catch {
    return false;
  }
}
const validSelection = (d: Pick<Draft, "id" | "settings">) =>
  (!d?.settings?.chip || validChip(d.settings.chip)) &&
  typeof d?.id === "string" &&
  Object.hasOwn(recipes, d.settings?.input) &&
  ["depth", "width"].includes(d.settings.objective) &&
  [d.settings.width, d.settings.x, d.settings.y, d.settings.size].every(
    (n) => Number.isInteger(n) && n >= 1 && n <= 16,
  ) &&
  typeof d.settings.depth === "string" &&
  (d.settings.fabric === undefined ||
    ["grid", "ring", "custom"].includes(d.settings.fabric)) &&
  (d.settings.edges === undefined ||
    (typeof d.settings.edges === "string" && d.settings.edges.length <= 750)) &&
  (d.settings.native === undefined ||
    (typeof d.settings.native === "string" &&
      d.settings.native.length <= 200)) &&
  typeof d.settings.line === "boolean" &&
  typeof d.settings.basis === "boolean";

const validDraft = (d: Draft) =>
  validSelection(d) && typeof d.name === "string" && typeof d.body === "string";

function restoreStudio(state: WorkspaceState, key: string) {
  let drafts: Draft[] = [];
  let active = "";
  const defaults = initialSettings(state);
  let settings =
    state.page === "synthesis"
      ? defaults
      : { ...defaults, input: "editor" as const };
  try {
    drafts = JSON.parse(localStorage.getItem(key) || "[]").filter(validDraft);
    if (state.project) {
      const saved = JSON.parse(
        localStorage.getItem(key + ":selection") || "null",
      );
      if (saved && validSelection(saved)) {
        settings = saved.settings;
        active = saved.id;
      }
    } else if (state.page === "synthesis") {
      active = sessionStorage.getItem(key) || "";
    }
  } catch {
    // Keep usable defaults if the browser has no readable backup.
  }
  const draft = drafts.find((item) => item.id === active);
  return {
    key,
    drafts,
    active: draft?.id ?? "",
    settings: draft?.settings ?? settings,
  };
}

export function useSynthesisStudio(state: WorkspaceState) {
  const storageKey = state.project ? baseKey + ":" + state.project.id : baseKey;
  const [scope, setScope] = useState(() => restoreStudio(state, storageKey));
  const [drafts, setDrafts] = useState(scope.drafts);
  const [active, setActive] = useState(scope.active);
  const [settings, setSettings] = useState(scope.settings);
  const [storageError, setStorageError] = useState(false);
  const draft = drafts.find((d) => d.id === active);
  const input = synthesisInput(state, settings, draft);
  const [restored, remember] = useState<{
    draft: string;
    program: ProgramSnapshot;
  }>();
  if (scope.key !== storageKey) {
    const next = restoreStudio(state, storageKey);
    setScope(next);
    setDrafts(next.drafts);
    setSettings(next.settings);
    setActive(next.active);
    setStorageError(false);
    remember(undefined);
  }
  useEffect(() => {
    if (!draft?.archived) return;
    let live = true;
    const id = draft.id;
    readPlan(draft.archived)
      .then((p) => {
        if (live && p) remember({ draft: id, program: p.program });
      })
      .catch(() => {
        if (live) setStorageError(true);
      });
    return () => {
      live = false;
    };
  }, [draft?.id, draft?.archived]);
  const restoredProgram =
    restored &&
    restored.draft === draft?.id &&
    restored.program.origin?.source === input.source
      ? restored.program
      : undefined;
  const previousScope = useRef<string | undefined>(undefined);
  useEffect(() => {
    const changed = previousScope.current !== storageKey;
    previousScope.current = storageKey;
    if (changed) return;
    if (state.page === "model" || state.page === "execution") {
      // Follow the edited source without resetting recipe constraints.
      setSettings((previous) => ({ ...previous, input: "editor" }));
      setActive("");
    }
  }, [storageKey, state.source, state.language, state.name]);
  useEffect(() => {
    try {
      if (state.project) {
        const key = storageKey + ":selection";
        if (settings.input === "editor") localStorage.removeItem(key);
        else
          localStorage.setItem(key, JSON.stringify({ id: active, settings }));
      } else sessionStorage.setItem(storageKey, active);
    } catch {
      /* In-memory selection remains available. */
    }
  }, [active, settings, storageKey]);
  const store = (items: Draft[]) => {
    setDrafts(items);
    try {
      localStorage.setItem(storageKey, JSON.stringify(items));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  };
  function select(key: SynthesisSettings["input"], item?: Draft) {
    setActive(item?.id || "");
    setSettings(item?.settings ?? { ...settings, input: key });
  }
  function update(next: SynthesisSettings) {
    setSettings(next);
    if (draft)
      store(
        drafts.map((d) => (d.id === active ? { ...d, settings: next } : d)),
      );
  }
  function create(
    key: Recipe,
    body: string,
    name: string,
    chosen = settings,
    archived?: PlanRef,
    program?: ProgramSnapshot,
  ) {
    const id = crypto.randomUUID();
    let label = name,
      i = 2;
    while (drafts.some((d) => d.name === label)) label = name + " " + i++;
    const item = {
      id,
      name: label,
      archived,
      body,
      settings: { ...chosen, input: key },
    };
    if (archived && program) remember({ draft: id, program });
    store([item, ...drafts]);
    select(key, item);
  }
  function edit(body: string) {
    if (body === input.body || settings.input === "editor") return;
    if (!draft) create(settings.input, body, input.name + " · copy");
    else store(drafts.map((d) => (d.id === active ? { ...d, body } : d)));
  }
  function rename(name: string) {
    if (draft && name.trim())
      store(
        drafts.map((d) => (d.id === active ? { ...d, name: name.trim() } : d)),
      );
  }
  function remove() {
    if (!draft) return;
    store(drafts.filter((d) => d.id !== active));
    select(settings.input);
  }
  return {
    settings,
    update,
    drafts,
    draft,
    select,
    create,
    rename,
    remove,
    edit,
    input,
    storageError,
    restoredProgram,
  };
}
export type Studio = ReturnType<typeof useSynthesisStudio>;
