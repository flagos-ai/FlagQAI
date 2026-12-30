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

## Local recovery

The development launcher checks an explicit Web port even in `--check` mode.
It announces the URL only after the Web child confirms its PID and bound port.
After a crash it retries on the same origin after 1, 2 and 4 seconds. A failed
initial bind stops startup. A minute of stable operation restores the retry
budget. Recovery never resends a prompt.

Each Agent session retains at most 2,000 SSE frames and 4 MiB of encoded replay
data. Larger frames still stream live. A client with over 8 MiB queued is
disconnected on the next publication. Reconnection includes a fresh snapshot
when supported and outstanding requests. Durable history lives in the Harness.

Closing a browser window leaves the independently launched local service running.
Reopen the same origin in the same browser profile to recover local drafts and
reattach to the conversation. Stopping the launcher stops its owned processes.
No OS tray, login item or native window manager is installed.

The native service can release an idle session after 15 minutes without a
stream. In-flight requests, running turns, queued work, pending decisions and
active subagents prevent release. Reopening the conversation uses its durable
identity. The composer stores unsent text and attachments together in browser
local storage under the project and conversation identity. Starting another
chat leaves the original draft in place.

Project text documents checkpoint pending edits every 200 ms during continuous
typing. The editor flushes drafts and cursor positions on hide, freeze and
page exit. A failed backup can trigger a browser leave warning. Abrupt process
loss can still lose edits after the last successful checkpoint. Draft recovery
does not overwrite the project file.

On a browser resume, a cached-page restore or a foreground clock gap of at
least 30 seconds, the Agent replaces its stream reader using the last event ID.
The existing session owns the turn. No new message or cancellation is issued.
The Web client waits for a session view before marking the stream connected.
If the HTTP handshake stalls or only heartbeats arrive for 12 seconds, the
client retries with the last event ID. A completed task snapshot can settle a
missing turn-end event only for the matching project, conversation and message.
To exercise repeated connections with a local simulated backend, run from
`apps/cli`:

```sh
FLAGQAI_SOAK_CYCLES=250 node --expose-gc --test --test-name-pattern=soak scripts/message-delivery.test.mjs
```

Each cycle checks 5,000 events over five connections, closes one session and
checks listener disposal. Memory samples cover the SDK and server in one process.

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

Project-bound Agent turns require a successful checkpoint before dispatch.
A failed capture keeps the prompt available for retry. The scan covers Python,
OpenQASM and supported editor text formats independently of explorer paging.
It skips hidden and ignored paths, links and unsupported formats. Scan limits
are 32,768 entries, 16,384 files and 48 MiB. A successful scan does not
guarantee undo for every edit. Review supports up to 128 changed files and
32 KiB per file. Use version control for other files and larger changes.

When the active Python or OpenQASM project file changes during a turn, the
editor can preview successive disk versions against the same synchronized
buffer. This preview does not identify the writer. It leaves a focused editor
or dirty buffer alone. Block decisions use the final checkpoint after the
turn ends. Affected text document drafts also block review writes. Edits made
during a review write retain their previous base and expose conflicting disk
content separately.

The latest pending file checkpoint is eligible for recovery only when the
project, session and finished message match. Recovery captures a diff against
the current disk state and cannot distinguish unrelated edits made meanwhile.
It never reapplies edits.

When a Python editor run cannot use a complete project snapshot, the local
service checks the entry revision and follows static imports and literal
`open("file.qasm")` paths. It never executes the source to discover inputs.
The resulting bundle must fit 64 files and 512 KiB, with 32 KiB per source.
Explicit `__import__` and `import_module` calls require a complete snapshot.
Runtime-computed paths may be missing from the worker.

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
A fork never submits a message or replays a tool call. Forking from a message
copies an unsent follow-up into the new draft. Attachments stay with the parent.

Keep local slash commands in [agent-commands.ts](../../apps/web/src/state/agent-commands.ts).
Do not send them as prompts. For new actions, check native capabilities, pending
decisions, delivery state and project ownership. Exercise both rejection and
recovery with the [protocol fixture](../../apps/web/scripts/agent-protocol-fixture.mjs).

### Background conversations and projects

New chat and history can leave a running conversation or pending decision in
the background. A message with unresolved delivery still blocks switching.
The browser stores project-scoped conversation references and short titles
in local storage. On restart, missing bindings can be recovered only after
checking the workspace and native catalog for the same directory, backend
and conversation ID. Recovery does not resend messages, grant permissions
or restart an exited process. Activity checks in the current project run in batches of three,
without opening another event stream. The task popover links to the original
conversation. Reopening verifies the native identity before attaching.
Finished turns can settle a matching file checkpoint while detached.

When another chat in the same project is running or waiting for input,
**New chat** and `/new` automatically request a separate Git worktree.
The same rule applies when starting a new chat from provider settings.
Automatic isolation requires a local repository root with a `.git`
directory and a commit. Folders without a `.git` entry continue to share
the main workspace. A failed checkout stops creation of the new chat.
When a Web chat would begin an edit in the same main directory as another
pending chat, the composer retains the draft and offers **Cancel** or
**Send anyway**. Confirmation is scoped to the message and pending writers.
Independent worktrees do not require this confirmation. Merging into the main
directory and undoing a merge must wait for pending main-directory turns.
For isolation even when no other chat is running, choose
**Conversation options → New chat in Git worktree**.
The checkout starts at detached HEAD, excluding uncommitted project changes.
The server creates it under `.git/flagqai-worktrees/<uuid>`, records its
project, starting commit, device and inode, and binds it to one backend and
durable session ID. Reopening checks the directory identity. The main editor
bridge stays disconnected for that chat. The project admits up to eight
pending edit sessions. A ninth cannot evict another session's checkpoint.
A retry with the same message ID reuses its original preimage.

Changes identifies each isolated turn by checkout and starting commit.
Checkpoints measure changes within the checkout under the limits above.
They cannot distinguish processes writing there. Git worktrees share OS
permissions and provide no security sandbox.

Review hunks in **Changes**. Unrejected hunks are included by default.
**Merge into project** compares the turn's starting file, the selected
version and the current project file. Independent edits can be combined.
For overlapping edits, choose **Keep local file** or **Use selected file**
for the entire file. A stale preview requires another comparison.
**Undo merge** uses the actual pre-merge project files and checks for later
edits. These operations leave the project index unchanged. FlagQAI does
not commit or remove the checkout on merge.

Select an inactive conversation in History and choose **Archive** to remove
it from background tracking. **Archived** supports search, group filters,
unarchiving and direct resume. Archive marks are local to this browser
profile and origin. Archiving keeps the native record. For automatically
allocated worktrees, archive also attempts to release the clean checkout
unless a message receipt is outstanding. Unverified or modified checkouts
stay on disk. Manually created worktrees require explicit release.

For a retained worktree, **Release worktree** requires confirmation.
The service checks the catalog and checkout identity and refuses pending
reviews, changed HEAD, staged edits, hidden index entries, untracked and
ignored files. A manual release may also remove unstaged tracked copies
that match both the fully merged review and the current main file byte for
byte. Check the listed paths and confirm removal separately. Subsequent
edits invalidate confirmation. Automatic release never removes these copies.
An idle binding is closed after preflight. The service parks duplicate files
in a private directory until Git accepts a non-forced removal. If interrupted,
inspect the recovery directory reported by the service. A Git ref
retains the starting commit. Reopening restores that exact commit at the
registered path and refuses a replacement directory.

Each completed chat checkpoint checks the syntax of changed Python sources
without executing them. The current main chat offers **Fix & test** for a
syntax failure. It prepares a project task for review without starting a model
request. In **Project task**, choose zero to three automatic repairs after the
first proposal. The limit survives interruption and bounds model retries.
Isolated checks run only when selected on a supported local runner. Failed
checks leave disk files unchanged. Partial selections are checked again before
saving. Stop remains available during status refresh and selection checks.

The task popover places conversations awaiting input first. Selecting a
request returns to its original conversation for a decision. The popover
loads the latest retained checkpoint per listed chat in project batches of
up to 32. Only status, file paths and checkout identifiers are needed for
review. Pending checkpoints omit the diff until capture finishes. A completed
isolated chat with changes remains listed until archived or reopened. Older turns remain accessible through Changes.

In **Conversation options → Chat mode**, choose **Plan** before asking for a
plan. **Edit plan** prepares the assistant's proposal in the Agent composer.
If the proposal exceeds the composer limit, enter amendments to the plan in
the transcript. Review the draft and send explicitly to authorize execution.

While DSH is working, type a plain instruction and select **Add instructions**
to steer the live turn at its next step boundary. The original checkpoint
remains the owner of the edits. **Pause task** interrupts the current turn.
After native confirmation, use **Continue task** or **Resume with instructions**
and review the new draft before sending. This starts another turn and cannot
suspend an external process or undo its effects.

In **Changes**, select an earlier turn and choose **Roll back to before this
turn…**. Review the paths and deletions before confirming. The range covers
retained file checkpoints from that turn through the latest turn of the
same chat. It leaves the conversation and external actions intact. Pending
snapshots, changed files and isolated worktrees block range restore. Resolve
affected editor drafts first. **Restore turn** still targets one turn.

Open **Resume Agent session → Tasks** or use `/resume` and choose **Tasks**.
Search across locally associated projects by project name or path, session
title or ID, backend, turn number, tool or check name. Archived and trashed
chats are excluded. Expand a turn for tool and approval events, retained
checks and file paths from its matching checkpoint. The paths-only request
does not fetch diff contents. A parent turn can finish with failed checks.
Continue opens the owning chat and preserves any existing draft. Fork uses
the native message anchor when supported. Neither action submits a message.

Task center shows the same team results in the foreground and across
projects. Background results require a checkpoint matching the native
message ID. The browser keeps a team flag with the last-known status so
an idle team can be found after a restart. A finished parent can still have
failed or blocked workers. Selecting **Retry task** opens the owning chat
and prepares a draft only when the turn and plan revision still match and
the composer is empty. Send explicitly to retry the worker. Completed
workers retain their original reports and checks. Newly unblocked dependent
tasks can then run.

**Checks** counts command invocations, not individual test cases. It covers
simple pytest, unittest, npm, pnpm, Node, Cargo and Go test commands, plus
managed Python preflights. A preflight and its subsequent wait result count
once by run ID. Exit codes come from structured results or the final DSH
Bash status line. Missing evidence stays unconfirmed. Compound commands and
ordinary prose do not establish success. The latest ten checks are listed
per turn or worker. Costs and file reviews remain scoped to their original
turn, including when a retry reuses a prior worker's report.

When the current project has online chats in different checkouts, the task
indicator reports shared files. Open task progress to see relative paths and
chat identities. Changes marks affected files and links to the first shared
file when reviewing another one. A shared path is advisory. The revision and
three-way checks at merge time still decide whether a conflict exists.

The service compares live changes and retained unreviewed turns across
distinct checkout directories. It cannot distinguish writes within a shared
directory. The same path in a different project is unrelated. While a
checkpoint is pending, a visible window checks about every three seconds.
The live scan compares file metadata with the starting checkpoint and hashes
potentially changed files. Completed reviews use saved path lists. No file
contents are sent by this check. It uses the checkpoint file limits above,
up to 64 participating chats and 128 reported paths. A failed or truncated
check is marked incomplete. Older pending snapshots without an index also
report incomplete until the turn finishes.

Switching projects detaches the foreground stream without cancelling the
native turn. The project menu and task popover reuse the saved conversation
for each registered local project. A read-only activity request returns
session identity, current task, active checklist and actionable children.
The browser checks the project association and limits polling to three
requests at a time per group. Hidden windows pause refresh unless notifications
are enabled. No background stream or
copy of the conversation is kept.

A background stop includes the observed turn number. The server rejects
a stale stop. Child actions use their existing run IDs. Continue task opens
the original project and prepares a draft only for the same interrupted
turn when the composer is empty. Sending remains explicit.

The editable continuation draft lists the interrupted turn's recorded
checklist and pending review paths matched by user sequence and message
ID respectively. It omits tool payloads and does not replay approvals.
Each group is bounded to six entries and 650 characters. Unavailable
evidence is omitted. The draft asks the Agent to verify results and check
uncertain external actions before proceeding.

The draft retains its native turn identity across reloads and edits until
cleared or sent. Before submission the client checks the current native
activity, conversation identity, outcome and outstanding decisions. A stale
draft stays editable. This check is advisory across concurrent clients and
does not reserve the turn. Continuing sends a new message in the original
chat. It cannot restart a process at its instruction pointer or guarantee
exactly-once external effects.

On loss of a previously observed binding, recovery checks the workspace,
backend and durable session ID. A competing window's binding can be reused
only after its identity is verified. Recovery never resubmits messages.

### Usage, compaction and system notifications

Conversation options keep the context occupancy sample separate from cumulative
usage. Remaining capacity is clamped to zero and uses the same source as the
ring. Input, output and cache reads and writes describe billed usage. They do
not partition the live context. A token reduction is shown only for a confirmed
replacement with both before and after counts. The shared projector admits each model call once. The workbench retains
the latest 12 metered turns and 10 closed compactions, with no prompts or
summary bodies in the metrics. Native phase and character counts show progress
without predicting how long a summary will be. A closed bracket alone does
not prove that the context changed.

A backend session cost takes precedence. A turn cost can be derived from
successive comparable cumulative reports. Otherwise only recognized official
DeepSeek routes use the CLI's built-in estimate at each request's rate window.
Unpriced usage makes the affected estimate unavailable. Counts cover usage
reported to the parent session and may omit independently billed child work.

Open **Task center** from the checklist in the Agent header, the footer
indicator or `/tasks`. The header badge counts running conversations once
each, excluding those waiting for input. It expands
inside the pane. It shows the latest turn in the current chat, background
project sessions and parked chats in registered local projects. Requests for
input come first. Switching projects restores the destination before selecting
a parked chat. Stop checks the local session binding and expected turn.
Continue prepares an editable draft without submitting or replacing a draft.
Only the latest chat parked after completion is retained per project alongside
tasks parked while active or interrupted. Older chats remain in native history.

In a local project with DSH in Agent mode and experiments off, send
`/team Implement a solver and check it against the test cases`. The parent
model plans 2–8 assignments for the turn-scoped `workbench_team` tool.
Native spawn support is required. The tool validates the whole dependency
graph before dispatch, admits up to two workers at a time and passes bounded
reports to dependents. A failed activation or missing explicit success marker
blocks descendants. Worker self-reports are not independent verification.
Stop cancels active workers. No automatic retry or restart is attempted.

At a Git checkout root with a commit, each assignment starts in a detached
worktree with the current tracked and non-ignored project files, including
uncommitted changes. Private Git indexes and temporary object storage keep
the user's staging area intact. Successful worker patches are applied in
sequence to the selected checkout for turn review. File-level overlaps stop
delivery. A failed worker keeps its checkout for inspection, including any
partial edits. Assign disjoint files to concurrent writers. A worktree does
not sandbox a worker or isolate network and external side effects. Folders
without a local `.git` entry run one worker at a time in place. Their failed
edits can remain in the project. Review changes before retrying.

The latest plan, dependency edges, attempt identities and results are recorded
under `$DSH_HOME/flagqai-teams` (default `~/.dsh/flagqai-teams`) by native
parent session. Only the latest plan per session is resumable. Reopen its
chat and expand a task in Task center. Retry task prepares a draft. Sending
it rechecks the plan revision, selected root, prerequisites and Git tree.
An interrupted worker has an uncertain outcome. Inspect its files and
external jobs before choosing to rerun it. Completed assignments are reused,
and newly unblocked dependents run after their prerequisites succeed. A
changed Git tree invalidates retry. Inspect the changes and start a new plan.
Individual worker transcripts remain in the native catalog.

For scripted browser acceptance run
`FQ_TEST_TEAM=1 npm run test:e2e -- agent-team.spec.mjs`.

A cold start shows saved **Last known** rows before the first activity
requests finish. Each conversation refreshes and backs off independently.
Project and parked-chat polling each allow three concurrent requests.
Losing or regaining connectivity refreshes the foreground event stream from its last
event ID and schedules fresh background checks without replaying commands.
The browser saves only the latest turn number, start time, outcome and
running, waiting and team flags alongside the existing chat references. These
indicators cannot authorize a stop, continuation or approval. Background
recovery verifies the project, working directory, backend and native session
before rebinding. It never submits messages. A local service restart can
recover through polling even without a browser network change. The native
transcript provides the checklist once the connection is verified.

Expand a task's changed files and select a path to review the saved turn.
The project, native conversation, message and path identify the diff. Opening
a file leaves disk contents untouched. For the latest completed local turn,
**Restore turn…** under the file list opens the existing review confirmation.
Unsaved buffers block restoration and changed disk revisions require review.
Transient transport failures during capture retry only the idempotent
finish operation, with a latest-message check. Accept, reject or undo individual
block decisions before applying them. This browser keeps the selected file
index and pending block decisions for up to 20 turns per project. A digest
of the worktree origin, ordered paths, before/after text and block ranges
guards against replaying decisions on a different diff. The draft stores
no file contents. A successful apply, restore or undo clears the draft.
The Files count covers distinct paths awaiting review in the current chat
and project task. In the editor review, F7 and Shift+F7 cycle through
blocks across files. All files stages a decision for the entire turn.
Undo bulk decision restores the previous selection until the next edit
or the review closes. Applying decisions covers the whole turn and keeps
undecided blocks. Worktree edits use the existing merge and
conflict checks.

Monaco shows synchronized Agent writes against the first clean version of
the active file. Live marks are previews. After the turn, Accept records
one block and Reject restores that block on disk immediately. The service
checks the file revision, original diff and review version before updating
the checkpoint. The last decision closes the turn automatically. Ctrl+Z
or Cmd+Z reverses the latest inline decision in the active editor while
the buffer is clean. Manual edits use Monaco's own undo. File deletion,
dirty buffers and conflicts go through full review. F7 and Shift+F7 move
within the active file. Local typing
keeps marks on the unchanged prefix and suffix only. For large patches the
editor limits controls to the first 100 blocks and previews at most four
removed rows per block. Use the full review for complete text, worktrees
or conflicts.

Expand a task's usage line to compare the turn with the session total. The activity endpoint
returns only the matching turn's usage and cumulative session usage. Missing
turn charges remain unavailable even when a session total exists. Estimated
amounts carry the ≈ prefix. Elapsed wall time includes waits and uses native
start and end timestamps. An interrupted turn without an end time stops
showing elapsed time. Conversation options also show recorded durations for
metered turns when the matching timestamps are available.

**Project budget** in Task center covers Web Agent messages submitted with
a project identity, including its Git worktrees. Scratch, standalone tools
and earlier turns are outside this ledger. The local workspace service
stores counters by checkout, backend, native session and client message ID.
It stores no prompt or approval body. Totals include all recorded turns.
Expand the project to inspect the latest 30 sessions and up to 40 recent
turns per session. Parallel durations add up. Currencies remain separate.

At 80% the UI warns. At 100% the service rejects new turns and requests
an interrupt for each verified live turn. It samples activity about once
per second while running, even with the browser closed. This is a soft
limit. Missing or delayed reports, service downtime and unconfirmed stops
can leave totals incomplete or allow overshoot. Raising or removing a
limit retains past usage.

On startup, locally owned task checkpoints can rebuild a missing background
chat index, including isolated worktrees. A cached waiting state cannot
authorize an action. Approval controls require a matching live request.
Recovery never submits a message or accepts a request on the user's behalf.

**Turn budget** in Conversation options stores optional token, cost and
elapsed-time limits for subsequent turns in this chat and browser profile.
Clear all fields to disable monitoring. A retry keeps its original limits.
Each explicit continuation starts a new turn with the saved limits. Task
center shows consumption and remaining allowance for each configured limit.
Dashed tracks indicate missing or incompatible data. Estimates carry the ≈
prefix. Percentages may exceed 100%.

The server starts a monotonic timer when the submitted message matches a
native turn. Time includes silent tools and waits for permission, even after
switching chats. At 80% of any limit the workbench warns. At 100% the server
requests one interrupt if the same turn is still active. Monitoring lasts
for the server binding. A stop can be delayed or unconfirmed.

Live token totals include settled calls from observed direct children,
attributed to the turn that started each child. Child usage does not increase
the parent's context size. Task center can show worker usage, elapsed time
and delivered files. The local server atomically replaces a single record
beside the session delivery receipts. It stores the latest monitored turn's
limits, elapsed time, confirmed budget stop and direct child counters.
On restart, only an idle session with a matching native outcome, message,
turn and start time can restore these statistics. A lost process can leave
the last sample incomplete. Recovery never restarts an execution timer or
sends an interrupt based on saved counters.
Only matching USD or CNY turn charges or labelled estimates count. Late or
missing samples and separately billed work may exceed the limit.

After an interruption, review the checkpoint, adjust limits if needed and
send the prepared continuation. For a resumable team, `/team resume` retries
interrupted and pending work against the saved revision. Completed tasks
remain complete. Explicit failures use `/team retry <id>`. Isolated Git
workers may run two at a time when multiple CPUs are available and the
one-minute load is below 1.25 times the available CPU count. Otherwise new
work runs serially. A load increase does not cancel running workers.

Background notifications require explicit opt-in and browser permission.
While the workbench is open, offscreen task transitions can notify for
completion, failure or a pending decision. Notification text omits workspace
paths, prompts and results. Hidden windows refresh background projects only
when notifications are enabled. Browser and OS throttling can delay delivery.
