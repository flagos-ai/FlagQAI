# Optional quantum workspace Web client

Product decision: on 2026-10-29 the repository owner explicitly requested the quantum
workspace Web client in flagos-ai/FlagQAI. It is an optional source application, outside
the CLI release artifact. The native CLI remains supported. DeepSeek Harness continues
to own Agent execution, sessions, tools, permissions and durable session persistence.

This feature uses React components and a client-only reducer for editor, panel and circuit
selection state. It does not install another Agent loop or session database. Agent access
uses packages/sdk and the existing /v1 local-service protocol. Compute is an independent,
optional local development adapter; no QPU/GPU access or model request is enabled implicitly.

## Provenance

The user-commissioned local quantum workbench source was reviewed at local Git revision
06fc6d02489506d42a01fc52b062c0849a021da6 plus its 2026-10-29 working-tree snapshot.
The source snapshot inventory is recorded separately. Original UI/domain/backend code is
first-party task output, not copied implementation from a third-party quantum platform.
Official FlagQuantum vector branding was supplied/approved by the owner for this UI.
No portrait, animation, proprietary runtime, vendor website code or font is imported.

Reused: pure circuit layout, bounded OpenQASM diagnostics, deterministic examples, fixed
CPU adapter and vector assets. Reimplemented: React views, reducer, HTTP and Harness view
adapters. Rejected: legacy global render wrappers and a second Agent/session runtime.

## Interfaces

- Source entry: apps/web/src/main.tsx; build assets remain in apps/web/dist (ignored).
- Client state: apps/web/src/state; exact source snapshots drive program execution.
- Quantum data: versioned request/compiled-program/job contract, separate from Agent events.
- Agent: packages/sdk; server-owned session.view frames remain authoritative.
- Local computation: packages/quantum-workspace/local; fixed SSH driver, loopback only.
- Persistence: existing browser keys and optional existing SQLite path remain readable.

No credentials, local databases, generated bundles or provider identities are committed.
Migration does not run a paid model call, publish a package or deploy the application.

Product acceptance: see [WEB_PRODUCT_ACCEPTANCE.md](WEB_PRODUCT_ACCEPTANCE.md) for
required user journeys, automated evidence and remaining product-readiness gates.

## Agent capability coverage

This inventory compares the Web workbench with the in-tree native adapter and
[SDK](../../packages/sdk/index.d.ts). It does not certify parity with any
separately distributed desktop client. The [workspace proxy](../../packages/quantum-workspace/local/workspace_server/http.py)
checks the origin and session working directory before forwarding session actions.

| Capability | Workbench entry | Boundary or remaining work |
| --- | --- | --- |
| Execution and cancellation | Send and Stop | Harness owns the loop. Check uncertain delivery before retrying. |
| New and existing conversations | `/new`, `/resume`, history | Resume uses the original backend and project association. |
| Branching | `/fork` on capable sessions | Use the fork icon on a question to include history through that question. The history tree groups visible children by recorded parent, backend and workspace. Orphans remain accessible. |
| Tool calls and reasoning | Expand activity in a turn | Only projected events are visible. |
| Task list and child agents | Active task counter, `/tasks`, completed turn history | Counts completed checklist items. Child history depends on backend support. Direct child runs support scoped interruption and explicit retry when available. |
| Context and compaction | Context meter, `/context` or `/compact` | Commands open options. Compaction requires a separate action. |
| Models and providers | `/model`, `/provider` | Model availability and reasoning controls depend on the backend. |
| Access and planning | Conversation options, decision and plan controls | The backend enforces supported modes and approvals. |
| Project edits | Changes and editor review | Checkpoints can be unavailable. A fork does not restore project files. |
| Quantum tools | Workbench runs and evidence | Tool availability depends on the configured runtime. |
| MCP and Skills | `/mcp` and `/skills` on capable sessions | Filter registered names, add or remove session skills and block or re-enable individual MCP tool and skill calls. |
| Persistent installation and plugins | [Native configuration](../../apps/cli/guide/flagqai-guide/configuration.en.md) | The workbench does not install or launch arbitrary MCP servers. Inventory responses exclude credentials, launch commands, skill bodies and configuration. |

The task panel uses the native direct-child roster. Controls are bound to the
observed run ID. Stop requests interruption of that child only. Retry queues
a continuation in a failed or cancelled continuable child, preserving its
context. Acknowledgement does not mean execution has finished. One-shot
children and refusals cannot be retried here.

On reconnect, the latest 16 direct children can recover the last closed turn
from their own bounded native transcript tails. Historical results never grant
live controls. An unclosed turn stays unknown unless the live registry confirms
execution. Recovery never submits input or starts a child.

The native tool guard reserves workspace paths for the lifetime of an observed
child run. A sibling cannot use edit, write or the string replacement editor
to change that path until the owner ends. Reservations cover up to 100 distinct
paths per run. Diff receipts still flag overlapping writes (20 paths shown).
This is a session-local guard. Shell commands, external processes, filesystem
aliases and other sessions can bypass it.

Turn review compares all affected sources before writing. Later changes open
a comparison in the same editor. Disjoint line edits require explicit merge
confirmation and a fresh revision check across every file. Overlapping changes
block the batch. Undo review brings back the Agent changes across files and
reopens block selection. Restore turn instead targets the pre-turn sources.

Closing the Agent pane does not cancel a native turn. The existing rail button
shows native checklist counts, active tools on hover, outstanding decisions and
unread completion while the pane is hidden. Project switches detach the stream.
Returning or reloading binds the saved conversation without resubmitting input.
The latest user turn travels with the projection snapshot even after event
buffer rollover. On replay an idle backend with an unfinished user turn means
interruption. Continue task prepares an editable follow-up for explicit sending.
It cannot restore an exited process or guarantee exactly-once external effects.

Message receipt checks survive loss of tab storage using the opaque client
message ID keyed by native conversation. A fresh window can check delivery
without copying the original payload into persistent storage. Only a tab with
the original payload can explicitly retry after confirmed absence or refusal.
The latest pending file checkpoint is eligible for recovery only when the
project, session and finished message match. Recovery captures a diff against
the current disk state and cannot distinguish unrelated edits made meanwhile.
It never reapplies edits.

For a submitted OpenQASM circuit the workbench remembers only the original
client, native session and action IDs in project-scoped local storage. The
bridge reserves a job ID before dispatch and reconciles it on startup. Lost
receipts and transient outages trigger read-only checks against the action
journal and job store. Reopening the window can display results without
starting a new simulation or model turn. A local worker lost during execution
is marked failed. A timed-out model turn requires explicit continuation.

The DSH adapter saves added skills (including plain-text instructions), disabled
names and connection preference in private JSON files under the CLI runtime's
session-inventory directory. Keys include the working directory and native
session ID. Forks start independently. Do not include secrets in instructions.

The MCP panel manages only the pinned FlagQuantum server. Installation requires
an explicit action. Reopening a connected session can start an already installed
server after guards are restored. Closing the session stops its child process.
Retrying a failed connection never replays tool calls.
Preset-owned servers remain under preset control.

Disabling adds a scoped execution guard. Names may remain visible in discovery. Enabling removes only
that guard, preserving independent policy decisions. Only a skill added from
this session can be removed here. Mutations require an idle session with no
pending decisions.

The native projector omits a redundant message anchor when it equals the
sequence number. Use the explicit anchor when present and the sequence number
otherwise. The service validates the anchor against user events before forking.
A fork never submits a message or replays a tool call.

Keep local slash commands in [agent-commands.ts](../../apps/web/src/state/agent-commands.ts).
Do not send them as prompts. For new actions, check native capabilities, pending
decisions, delivery state and project ownership. Exercise both rejection and
recovery with the [protocol fixture](../../apps/web/scripts/agent-protocol-fixture.mjs).

### Background project tasks

Switching projects detaches the foreground stream without cancelling the
native turn. The project menu and task popover reuse the saved conversation
for each registered local project. A read-only activity request returns
session identity, current task, active checklist and actionable children.
The browser checks the project association and limits polling to three
requests at a time. Hidden windows pause refresh. No background stream or
copy of the conversation is kept.

A background stop includes the observed turn number. The server rejects
a stale stop. Child actions use their existing run IDs. Continue task opens
the original project and prepares a draft only for the same interrupted
turn when the composer is empty. Sending remains explicit.

On loss of a previously observed binding, recovery checks the workspace,
backend and durable session ID. A competing window's binding can be reused
only after its identity is verified. Recovery never resubmits messages.
