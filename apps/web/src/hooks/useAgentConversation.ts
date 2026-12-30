import { sourceControlRequest } from "../api/source-control";
import { continuationKey } from "../state/agent-continuation";
import { saveTaskCheckpoint } from "../state/task-checkpoint";
import { parkChat } from "./useBackgroundTasks";
import { onWorkspaceWake } from "../state/workspace-lifecycle";
import { needsProvider, type StartupIssue } from "../state/agent-startup";
import { useTurnChanges } from "./useTurnChanges";
import {
  changeMode,
  chatMode,
  confirmed,
  hasModes,
  submittedMode,
  type ChatMode,
} from "../state/chat-mode";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  AgentEventRecord,
  AutoCompactionPolicy,
  TaskBudget,
  BackendResource,
  PermissionDecision,
  QuestionAnswers,
  SessionCatalogResource,
  SessionResource,
} from "../../../../packages/sdk/index.d.ts";
import { FlagQaiApiError, FLAGQAI_SDK_PROTOCOL_VERSION } from "../../../../packages/sdk/index.mjs";
import { harnessClient, workspaceAgentConfig } from "../api/harness";
import { applyAgentRecord, emptyAgentView } from "../state/agent-view";
import {
  DELIVERY_KEY,
  projectAgentKey,
  availableInProject,
  conversationKey,
  canRetryDelivery,
  deliveryWasObserved,
  readPendingDelivery,
  rebindPendingDelivery,
  recoverNativeSession,
  stored,
  remember,
  type PendingDelivery,
} from "../state/agent-recovery";
// Bounded browser-only diagnostics. No prompt, model or session identifiers.
function measure(stage: string, start: number) {
  const name = "flagqai.local." + stage;
  performance.clearMeasures(name);
  performance.measure(name, { start });
}
const message = (error: unknown) =>
  error instanceof Error ? error.message : "Agent request failed.";
// Recovery uses the original backend. Only new chats need a provider check.
const checkBackend = async (item: BackendResource, signal: AbortSignal) => {
  const { auth, loginInSession } = item.detection;
  if (loginInSession || auth === "ok" || (item.id !== "dsh" && auth !== "missing")) return false;
  // Some installations use native credentials without a provider manager.
  const providers = await harnessClient.listProviders({ backendId: item.id, signal })
    .catch(() => undefined);
  if (signal.aborted) throw signal.reason;
  return needsProvider(item, providers);
};

export function useAgentConversation(project?: string, panelOpen = false) {
  const deliveryKey = projectAgentKey(DELIVERY_KEY, project);
  const [owner, setOwner] = useState(project);
  const [view, setView] = useState(emptyAgentView),
    [attached, setSession] = useState<SessionResource | null>(null),
    [backends, setBackends] = useState<BackendResource[]>([]),
    [startupIssue, setStartupIssue] = useState<StartupIssue>(),
    [cwd, setCwd] = useState(""),
    [worktrees, setWorktrees] = useState<string[]>([]),
    [backend, setBackend] = useState("dsh");
  // Do not expose a previous session during the render before effects run.
  const session = owner === project ? attached : null;
  const [budget, setBudget] = useState<TaskBudget>();
  const saveBudget = (next?: TaskBudget) => {
    if (!session || session !== active.current) return false;
    try {
      const key = "fq-task-budget-v1:" + conversationKey(session);
      if (next) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
      setBudget(next);
      return true;
    } catch { return false; }
  };
  const [phase, setPhase] = useState<
      "offline" | "connecting" | "connected" | "reconnecting" | "ready"
    >("offline"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [switchingChat, setSwitchingChat] = useState(false),
    [sending, setSending] = useState(false),
    [stopping, setStopping] = useState(false),
    [answering, setAnswering] = useState<string | null>(null),
    [compacting, setCompacting] = useState(false),
    [sessionNotice, setSessionNotice] = useState("");
  const waitingForInput = !!(Object.keys(view.permissions).length || Object.keys(view.questions).length);
  useEffect(() => {
    if (session && phase === "connected" && view.projected)
      saveTaskCheckpoint(project, session, view.task, view.working, waitingForInput);
  }, [project, session, phase, view.projected, view.task, view.working, waitingForInput]);
  const changes = useTurnChanges(project, session,
    phase === "connected" && view.projected && !view.working && view.task?.outcome
      ? view.task.messageId : undefined);
  useEffect(() => {
    if (!sessionNotice) return;
    if (view.context?.compaction) {
      setSessionNotice("");
      return;
    }
    const timer = window.setTimeout(() => setSessionNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [sessionNotice, view.context?.compaction]);
  const stream = useRef<AbortController | null>(null),
    active = useRef<SessionResource | null>(null),
    cursor = useRef(0),
    generation = useRef(0),
    mounted = useRef(true),
    operation = useRef(false),
    stopRequest = useRef(false),
    submitRequest = useRef(false);
  const loadDelivery = () => {
    try {
      return readPendingDelivery(sessionStorage, project);
    } catch {
      return null;
    }
  };
  const [pendingDelivery, setPendingDelivery] = useState(loadDelivery);
  const outbound = useRef<PendingDelivery | null>(pendingDelivery);
  const observedDeliveries = useRef(new Set<string>());
  const [confirmedDraft, setConfirmedDraft] = useState<string | null>(null);
  const delivery = (value: PendingDelivery | null) => {
    const previous = outbound.current;
    const resource = active.current;
    // Persist only an opaque lookup ID. Prompts and attachments stay out
    // of the cross-window receipt record.
    if (resource) {
      const key = "fq-receipt-v1:" + conversationKey(resource);
      try {
        if (value?.session === resource.id && value.text)
          localStorage.setItem(key, value.clientMessageId);
        else if (!value && previous && localStorage.getItem(key) === previous.clientMessageId)
          localStorage.removeItem(key);
      } catch { /* The current tab can still reconcile the request. */ }
    }
    outbound.current = value;
    setPendingDelivery(value);
    try {
      if (value) sessionStorage.setItem(deliveryKey, JSON.stringify(value));
      else sessionStorage.removeItem(deliveryKey);
    } catch {
      /* In-memory retry remains available if storage is unavailable. */
    }
  };
  const latency = useRef<{
    id: string;
    sent: number;
    start: number;
    observed: boolean;
  } | null>(null);
  const [initialDraft, setInitialDraft] = useState<{ id: string; source: true | { parent: string } }>();
  const attach = useCallback((resource: SessionResource, adoptDraft: boolean | { parent: string } = false) => {
    if (!availableInProject(resource, project))
      throw new Error("This conversation belongs to a different project.");
    stream.current?.abort();
    latency.current = null;
    const controller = new AbortController();
    stream.current = controller;
    let pending = rebindPendingDelivery(outbound.current, stored(project), resource);
    const resume = !!resource.sessionId && !!active.current &&
      conversationKey(active.current) === conversationKey(resource);
    active.current = resource;
    try {
      setBudget(JSON.parse(localStorage.getItem("fq-task-budget-v1:" + conversationKey(resource)) ?? "null") ?? undefined);
    } catch { setBudget(undefined); }
    if (!pending) {
      try {
        const clientMessageId = localStorage.getItem("fq-receipt-v1:" + conversationKey(resource));
        if (clientMessageId) pending = {
          clientMessageId, session: resource.id, text: "", draft: "", status: "unconfirmed",
        };
      } catch { /* No persistent lookup is available. */ }
    }
    if (pending !== outbound.current) delivery(pending);
    cursor.current = 0;
    setView(previous => resume
      ? { ...previous, projected: false, codeStream: undefined }
      : emptyAgentView());
    setSessionNotice("");
    setStartupIssue(undefined);
    setInitialDraft(adoptDraft ? { id: resource.id, source: adoptDraft } : undefined);
    setSession(resource);
    setBackend(resource.backendId);
    remember(resource, project);
    setPhase("connecting");
    let reader: AbortController | undefined;
    const reconnect = () => reader?.abort();
    const stopWake = onWorkspaceWake(reconnect);
    // A network change can leave HTTP open without delivering another event.
    // Recheck the local stream immediately on link loss too. Localhost can
    // still work while the OS reports offline, so never gate on navigator.onLine.
    window.addEventListener("offline", reconnect);
    window.addEventListener("online", reconnect);
    void (async () => {
      let retries = 0;
      // Preserve every event in order, but avoid rendering the whole IDE
      // for each token and its corresponding native view patch.
      let queue: AgentEventRecord[] = [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      let lastPaint = -Infinity;
      const flush = () => {
        clearTimeout(timer);
        timer = undefined;
        if (!queue.length || controller.signal.aborted) return;
        const batch = queue;
        queue = [];
        lastPaint = performance.now();
        setView((previous) => batch.reduce(applyAgentRecord, previous));
      };
      controller.signal.addEventListener("abort", () => clearTimeout(timer), {
        once: true,
      });
      while (!controller.signal.aborted) {
        // Replace only the event reader after sleep. Keep the conversation,
        // delivery receipt and cursor; never resubmit the outstanding turn.
        const attempt = new AbortController();
        reader = attempt;
        // The SDK's idle timeout starts after HTTP headers. A stalled fetch
        // or heartbeat-only response must not strand a pending decision.
        let ready = false;
        const handshake = window.setTimeout(() => attempt.abort(), 12000);
        try {
          for await (const record of harnessClient.events(resource.id, {
            signal: AbortSignal.any([controller.signal, attempt.signal]),
            lastEventId: cursor.current,
          })) {
            if (controller.signal.aborted || active.current?.id !== resource.id)
              return;
            if (attempt.signal.aborted) break;
            if (!ready && record.event.type === "session.view") {
              ready = true;
              window.clearTimeout(handshake);
              retries = 0;
              setPhase("connected");
              setError("");
            }
            if (record.id > cursor.current)
              changes.observe(resource, record.event);
            cursor.current = Math.max(cursor.current, record.id);
            const pending = outbound.current;
            if (
              pending &&
              deliveryWasObserved(pending, resource.id, record.event)
            ) {
              observedDeliveries.current.add(pending.clientMessageId);
              setConfirmedDraft(pending.draft);
              delivery(null);
            }
            const event = record.event;
            const timing = latency.current;
            if (timing && !record.meta?.replay && !event.parentCallId) {
              if (event.type === "user.message" && event.id === timing.id)
                timing.observed = true;
              if (timing.observed) {
                const delta = event.delta as
                  | { kind?: string; text?: string }
                  | undefined;
                if (
                  (event.type === "assistant.delta" &&
                    delta?.kind === "text" &&
                    delta.text) ||
                  (event.type === "assistant.message" && event.canonical)
                ) {
                  measure("request-to-reply", timing.sent);
                  measure("send-to-reply", timing.start);
                  latency.current = null;
                } else if (event.type === "turn.end") latency.current = null;
              }
            }
            queue.push(record);
            const incremental =
              event.type === "assistant.delta" ||
              event.type === "tool.output" ||
              (event.type === "session.view" &&
                event.working === true &&
                !event.reset);
            const wait = 32 - (performance.now() - lastPaint);
            if (!incremental || wait <= 0 || queue.length >= 128) flush();
            else if (timer === undefined) timer = setTimeout(flush, wait);
          }
          throw new Error(
            "Agent stream closed. Reconnecting to native session history…",
          );
        } catch (problem) {
          window.clearTimeout(handshake);
          if (controller.signal.aborted) return;
          flush();
          // Retain transcript rows, but require a fresh native snapshot before
          // accepting input after reconnect; opening HTTP alone is insufficient.
          setView((previous) => ({
            ...previous,
            projected: false,
            codeStream: undefined,
          }));
          if (
            problem instanceof FlagQaiApiError &&
            [403, 404].includes(problem.status)
          ) {
            setError(message(problem));
            stream.current = null;
            // The native service may have restarted. Rebind the same durable
            // conversation through connect(), never create another task.
            setStartupIssue("resume");
            setPhase(problem.status === 404 ? "offline" : "ready");
            return;
          }
          setPhase("reconnecting");
          if (attempt.signal.aborted) continue;
          setError(message(problem));
          const delay = Math.min(1000 * 2 ** retries++, 10000);
          await new Promise<void>((resolve) => {
            const finish = () => {
              clearTimeout(timer);
              attempt.signal.removeEventListener("abort", finish);
              controller.signal.removeEventListener("abort", finish);
              resolve();
            };
            const timer = setTimeout(finish, delay);
            attempt.signal.addEventListener("abort", finish, { once: true });
            controller.signal.addEventListener("abort", finish, { once: true });
          });
        } finally {
          window.clearTimeout(handshake);
        }
      }
    })().finally(() => {
      stopWake();
      window.removeEventListener("offline", reconnect);
      window.removeEventListener("online", reconnect);
    });
  }, [project]);
  const connect = useCallback(
    async (create = true, quiet = false) => {
      if (operation.current) return;
      operation.current = true;
      const ticket = ++generation.current;
      setBusy(true);
      if (!quiet) setError("");
      const signal = AbortSignal.timeout(8000);
      let issue: StartupIssue = "workspace";
      try {
        const config = await workspaceAgentConfig(signal);
        issue = "offline";
        const health = await harnessClient.health({ signal });
        if (health.product !== "FlagQAI" || health.protocolVersion !== FLAGQAI_SDK_PROTOCOL_VERSION) {
          issue = "incompatible";
          throw new Error("Incompatible Agent service. Check runtime diagnostics.");
        }
        // History loads independently when the user opens the history panel.
        const available = await harnessClient.listBackends({ signal });
        if (!mounted.current || ticket !== generation.current) return;
        setCwd(config.cwd);
        const isolatedRoots = Object.keys(config.worktrees ?? {}).filter(path => config.worktrees?.[path] === project);
        setWorktrees(isolatedRoots);
        setBackends(available);
        const reference = stored(project);
        if (!health.backendCount || !available.length) {
          issue = "missing";
          throw new Error("FlagQAI is running without an Agent backend.");
        }
        if (reference && (reference.cwd === config.cwd || isolatedRoots.includes(reference.cwd))) {
          issue = "resume";
          const existing = await recoverNativeSession(
            harnessClient,
            reference,
            reference.cwd,
            signal,
          );
          if (mounted.current && ticket === generation.current)
            attach(existing);
          return;
        }
        const installed = available.filter(b => b.detection.installed);
        // Discovery may suggest an installed alternative, but never silently
        // start a session with a different backend than the one displayed.
        const selected = installed.find(b => b.id === backend) ?? (!create ? installed[0] : undefined);
        if (!selected) {
          setStartupIssue(installed.length ? "unavailable" : "missing");
          setPhase("ready");
          return;
        }
        setBackend(selected.id);
        const configure = await checkBackend(selected, signal);
        if (!mounted.current || ticket !== generation.current) return;
        setStartupIssue(configure ? "provider" : undefined);
        if (create && !configure) {
          issue = "start";
          const opened = await harnessClient.openSession({
            backendId: selected.id,
            cwd: config.cwd,
          });
          if (mounted.current && ticket === generation.current) attach(opened, true);
        } else {
          setPhase("ready");
          setError("");
        }
      } catch (problem) {
        if (mounted.current && ticket === generation.current) {
          if (problem instanceof FlagQaiApiError && ["session_occupied", "session_already_active"].includes(problem.code))
            issue = "occupied";
          if (signal.aborted && (issue === "workspace" || issue === "offline")) issue = "timeout";
          const transient = ["workspace", "offline", "timeout"].includes(issue) ||
            (issue === "resume" && (signal.aborted || problem instanceof TypeError ||
              (problem instanceof FlagQaiApiError && (problem.status >= 500 || problem.status === 429))));
          setStartupIssue(issue);
          setPhase(transient ? (stored(project) ? "reconnecting" : "offline") : "ready");
          if (issue === "start" || issue === "resume") setError(message(problem));
        }
      } finally {
        if (mounted.current && ticket === generation.current) {
          operation.current = false;
          setBusy(false);
        }
      }
    },
    [attach, backend, project],
  );
  useLayoutEffect(() => {
    mounted.current = true;
    if (owner !== project) {
      active.current = null;
      stream.current = null;
      operation.current = submitRequest.current = stopRequest.current = false;
      latency.current = null;
      observedDeliveries.current.clear();
      outbound.current = loadDelivery();
      setPendingDelivery(outbound.current);
      setConfirmedDraft(null);
      setOwner(project);
      setSwitchingChat(false);
      setStartupIssue(undefined);
      setCwd("");
      setWorktrees([]);
      setBackends([]);
      setSession(null);
      setView(emptyAgentView());
      setPhase("offline");
      setBusy(false);
      setSending(false);
      setStopping(false);
      setCompacting(false);
      setAnswering(null);
      setSessionNotice("");
      setError("");
    }
    let live = true;
    queueMicrotask(() => {
      if (live) void connect(false, true);
    });
    return () => {
      live = false;
      mounted.current = false;
      generation.current++;
      stream.current?.abort();
    };
  }, [project]);
  useEffect(() => {
    if (
      !["offline", "reconnecting"].includes(phase) ||
      (!stored(project) && !panelOpen) ||
      (stream.current && !stream.current.signal.aborted)
    )
      return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    let connecting = false;
    const retry = async () => {
      if (cancelled || connecting) return;
      connecting = true;
      await connect(false, true);
      connecting = false;
      if (!cancelled)
        timer = setTimeout(retry, Math.min(1000 * 2 ** attempts++, 10000));
    };
    const online = () => {
      clearTimeout(timer);
      attempts = 0;
      void retry();
    };
    const stopWake = onWorkspaceWake(online);
    window.addEventListener("online", online);
    timer = setTimeout(retry, 1000);
    return () => {
      stopWake();
      window.removeEventListener("online", online);
      cancelled = true;
      clearTimeout(timer);
    };
  }, [phase, connect, project, panelOpen]);
  useEffect(() => {
    if (
      !pendingDelivery ||
      pendingDelivery.status === "refused" ||
      sending ||
      phase !== "connected" ||
      !view.projected ||
      session?.id !== pendingDelivery.session
    )
      return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const attempt = new AbortController();
      const abort = () => attempt.abort();
      controller.signal.addEventListener("abort", abort, { once: true });
      const deadline = setTimeout(abort, 10000);
      try {
        const result = await harnessClient.messageDelivery(
          pendingDelivery.session,
          pendingDelivery.clientMessageId,
          { signal: attempt.signal },
        );
        if (controller.signal.aborted || outbound.current !== pendingDelivery)
          return;
        if (result.status === "accepted") {
          setConfirmedDraft(pendingDelivery.draft);
          delivery(null);
          return;
        }
        if (result.status === "not_received" || result.status === "refused") {
          if (
            pendingDelivery.status !== result.status ||
            pendingDelivery.reason !== result.reason
          )
            delivery({
              ...pendingDelivery,
              status: result.status,
              reason: result.reason,
            });
          if (result.status === "refused") return;
        }
      } catch {
        // HTTP errors, lost responses and timeouts cannot establish absence.
        // Continue read-only reconciliation; never resubmit on a timer.
      } finally {
        clearTimeout(deadline);
        controller.signal.removeEventListener("abort", abort);
      }
      if (!controller.signal.aborted) timer = setTimeout(check, 3000);
    };
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [pendingDelivery, sending, phase, view.projected, session?.id]);
  const choose = async (
    item?: Pick<SessionCatalogResource, "cwd" | "sessionId" | "backendId" | "resourceId" | "availability">,
    targetBackend = backend,
    fork?: { anchor?: string },
    isolated: boolean | "automatic" = false,
  ) => {
    if (
      operation.current || sending || answering || compacting ||
      stopRequest.current || view.stop === "stopping" ||
      (fork && (view.working || Object.keys(view.permissions).length || Object.keys(view.questions).length))
    )
      return false;
    if (!cwd) {
      setError("Connect to FlagQAI before creating or resuming a session.");
      return false;
    }
    if (
      outbound.current &&
      (!item ||
        item.sessionId !== active.current?.sessionId ||
        item.backendId !== active.current?.backendId)
    ) {
      setError(
        "Resolve the pending message in this conversation before switching sessions.",
      );
      return false;
    }
    if (item && (!availableInProject(item, project) || (item.cwd !== cwd && !worktrees.includes(item.cwd)))) {
      setError("This conversation belongs to a different project.");
      return false;
    }
    if (item?.availability === "occupied") {
      setError("This session is open in another client. Close it there first.");
      return false;
    }
    operation.current = true;
    setBusy(true);
    setError("");
    const ticket = ++generation.current;
    setSwitchingChat(true);
    let branchId: string | undefined;
    try {
      if (fork) {
        const parent = active.current;
        if (parent?.cwd !== cwd || !parent?.capabilities?.includes("fork") || parent.backendId !== targetBackend ||
            item || compacting || view.context?.compaction || !view.projected) return false;
        const title = ("Fork · " + (view.title || parent.sessionId)).slice(0, 240);
        const branch = await harnessClient.forkSession(parent.id, { title, anchor: fork.anchor });
        if (!mounted.current || ticket !== generation.current) return false;
        if (branch.cwd !== cwd || branch.ref.backendId !== parent.backendId ||
            !branch.ref.sessionId || branch.ref.sessionId === parent.sessionId)
          throw new Error("Invalid conversation fork.");
        branchId = branch.ref.sessionId;
        try {
          localStorage.setItem(conversationKey({ ...branch.ref, cwd }), project ?? "");
        } catch {
          // A blocked local store does not invalidate a native session.
        }
      } else if (!item) {
        const candidate = backends.find(b => b.id === targetBackend);
        if (!candidate?.detection.installed) {
          if (!active.current) setStartupIssue("unavailable");
          setError("This Agent is not installed.");
          return false;
        }
        const configure = await checkBackend(candidate, AbortSignal.timeout(8000));
        if (!mounted.current || ticket !== generation.current) return false;
        if (configure) {
          setBackend(targetBackend);
          if (!active.current) setStartupIssue("provider");
          else setError("Set up the selected Agent in Models and providers.");
          return false;
        }
      }
      let directory = item?.cwd ?? cwd;
      if (isolated) {
        if (!project || item || fork) return false;
        const checkout = await sourceControlRequest<{cwd: string | null}>(project, "worktree-create",
          {automatic: isolated === "automatic"});
        if (!mounted.current || ticket !== generation.current) return false;
        if (checkout.cwd) directory = checkout.cwd;
        else if (isolated !== "automatic" || checkout.cwd !== null)
          throw Error("Could not verify the new worktree.");
      }
      const opened = item?.resourceId
        ? await recoverNativeSession(harnessClient, { ...item, id: item.resourceId }, directory, AbortSignal.timeout(10000))
        : await harnessClient.openSession({
            backendId: item?.backendId || targetBackend,
            cwd: directory,
            ...(branchId ? { sessionId: branchId } : item ? { sessionId: item.sessionId } : {}),
          });
      if (!mounted.current || ticket !== generation.current) return false;
      if (opened.cwd !== directory) throw new Error("Agent opened the wrong working directory.");
      if (directory !== cwd && isolated) setWorktrees(paths => [...paths, directory]);
      if (branchId && (opened.sessionId !== branchId || opened.cwd !== cwd || opened.backendId !== targetBackend))
        throw new Error("Could not verify the new conversation.");
      if (item && conversationKey(opened) !== conversationKey(item))
        throw new Error("The selected conversation changed. Refresh history.");
      if (session && conversationKey(session) !== conversationKey(opened) &&
          (view.working || view.task?.outcome || Object.keys(view.permissions).length || Object.keys(view.questions).length ||
           (session.cwd !== cwd && (changes.live || changes.turns.length))))
        parkChat(project, session, view.title,
          session.cwd === cwd && view.task?.outcome === "completed" && !view.working);
      // A delivery retry belongs to its original conversation, not a newly chosen one.
      if (
        active.current?.sessionId !== opened.sessionId ||
        active.current?.backendId !== opened.backendId
      )
        delivery(null);
      attach(opened, fork?.anchor && session ? { parent: conversationKey(session) } : !item && !active.current);
      if (branchId) setSessionNotice("Switched to conversation fork");
      return true;
    } catch (problem) {
      if (mounted.current && ticket === generation.current)
        setError(branchId ? "Fork created. Open it from /resume." : message(problem));
      return false;
    } finally {
      if (mounted.current && ticket === generation.current) {
        operation.current = false;
        setBusy(false);
        setSwitchingChat(false);
      }
    }
  };
  const setChatMode = async (mode: ChatMode) => {
    const current = active.current;
    if (
      !current ||
      operation.current ||
      submitRequest.current ||
      outbound.current ||
      phase !== "connected" ||
      !view.projected ||
      view.working ||
      view.context?.compaction ||
      stopRequest.current ||
      Object.keys(view.permissions).length ||
      Object.keys(view.questions).length
    )
      return false;
    operation.current = true;
    setBusy(true);
    setError("");
    try {
      const controls = await changeMode(harnessClient, current.id, mode);
      if (active.current !== current || !mounted.current) return false;
      setView((v) => ({ ...v, controls }));
      return true;
    } catch (error) {
      // The first step may have succeeded even if the second failed.
      const controls = await harnessClient
        .getSessionControls(current.id)
        .catch(() => null);
      if (active.current === current && mounted.current) {
        if (controls) setView((v) => ({ ...v, controls }));
        setError(message(error));
      }
      return false;
    } finally {
      operation.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const send = async (text: string, draft = text, requestId?: string, resumeKey?: string, steerTurn?: number, confirmShared = false) => {
    const expectedTurn = outbound.current?.expectedTurn ?? steerTurn;
    const current = active.current;
    if (
      !current ||
      operation.current ||
      submitRequest.current ||
      phase !== "connected" ||
      !view.projected ||
      (expectedTurn === undefined ? view.working :
        !view.working || view.task?.turn !== expectedTurn || current.backendId !== "dsh") ||
      sending ||
      stopRequest.current ||
      view.stop === "stopping" ||
      Object.keys(view.permissions).length ||
      Object.keys(view.questions).length
    )
      return false;
    if (
      outbound.current &&
      (outbound.current.session !== current.id ||
        outbound.current.text !== text ||
        !canRetryDelivery(outbound.current))
    ) {
      setError(
        "An earlier message delivery is unresolved. Inspect its native transcript before sending different input.",
      );
      return false;
    }
    // Retry with the original intent. Never forward a restricted draft to
    // a session that changed permissions while this window was inactive.
    const start = performance.now();
    const mode = submittedMode(text);
    if (mode !== "agent" || hasModes(view.controls)) {
      operation.current = true;
      setBusy(true);
      try {
        const controls = await harnessClient.getSessionControls(current.id);
        if (!mounted.current || active.current !== current) return false;
        setView((v) => ({ ...v, controls }));
        if (!confirmed(controls, mode)) {
          setError(
            "The session mode changed. Review the selected mode before sending. Your draft is unchanged.",
          );
          return false;
        }
      } catch (error) {
        if (mounted.current) setError(message(error));
        return false;
      } finally {
        operation.current = false;
        if (mounted.current) setBusy(false);
      }
    }
    const input: PendingDelivery = {
      ...(outbound.current?.status === "refused"
        ? {
            ...outbound.current,
            clientMessageId: crypto.randomUUID(),
          }
        : outbound.current || {
            session: current.id,
            clientMessageId: requestId ?? crypto.randomUUID(),
            resumeKey,
            expectedTurn,
            budget: expectedTurn === undefined ? budget : undefined,
            text,
            draft,
          }),
      status: "unconfirmed",
      reason: undefined,
    };
    submitRequest.current = true;

    setConfirmedDraft(null);
    setSending(true);
    setSessionNotice("");
    setError("");
    try {
      measure("mode-check", start);
      if (input.resumeKey) {
        const activity = await harnessClient.sessionActivity(current.id, { signal: AbortSignal.timeout(8000) });
        if (!mounted.current || active.current !== current) return false;
        if (conversationKey(activity.session) !== conversationKey(current) ||
            activity.session.status !== "idle" || activity.waiting || activity.stopping ||
            activity.subagents.some(child => child.pending || child.status === "running") ||
            continuationKey(activity.task) !== input.resumeKey) {
          setError("Task state changed. Review the conversation and clear the continuation draft before starting another turn.");
          return false;
        }
      }
      if (mode === "agent" && expectedTurn === undefined) {
        const checkpoint = performance.now();
        if (!(await changes.begin(current, input.clientMessageId, input.text, confirmShared))) return false;
        measure("checkpoint", checkpoint);
      }
      if (!mounted.current || active.current !== current) return false;
      delivery(input);
      const sent = performance.now();
      latency.current = {
        id: input.clientMessageId,
        start,
        sent,
        observed: false,
      };
      const receipt = await harnessClient.submitMessage(current.id, {
        budget: input.budget,
        clientMessageId: input.clientMessageId,
        text: input.text,
        placement: expectedTurn === undefined ? "turn" : "steer",
        expectedTurn,
      }, { projectId: project, signal: AbortSignal.timeout(30000) });
      if (!mounted.current || active.current !== current) return false;
      measure("submit", sent);
      observedDeliveries.current.delete(input.clientMessageId);
      if (!receipt.accepted) {
        if (outbound.current?.clientMessageId === input.clientMessageId)
          delivery({
            ...outbound.current,
            status: "refused",
            reason: receipt.reason,
          });
        return false;
      }
      setConfirmedDraft(input.draft);
      if (outbound.current?.clientMessageId === input.clientMessageId)
        delivery(null);
      return true;
    } catch (problem) {
      if (!mounted.current || active.current !== current) return false;
      if (observedDeliveries.current.delete(input.clientMessageId)) return true;
      if (input.resumeKey && !outbound.current) setError(message(problem));
      if (outbound.current?.clientMessageId === input.clientMessageId)
        delivery({
          ...outbound.current,
          status: "unconfirmed",
          reason: message(problem),
        });
      return false;
    } finally {
      if (mounted.current && active.current === current) {
        submitRequest.current = false;
        setSending(false);
      }
    }
  };
  const setCompactionPolicy = async (
    input: Pick<AutoCompactionPolicy, "enabled" | "thresholdRatio">,
  ) => {
    const current = active.current;
    if (
      !current ||
      operation.current ||
      busy ||
      sending ||
      stopRequest.current ||
      view.stop === "stopping" ||
      phase !== "connected" ||
      view.working ||
      view.context?.compaction ||
      Object.keys(view.permissions).length ||
      Object.keys(view.questions).length
    )
      return null;
    operation.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await harnessClient.setCompactionPolicy(current.id, input);
      return mounted.current && active.current?.id === current.id
        ? result.policy
        : null;
    } catch (problem) {
      if (mounted.current && active.current?.id === current.id)
        setError(message(problem));
      return null;
    } finally {
      operation.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const compact = async () => {
    const current = active.current;
    if (
      !current ||
      operation.current ||
      busy ||
      sending ||
      stopRequest.current ||
      view.stop === "stopping" ||
      phase !== "connected" ||
      !view.context?.compactSupported ||
      view.context.compaction ||
      view.working ||
      Object.keys(view.permissions).length ||
      Object.keys(view.questions).length
    )
      return false;
    operation.current = true;
    setBusy(true);
    setCompacting(true);
    setSessionNotice("");
    setError("");
    try {
      const result = await harnessClient.compactSession(current.id);
      if (!mounted.current || active.current?.id !== current.id) return false;
      setSessionNotice(
        result.outcome === "unchanged"
          ? "No context needed compaction."
          : result.outcome === "requested"
            ? "Native compaction requested."
            : "Context compacted.",
      );
      return true;
    } catch (problem) {
      if (mounted.current && active.current?.id === current.id)
        setError(message(problem));
      return false;
    } finally {
      operation.current = false;
      if (mounted.current) {
        setBusy(false);
        setCompacting(false);
      }
    }
  };
  const stop = async (expectedTurn?: number) => {
    const current = active.current;
    if (
      !current ||
      stopRequest.current ||
      phase !== "connected" ||
      !view.projected ||
      view.stop === "stopping" ||
      (!view.working &&
        !Object.keys(view.permissions).length &&
        !Object.keys(view.questions).length)
    )
      return;
    stopRequest.current = true;
    setStopping(true);
    setError("");
    try {
      // Native session.control events, not this HTTP receipt, confirm termination.
      await harnessClient.cancelSession(current.id, expectedTurn === undefined
        ? { cause: "user" } : { cause: "interrupt", expectedTurn });
    } catch (problem) {
      if (mounted.current && active.current?.id === current.id)
        setError(
          "Stop request could not be confirmed. The Agent may still be running. Reconnect to check before retrying. " +
            message(problem),
        );
    } finally {
      stopRequest.current = false;
      if (mounted.current) setStopping(false);
    }
  };
  const answer = async (
    id: string,
    decision: PermissionDecision | QuestionAnswers | "cancel-question",
  ) => {
    if (
      !active.current ||
      answering ||
      stopRequest.current ||
      view.stop === "stopping" ||
      phase !== "connected" ||
      !view.projected
    )
      return;
    setAnswering(id);
    setError("");
    try {
      if (decision === "cancel-question")
        await harnessClient.cancelQuestion(active.current.id, id);
      else if ("answers" in decision)
        await harnessClient.answerQuestion(active.current.id, id, decision);
      else
        await harnessClient.answerPermission(active.current.id, id, decision);
    } catch (problem) {
      setError(message(problem));
    } finally {
      setAnswering(null);
    }
  };
  const switchModel = async (selection: {
    provider?: string;
    model: string;
  }) => {
    if (outbound.current) {
      setError("Resolve the pending message before switching models.");
      return false;
    }
    const current = active.current;
    if (
      !current ||
      operation.current ||
      sending ||
      stopRequest.current ||
      view.stop === "stopping" ||
      view.working ||
      Object.keys(view.permissions).length ||
      Object.keys(view.questions).length
    )
      return false;
    operation.current = true;
    setBusy(true);
    setError("");
    try {
      const replacement = await harnessClient.switchSessionModel(
        current.id,
        selection,
      );
      if (!mounted.current || active.current?.id !== current.id) return false;
      if (replacement.id === current.id) {
        setView((previous) => ({ ...previous, model: selection.model }));
        return true;
      }
      // A provider switch can replace the native session. Carry restrictive
      // modes across it, never copy elevated access into a new session.
      const mode = chatMode(view.controls);
      let warning = "";
      if (mode !== "agent") {
        try {
          await changeMode(harnessClient, replacement.id, mode);
        } catch {
          warning =
            "Model switched. Check the chat mode before sending. The prior mode could not be restored.";
        }
      }
      if (!mounted.current || active.current !== current) return false;
      attach(replacement);
      if (warning && mounted.current) setError(warning);
      return true;
    } catch (problem) {
      if (mounted.current) setError(message(problem));
      return false;
    } finally {
      operation.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  return {
    changes,
    worktrees,
    budget: session ? budget : undefined,
    saveBudget,
    isolated: !!session && session.cwd !== cwd,
    newWorktree: () => choose(undefined, backend, undefined, true),
    newChat: (parallel: boolean, target = backend) =>
      choose(undefined, target, undefined, project && parallel ? "automatic" : false),
    project,
    view,
    session,
    backends,
    startupIssue,
    cwd: owner === project ? cwd : "",
    backend,
    setBackend,
    async refreshBackends() {
      try {
        setBackends(await harnessClient.listBackends());
      } catch (problem) {
        setError(message(problem));
      }
    },
    phase,
    error,
    historyError: (message: string) => setError(message),
    clearError: () => setError(""),
    busy,
    switchingChat,
    sending,
    stopping,
    pendingDelivery: owner === project ? pendingDelivery : null,
    adoptDraft: !!session && initialDraft?.id === session.id && initialDraft.source,
    confirmedDraft: owner === project ? confirmedDraft : null,
    dismissDelivery: () => {
      if (canRetryDelivery(outbound.current) && !submitRequest.current)
        delivery(null);
    },
    retryDelivery: () =>
      outbound.current?.text
        ? send(outbound.current.text, outbound.current.draft)
        : Promise.resolve(false),
    answering,
    compacting,
    sessionNotice,
    compact,
    setCompactionPolicy,
    connect: () => connect(true),
    // Closing settings can follow a successful session creation in the same tick.
    refresh: () => { if (!active.current || session) void connect(false); },
    choose,
    fork: (anchor?: string) => choose(undefined, session?.backendId, { anchor }),
    send,
    stop,
    answer,
    switchModel,
    setChatMode,
  };
}
export type AgentConversation = ReturnType<typeof useAgentConversation>;
