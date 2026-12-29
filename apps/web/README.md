# Optional React quantum workspace

This source application is enabled by the owner's explicit 2026-10-29 product decision.
The Web workspace and optional Agent sidecars are separate from the native CLI
release artifact. DeepSeek Harness remains the default backend.

## Synthesis Studio

Open Synthesis → Programs and choose Fourier transform, Polynomial or GHZ.
Review the full generated script before running it on the selected compute node.
The Source, Circuit and Concept views share the current program. Optimize offers
plan comparison and Agent-assisted edits. Agent requests may consume provider
credits. Optimization history is stored in the current browser origin.

Gate highlighting requires a compiler that writes `flagquantum.synthesis-source.v1`
and per-gate origins to the saved archive. The stock SDK at `0c88d5af` displays
circuits without links and accepts only logical or line topology. For source
links, rings, grids and custom chip edges, follow the
[Studio SDK setup](../../packages/quantum-workspace/studio-sdk/README.md).
CI checks the stock SDK first and uses the extension only on its Studio host.
Logical gates, hardware layouts and calibration also depend on the selected
SDK and the evidence present in each archive. A successful check of sampled
inputs does not prove general unitary equivalence.

## Build and run locally

Requires Node.js 24+, pnpm and Python 3.9+. No model call is needed to build or test.

```sh
pnpm cli:install
pnpm cli:build
# If the native Harness is not already set up (explicit dependency installation):
node apps/cli/bin/flagqai.js setup
pnpm web:install
pnpm web:check
pnpm web:build
pnpm web:doctor
pnpm web
```

Open http://127.0.0.1:4187. `FQ_PORT=4188 pnpm web` selects another loopback port.
`pnpm web` checks prerequisites, reuses a healthy native Agent service on 4096 or
starts `flagqai serve` alongside the workspace host. A built source CLI takes
priority. If it is missing, the launcher checks an installed npm-linked
`@flagqai/cli` on the absolute PATH for the expected entry point, compiled
files and matching SDK protocol. This checks transport compatibility only.
A busy default port falls back to a free loopback port. Explicit `FQ_PORT`
and `FQ_HARNESS_PORT` selections remain strict. Use the printed Web URL. Ctrl-C
stops only processes started by this launcher. Existing services are never killed
or replaced. This entry sends no model prompt and installs no dependency.
If Codex or Claude Code is installed, the launcher starts the external Agent
service on an OS-assigned loopback port. DSH remains the default.
Use `pnpm web --no-external-agent` for DSH only or `pnpm web --no-agent`
to skip starting all Agent services.

`pnpm web:doctor` checks assets, Node/Python, Agent readiness and the local `.fqx`
reader without starting services. `pnpm web:doctor --probe` additionally checks
configured SSH access and imports FlagQuantum/PyTorch remotely; it runs no circuit,
does not modify SSH trust and installs no package. Doctor exits nonzero on errors. In normal mode missing Node or CLI dependencies
allow editing with a warning. Missing Web assets and conflicting explicit
ports block startup. Provider readiness
is still checked by the native Harness when connecting or sending a task.

### Runtime diagnostics and recovery

The Agent panel checks the local workspace, service protocol, installed
backends and model setup before starting a chat. The check has an eight-second
budget. **Set up model** opens provider settings. **Retry** checks an unavailable
backend again or retries the failed chat. If the available backend has changed,
review the new selection and press **Start chat**. These actions keep the
composer draft and never send it. History loads separately when opened.

Open **Workspace settings → Runtime diagnostics**, **Quick start → Check
your setup**, or **Check setup** in a disconnected Agent panel. The report
shows current native service health, selected backend and model readiness, startup
SDK detection and free disk space. Checking does not call a model, submit
a circuit or verify credentials. Use **Compute environment** for a live
interpreter check. A low-space warning appears below 1 GiB.

The launcher retries an exited native child up to three times after 1, 2
and 4 seconds. It leaves an existing service alone, stops retrying if the
port is occupied and keeps editing available after retry exhaustion.
The Agent panel retries discovery before the first chat and reattaches a
saved session when possible. Connecting never resends a prompt.
External services are optional and are not automatically restarted.

For an opt-in **Install local environment** action, install `uv` and set
`FQ_COMPUTE_SDK_ROOT` on the host to a trusted checkout containing
`flagquantum/__init__.py`. Allow at least 3 GiB of free space and more
for downloads and caches. After confirmation, the host uses Python 3.12,
the CPU PyTorch 2.13.0 package index and the same SDK bundle as SSH setup.
It creates a separate environment beside the workspace database. An
eight-shot circuit and archive round trip must pass before switching
future runs to local compute. A changed environment revision prevents
activation. Previous environments stay on disk. To upgrade, supply an
updated trusted SDK checkout and repeat setup. There is no automatic
download of SDK source or unattended upgrade of the CLI.

Computation requires either existing SSH access to a FlagQuantum environment or an
explicit local runtime:

- SSH: `FQ_SSH_TARGET`, optional `FQ_SSH_PORT` (2222), and optional
  `FQ_REMOTE_PYTHON`. These may also come from ignored local settings.
- Local: `FQ_COMPUTE_TRANSPORT=local` and `FQ_LOCAL_PYTHON=/path/to/python` with
  FlagQuantum and PyTorch installed. There is no automatic SSH fallback.
- `.fqx` reading: `FQ_EXPERIMENT_PYTHON=/path/to/python` with official SDK
  `fq.save`/`fq.load` support. The Web host itself requires only Python's stdlib.

### Switch local projects

Use **Project → Open project** to browse one folder at a time within the
configured local workspace. Click to select a folder, double-click to enter
it, or paste a path. **Browse…** opens the macOS folder chooser when available
and otherwise uses the built-in browser. Use ↑/↓ to select, → to browse,
Alt+↑ for the parent, Enter to open and Esc to cancel. Relative paths start
at the displayed folder. Hover over **Open folder** to see the destination. **Create new** refuses existing names. Hidden folders, dependency
trees and linked directories are excluded. Large listings show up to 256 folders
from the first 4,096 entries and still accept direct paths.

Use **⌘P / Ctrl+P** for recent files or type part of a path, including
nonconsecutive letters. In a project file, click a folder in the status bar
to search within it or click a Python class or function to jump to its declaration.
Use **Ctrl+−** and **Ctrl+Shift+−** on macOS or **Alt+Left / Alt+Right**
elsewhere to move through visited files and definition jumps.

Drag a tab over the left or right half of the editor, or choose **Split right**
or **Split left** from its context menu. Each group has its own tabs. Drag a
tab across the divider to move it between groups. Closing other tabs affects
only that group. Click a pane or press **⌘/Ctrl+1** or **⌘/Ctrl+2** to focus
a group. Selection, scroll position and undo follow the file. The active
pane owns Save and Run. Drag the separator to resize, double-click to reset it,
or choose **Join editors** to return to a single pane. Each project remembers
the split, pins and recent paths. **Pin tab** protects files when closing other
tabs or tabs to the right. Use **Reopen closed tab** or **⌘/Ctrl+Shift+T**
where the browser passes the shortcut through.

When the initial manifest reaches its 1,024-entry or 128-file limit, the
explorer loads folders on expansion in batches of 100. Visible folders poll
for changes about once per second in the foreground. The server reuses
unchanged listings and source revisions. File filtering and Quick Open
search supported paths across collapsed folders. In large projects, semantic
indexing covers open drafts, and moving Python files skips import rewrites.
Copy, paste, rename and undo remain available. Execution still requires a
complete snapshot of up to 64 source files and 512 KiB.

**⌘/Ctrl+Shift+F** opens text search in the editor sidebar. Open drafts
take precedence over disk. Filter with comma-separated project-relative
globs such as `**/*.py, *.qasm` and exclude `**/tests/**`. Use JavaScript
regular expressions and capture substitutions (`$1`, `$<name>`, `$&`).
Cancel stops the search worker. Refresh to rescan collapsed folders after
external changes. Search stops at 20,000 matches or 16 million matched
source characters. Skipped files are counted separately.

Choose **Replace** to preview one hit, one file or the full result set.
Search includes supported text files and retained drafts. Replacements
respect the 32-tab limit for each editor and the byte limit for each
file (32 KiB for model sources, 2 MiB for text documents). **Undo replacement**
restores unchanged drafts together. Saving to disk remains explicit.

**Git** in the project header or **⌘/Ctrl+Shift+G** opens Source control
in the main work area. Use Changes to compare the index with disk and
Staged to compare HEAD with the index. Choose a file to view its diff.
Select individual red or green lines on a modified tracked file, then
stage or unstage the selection. Select both sides of a replacement to
move the full edit. Selecting files switches back to whole-file actions.
Refresh after external changes. Escape returns to the previous view.

Git review is local, including in large projects. It checks up to 256
changed paths (up to 2 MiB per UTF-8 file). Comparisons over 32 KiB load
on selection and show 500 rows per page. Line selections persist across
pages of the same comparison. Alongside Python and OpenQASM, the Git view
supports TypeScript, JavaScript, CSS, HTML, Markdown, Rust, Go, C and C++
sources as plain text. **Open in editor** opens the working file with syntax
highlighting, independently of the selected Git revision. Python and
OpenQASM files above 32 KiB open in the text editor up to 2 MiB.
New, deleted and Git-converted files use whole-file operations. Staging
does not save editor drafts, commit, push or rewrite working files.

**New folder** creates an empty directory on disk. Right-click a folder to
create a file or subfolder there. With the tree focused, use **⌘/Ctrl+C** and
**⌘/Ctrl+V** to copy Python or OpenQASM files within the project. Open files
use their drafts at copy time. Closed files must still match the copied
revision. Name collisions use `_copy`, then `_copy_2`, and so on.
**⌘/Ctrl+Z** in the tree, or **Undo last file operation** in the command
palette, reverses the last move, rename, deletion or paste in this session.
The editor keeps its own undo history. Folder creation is outside file undo.

Use the arrow keys to navigate the local project tree. Press F2 to rename a
source file in place, Enter to apply, or Escape to cancel. Drag a file onto a
folder or choose **Move…** from its context menu to review the destination
before applying. Keep the original extension. Delete or Command+Backspace
opens the trash confirmation.
Use Command/Ctrl-click to toggle source files, Shift-click for a range, or
Command/Ctrl+A to select visible sources. Escape clears the selection. The
context menu opens, moves or trashes the selection. Enter a folder relative to
the project root (or `.` for the root) when moving several files. A batch without import edits stops
at the first failed operation. Completed files remain marked in the dialog and
retrying skips them.

Save drafts and review pending edits first. Moves require hard links on the
same filesystem. For Python moves with recognized import changes, review the
paths and diffs in **Changes**. **Move and update imports** writes to disk.
If a move fails, the browser attempts to reverse confirmed operations using
their revisions. Keep the browser open until it finishes. **Undo move and
imports** reverses the last such move in the current session while the
project snapshot still matches.

In the Python editor, use **Shift+F12** on a module-level definition or a
resolved reference to list uses, including explicit aliases. **F2** previews
a project rename in **Changes**. Apply it to drafts, then save when ready.
Before saving, **Editor tools → Checkpoints → Restore drafts** restores the
group if all affected drafts are still open and unchanged. Analysis uses
project-relative module names and static imports. Check dynamic imports,
re-exports, custom search paths and string references manually.

Deletion retains a source copy
in a local SQLite database next to the job database. **Deleted files** restores
it to its original path without overwriting another file.

If another browser tab has saved different drafts, automatic workspace saves
pause. Download the current drafts before reloading. Backup import recovers
code drafts only (up to 1,024 distinct drafts and 16 MiB). A raw snapshot
may exceed import limits and require manual recovery.

The folder menu beside the
FlagQuantum logo switches between recent local projects. Each folder keeps
its open files, unsaved drafts, synthesis recipes, selected circuit and job,
shots, seed and job name in this browser. Press **⌘K** or **Ctrl+K** and
search for a recent project by name, or choose **Open project** to browse.
The editor restores selections and scroll offsets in both basic and Monaco
modes. Sidebar and bottom panel visibility, panel sizes, configuration and
Agent visibility follow the local project. Switching closes Run setup.
Save files explicitly to write drafts to disk.

The Project panel lists matching recent circuits and jobs. Circuits and Jobs
still provide workspace-wide history. Local ownership uses project metadata
and up to 100 recent Python run links and 100 simulator job links. Clearing
browser site data removes unsaved drafts, local associations and preferences.
SSH workspaces retain their own connection and switching controls.

The Agent panel remembers a separate native conversation reference, composer
draft, staged attachments and pending delivery for each local project. Switching
projects detaches the browser stream. It neither stops a running native task nor
changes the Agent service working directory. This is browser-local routing, not
filesystem isolation. Unassigned native history remains available for explicit
selection. The active object summary contains metadata only. Include code and
related files with the composer controls.

Use `@` to attach a supported text file, a folder or a selection from
the editor. Open drafts take precedence. Only selecting a folder loads
its remaining text documents for the attachment. Preview the snapshot
before sending. The composer caps ordinary snapshots at 16,000 characters
and marks partial folders.

In the Agent GitHub menu, select a temporary account or set a project default.
An explicit login such as `/pr @alice Fix layout` takes precedence. A request
such as `用工作账号提交 PR` requires a unique matching credential alias.
Review the resolved login, repository and branches in the PR card before
confirming. Routing does not switch the global gh account or Git author.

### Edit, compile and inspect

The main navigation has five destinations. **Editor** (`#model`) is for authoring,
**Synthesis** (`#synthesis`) for building and optimizing circuits, **Circuits**
(`#program`) for inspecting saved circuits, and **Jobs** (`#jobs`) for run history.
**Experiments** and **Changes** open in the main workspace. Select the active view again or press Esc to return.
The command palette also recognizes the earlier Model and Quantum names.

Opening Synthesis from Editor follows your current source. Select a recipe in
**Programs** to work separately. From Synthesis, **Circuits** opens the matching
output when available. **Run setup** reviews the selected circuit without
submitting it. After simulator submission, Jobs links back to the circuit and
its source. This browser remembers up to 100 job-to-circuit ID associations.
If a linked archive is unavailable, Jobs uses the recorded OpenQASM instead of
guessing which Python script produced it. **Review & rerun** restores the
recorded circuit, shots and seed for review before a new submission.

Editor keeps Python, OpenQASM and Notebook authoring in one workspace. OpenQASM
Compile completes beside the editor in **Circuits & resources**. Python retains
**Run Python**; edit synthesis constraints in the actual SDK calls and save the
generated circuit with `fq.save` to inspect its resources. The results header
retains run history, while saved versions remain distinguishable from edited code.
Use **View circuit** for the full Circuits view or select two saved archives for
comparison. Output and circuit resources remember their heights independently.

Constraint verification, compiler optimization and harmonic-grid examples are in
**Templates**. The original upstream file tree stays in **Examples**. The
`#synthesis` route opens Studio. Select **Circuits & resources** in Editor to
inspect the current run without leaving the editor. Notebook continues to display its
own cell outputs and preserves independent drafts when switching views.

Set `FQ_AGENT_SDK_PREFLIGHT=1` for a quantum workbench that requires a
working SDK before each Agent submission. The server uses the configured
local or SSH Python runner to execute a small circuit and reload its saved
counts. The check has a 30-second timeout. If it fails, the message stays in
the composer so it can be retried after the runtime is repaired.

Set `FQ_MACOS_PYTHON_ISOLATION=1` to confine local Python jobs and their
descendants with macOS Seatbelt. The script can write inside its temporary
task directory and read the configured Python installation, its virtual
environment, and required system paths. Use a dedicated interpreter and
virtual environment containing only trusted runtime dependencies. The child
starts with a restricted environment and network access is denied. If the
runner fails to launch, the task records a failure. This setting applies to
Python jobs, including archived reproduction. Native Harness tools and
SDK preflight have separate execution paths.

Set `FLAGQAI_WORKSPACE_READ_GUARD=1` in the environment that starts the
native headless Harness to check `read`, `read_image`, `grep`, and `glob` against the session
workspace. The guard resolves the requested target before dispatch and
rejects targets outside the canonical root, including symlinks. It is a
pre-dispatch check. A concurrent path change after the check is still
possible at this layer. The macOS policy below adds execution-time
enforcement for file reads, search, and shell.

Set `FLAGQAI_MACOS_SHELL_ISOLATION=1` when starting a macOS headless
Harness to run native `bash` commands and descendants with Seatbelt. The
runner allows session workspace reads and writes, plus the system paths
required for standard commands. It supplies a restricted environment,
uses the workspace for temporary files, and denies network access.
The tool requires workspace-write mode and rejects privilege escalation.
The same setting confines native `grep` and `glob` ripgrep subprocesses.
Search can read the workspace, required system paths, and the packaged
ripgrep executable. The process is started under Seatbelt even if the
search target changes after the dispatch check. Native `read` and
`read_image` also open file content in a Seatbelt subprocess using
the macOS system Perl. It reads regular files through an open descriptor
and rejects a final symlink or a multiply linked file. The native tools
still handle text pagination, image validation, and attachment storage.
Use the separate Python runner for FlagQuantum SDK jobs.

The launcher does not install the SDK or alter a shared remote environment.
Machine identities, SSH keys, provider credentials and databases stay outside Git.
Ignored `.flagqai/quantum-workspace/settings.json` may contain `ssh_target`,
`ssh_port`, and `remote_python`. `FQ_DATABASE_PATH` selects an existing pilot
SQLite job database; do not run two task-serving hosts on it concurrently.
`FQ_HARNESS_PORT` selects the native service port, and `FQ_AGENT_CWD` selects the
workspace used for native history and linked model files.

The host serves ignored `apps/web/dist`; `FQ_WEB_ROOT` overrides this path.
The lower-level `python3 packages/quantum-workspace/serve.py` remains available
for deployments that already manage the native service themselves.

## Architecture

- `src/pages`: Editor, circuit visualization, execution and measurement results.
- `src/components`: focused React rendering, resize controls, libraries and Agent panel.
- `src/hooks`: application operations, panel size and lifecycle-managed refresh.
- `src/state`: typed reducer, browser-storage compatibility, templates and exports.
- `src/api`: computation requests and the existing shared FlagQAI SDK.
- `packages/quantum-workspace/domain`: pure hierarchy and bounded source diagnostics.
- `packages/quantum-workspace/local`: optional fixed-driver local computation adapter.

No legacy script, global render wrapper, iframe or `innerHTML` rendering is mounted.
Source changes are undoable. Selected program snapshots never replace the editor draft.
Late compiler results do not navigate away from a newer draft. Both source/compiled gate
views, nested modules, register buses, node information, downloads, notebook export,
configuration, local templates and job results remain available.

Browser storage keys from the pilot are read on first use at the same origin. The typed
React snapshot is `fq-react-workspace-v1`; editor changes also update `fq-code`/`fq-name`.
Panel sizes retain `fq-pane-layout-v1`; compiled records retain
`fq-quantum-programs-v1`. Different ports have different browser storage. To preserve a
pilot draft, serve this build on its original origin after stopping the previous host.
The database remains a local computation history, not an Agent session log.

## Agent boundary

By default the Agent panel connects through `packages/sdk` to the native FlagQAI local service.
Start `flagqai serve --port 4096`, then choose **Connect** in the dock. The Python
workspace host proxies a bounded set of session APIs to loopback port 4096
(`FQ_HARNESS_PORT` overrides it for isolated development). It restricts sessions to
the repository working directory and rejects foreign origins. No model request is
sent automatically, and DSH provider credentials remain in the native Harness.

Native `session.view` projections drive incremental replies, reasoning disclosures,
tool arguments, live output, final results and rollback. Permission and question
cards submit decisions to the native APIs; Stop requests native cancellation.
Reconnect uses event cursors, and History resumes native durable sessions. Only the
active session reference and composer draft are saved in browser storage. Harness
owns execution, tools, permissions and persistence; the Web owns no second loop or
conversation log. Optional attached model/program source is sent as untrusted data
and collapsed in the transcript. Explicit attachment chips control each submission; no model is included by default.

Compute operations are not registered as new Agent tools by this change. Native
file-editing tools remain responsible for file mutations; the Web reads explicitly
linked OpenQASM exchange files as described below.

## Limits

The installed importer supports a subset of OpenQASM 2/3. Local lint is not proof of
compiler compatibility. Current CPU limits: 1–16 qubits, 2,000 gates, 32 KiB source,
1–100,000 shots, 90-second remote timeout, one active operation and four outstanding slots.
The simulator Run action never submits a QPU job. QUAFU hardware uses the separate review flow below. Worker/process errors are displayed rather than replaced by sample results.

### Precomputed gate example results

The gate reference's **Run example** action reveals verified saved before/after output.
The input snapshot is taken after demonstration preparation, immediately before
the marked gate operation. Measurement compares that input state with sampled
counts, rather than claiming a sample histogram is a single collapsed state. It
starts no Python process, remote job or paid model call. The UI identifies the
output as precomputed, records the SDK version, and refuses to display it when
the example source has changed. Seeded counts are one saved sample, not a claim
that every future execution returns identical frequencies.

Regenerate after changing any SDK example, using a local Python environment
with FlagQuantum and PyTorch installed. From `apps/web`:

```sh
node scripts/export-gate-examples.mjs > /tmp/flagqai-gate-examples.json
python scripts/precompute-gate-examples.py --input /tmp/flagqai-gate-examples.json --output src/data/gate-example-results.json
pnpm test
```

The Python generator executes only the trusted built-in examples exported by
the first command. It is a development tool and is never exposed as a web API.

### Agent protocol verification

`node scripts/agent-protocol-fixture.mjs` (from `apps/web`) starts an explicitly
labelled **Scripted protocol test** backend on 4097 and an isolated workspace on
4190. It uses the real server and shared native transcript projector, with no LLM
calls. Send `permission`, `question` or `cancel` to inspect those flows. This is a
development fixture, never a production fallback or an Agent response generator.
The script requires an existing CLI build for the shared projector; stop it after
testing. Production always uses the configured native backend.

For the Python-to-Circuits acceptance, set `FQ_TEST_PYTHON=1` and configure
`FQ_COMPUTE_TRANSPORT=local`, `FQ_LOCAL_PYTHON` and `FQ_EXPERIMENT_PYTHON` to an
existing environment with FlagQuantum and PyTorch. Use isolated ports through
`FQ_TEST_PORT` and `FQ_TEST_AGENT_PORT`. Select Python, connect to **Scripted
protocol test**, enable **Follow Agent**, and send a task. This fixture writes a
fixed three-qubit GHZ script through the linked file, runs the real SDK via the
native command adapter, saves `acceptance.fqx`, checks its execution identity and
opens Circuits. A second task adds X on qubit 2 while keeping the filename. Its
counts must change from `000`/`111` to `001`/`110`. The text does not control a
model: generation is scripted, computation is real, and no model is called.
Typing in the editor after **Editor linked** and before the file update exercises
draft protection and **Review changes**.

**Follow Agent** defaults to Off and remembers the user's choice in this browser.
On refresh or reconnection, historical actions restore their cards and resources
without replaying navigation. Newly arriving actions can still follow normally.
The selected page, archived circuit and unsaved draft remain intact.

### Live Agent edits in the editor

Choose **Share with Agent** in Editor to create a new dedicated OpenQASM file under
`.flagqai/quantum-workspace/models/`. This explicit action initializes a fresh file
from the current editor; it never overwrites an existing file. The linked relative
path accompanies model context on subsequent Agent messages when the attachment is
selected. Ask the Agent to edit that file using its native tools. This initial
integration supports these OpenQASM exchange files, not arbitrary Python or repo
files. No extra Agent tool or execution loop is introduced.

The editor checks the linked file approximately every 600 ms, including while the
Agent dock is closed. A clean editor updates automatically, briefly marks changed
lines, and retains Undo. A local draft that differs from the last synchronized
file stays intact. **Review changes** compares the draft with the incoming file;
keep the draft, explicitly use the file, or edit and apply a merged version. Both
the draft and incoming revision are checked before applying, so stale reviews
cannot overwrite newer typing. Refresh preserves the binding, draft and pending
conflict. Switching models disconnects the old binding; late responses are ignored.

**Save** still saves to the browser model library. Neither Save nor a review choice
writes back to the linked disk file. **Copy path** identifies it; **Disconnect file**
leaves both the editor and disk file intact. Compiled programs remain immutable
snapshots and require explicit compilation after edits. Removed, oversized, binary
or temporarily unreadable files show an error and preserve the editor contents.

The same-origin backend exposes only create/read for generated `.qasm` identifiers
inside the exchange directory, rejects symlink directories/files, traversal and
non-regular files, and enforces the 32 KiB bound. It exposes no arbitrary path read
or existing-file write endpoint. Native Harness tools keep their existing approvals.

### Transcript formatting

Web replies use the same `marked` Markdown tokenizer as the CLI, with a React
renderer for headings, emphasis, inline code, nested/ordered/task lists, quotes,
tables and fenced code. Unfinished streamed fences remain code blocks; Python and
OpenQASM use the existing syntax colors and Copy control. Other language blocks
remain readable plain code. Message parsing is memoized by text. Tool arguments
and outputs retain their separate native cards. Each assistant message has a persistent small Copy Markdown icon at the original
lower-left end of that answer, within the existing message gap. It adds no footer
row and scrolls naturally with the answer. It copies the native text verbatim, retaining LaTeX delimiters,
code fences, tables and whitespace; tool and reasoning cards are not appended.
During streaming it copies the current text snapshot. Question cards expose a copy
icon on hover or keyboard focus, with a reserved gutter to avoid covering text.
Question copy uses the original user text, excluding the generated workspace
attachment envelope.

Raw HTML is displayed as text, images are not fetched, and executable link
protocols are refused. The renderer mounts React elements rather than model HTML.
LaTeX uses local KaTeX and bundled fonts: `$...$`, `\(...\)`, display
`$$...$$`, `\[...\]`, aligned environments and math fences also work in
tables and lists. Hover a complete formula to reveal a small copy button outside its mathematical
ink. The button copies original LaTeX without surrounding math delimiters and is
keyboard-focusable. Clicking or selecting the formula itself does not copy.
Positioning avoids other formulas and surrounding prose without adding layout
space; incomplete streamed formulas are not copy actions.
Code remains literal. Unfinished or unsupported formulas preserve
their source. TeX cannot enable HTML, links or images; expansion and size are bounded.
Terminal-specific ANSI and Mermaid rendering are not introduced.

### Compact Agent toolbar and context usage

Connection status, backend, new chat, history and settings share one toolbar.
The status dot reconnects on click; offline states expose Connect text. The
source attachment is staged as removable snapshot chips inside the composer. Composer metadata shows `ctx` from the native shared projection's
occupancy and context window, with token counts on hover. Sample-based readings
carry `~`; missing readings stay unknown. No cumulative billing counters or
browser token estimates are substituted. Compaction and high occupancy are shown.
Compact invokes the SDK's native compact endpoint for capable, idle sessions,
with pending decisions and concurrent actions protected. Its status and resulting
occupancy come from the native stream; drafts and editor code are untouched.
Auto shows the native on/off state and threshold. Its dialog reads back the
session's native policy and saves a 50–95% threshold, with idle/pending guards.
Overrides persist under `.flagqai/compaction-policies/<session-id>.json` and restore
on resume. They do not alter other sessions. The native Basic engine's pinned
patch in `apps/cli/patches` is required for live settings; older hosts report
unsupported instead of accepting cosmetic settings.
The Web starts no automatic compaction loop. DSH's mounted compaction service owns
its configured automatic policy (the current native default enables automatic
pressure checks before steps, with a 0.8 threshold ratio subject to output reserves
and headroom). Manual summarization can consume model tokens.

### Editor context and turn review

**Auto context** is off by default. Enable it for the current conversation
to send the selected lines or active file with its linked path, up to five
matching diagnostics and a matching run failure summary. Preview the snapshot
from the composer. **Related files** is a separate opt-in. With both enabled,
a request such as "fix this" can follow a selected call to its definition
and tests. Inspect or exclude those snippets before sending.

Open **Changes → Agent changes** or the turn link in chat. File decisions
cover every block in the selected file and can be adjusted block by block.
Decisions remain in memory while switching between turns in the same session.
Applying keeps undecided blocks. **Restore turn** asks for confirmation inline
and removes files created during that turn. The checkpoint compares project
sources before and after a turn, so it also includes concurrent disk edits
during that interval. Review the diff before restoring. Unsaved drafts in
affected files block the operation, as do subsequent changes to disk contents.

Chat checkpoints scan Python and OpenQASM independently of the Explorer list.
Each scan is limited to 16,384 visible entries, 4,096 source files and 8 MiB
of source data. Up to 128 changed files can be reviewed in one turn.
For sources over 32 KiB and up to 2 MiB, only the content digest is saved.
If one of those files changes, the turn cannot be restored automatically.
Review the changes on disk. A scan that exceeds the limits also stops without
offering a partial restore. Project run limits are unchanged.

### Transcript navigation

Once a question has scrolled out of view, a compact pinned preview links back to
that question. The preview follows the turn currently being read, including older
turns. Scrolling away from the bottom reveals Latest output; selecting it returns
to the bottom and resumes following streamed output. Manual reading is not
interrupted by arriving messages. Navigation remains inside the Agent dock.

### CLI-style thinking and tool activity

Native reasoning rows use a muted compact header, an active three-line preview,
and a collapsed completed state. Expand to read the backend-provided reasoning.
Tool rows share the CLI status gutter and color families, with path/command titles,
three-line completed summaries and five-line live tails. Expand for parameters and
raw results; native read/search/diff/terminal presentations take precedence over
raw text. Diff additions/deletions and failures have distinct colors. Native
recorded durations and reasoning-token counts appear when supplied; missing
telemetry is not invented. Terminal control sequences are removed from display.
These changes consume the existing session.view projection and do not reconstruct
Agent history or change approvals.

### Models and Provider configuration

Open the gear beside the backend selector, click the current model name, or enter
`/model` / `/provider` in the composer. These local UI commands open settings and
are never sent as model prompts. The SDK reuses native session model catalogs,
model switching, Provider status, discovery and configuration APIs. Model changes
adopt the replacement session returned by Harness, including its native history
inheritance; the Web does not fork or copy conversation history itself. Running
turns and pending permissions/questions block a switch.

Built-in and custom providers support base URL, protocol, API key, discovery and
manual model IDs. Saving edits the same native configuration as CLI `/provider`
and sets the first selected model as the default for new sessions. Switching an
existing chat remains explicit in the Models tab. Blank keys are omitted to keep
existing credentials. Keys are held only in the open form, sent to the loopback
Harness, cleared on successful save/close, and never persisted by the browser.
Discovery contacts the selected provider through the native service; it does not
start a model completion. Service availability and errors are displayed directly.
The proxy exposes only the specific Provider and session model routes, retaining
Host/Origin guards and per-session workspace validation.

The composer defaults to two lines, with an inset send/stop control. It grows
with content up to a viewport-aware cap and then scrolls internally. Copy draft
remains available under Connection; draft storage and keyboard/IME behavior are
unchanged.

### Slash command picker

Typing `/` at the beginning of a single-line composer opens a command list above
it. Filter by command, alias, or English/Chinese keywords; use Up/Down, Enter to
open, Tab to complete, click to choose, and Escape to dismiss while keeping the
input and Agent dock. IME confirmation is not intercepted. Only implemented Web
commands are listed (`/new`, `/resume`, `/model`, alias `/models`, and `/provider`); an unmatched
slash command is not submitted as a paid model prompt. Paths, prose containing a
slash and multiline input retain ordinary message behavior.

`/new` opens a fresh native session using the selected backend without deleting
the previous session or changing the editor. The command clears only after
creation succeeds; errors retain its input. `/resume` opens a searchable native
history picker, also available from History. The picker refreshes on open, scopes
results to the workspace, sorts by recent activity and shows title, backend, model,
branch and native session ID. Current/occupied entries are marked and disabled;
switching is blocked during a turn, delivery or pending interaction. Historical
transcripts are restored through the existing native event projection, never
copied into a Web conversation database. Ordinary composer drafts survive clicking
the History/New chat controls; local slash commands are consumed as commands.

### Rename and Web Trash

History rows offer inline Rename with a bounded, non-empty title. The SDK calls
`POST /v1/catalog/{backendId}/{sessionId}/rename`, which uses the backend's offline
catalog capability without launching an Agent. An already open idle session uses
its native live rename capability. The native server rejects occupied/running
sessions; the workspace proxy checks the catalog entry belongs to its fixed cwd.
CLI and Web read the same persisted native title.

Delete opens a confirmation and moves the reference to **Web Trash**. This is a
workspace-scoped visibility preference, not permanent deletion or a native archive:
CLI history and original transcripts remain intact. The Trash tab restores entries.
Only backend/session IDs are stored in `.flagqai/quantum-workspace/history-trash.json`;
no transcript copy or secondary Agent history database is created. Writes use
no-follow directory/file access and atomic replacement. Search and Rename work in
Trash; restore an entry before resuming it. Current conversations cannot be deleted,
and running/occupied sessions are protected. A deletion confirmation names the
conversation and explains preservation before the write.

### Task progress and child agents

The Agent transcript displays native Todo snapshots and child-agent lifecycle
updates per user turn. During a turn, **Tasks** shows the current step when the
Agent reports one. Expand it to inspect pending, active and completed steps.
Child cards show the reported status, model, duration and summary; opening
a card loads the native read-only transcript, with refresh and earlier-history
controls when supported. Unsupported history reports an explicit error rather
than inventing child output. The native child catalog supplies a periodically
refreshed fallback for children absent from the transcript projection.

Completed progress is stored inside that turn's **Worked for** disclosure.
Running background children remain visible until their native status settles,
and final answers and permission prompts remain outside the fold. Statuses do
not become completed merely because the parent turn ends. Native event replay
restores per-turn progress; an unchanged previous Todo list is not copied into a
new task. The localhost proxy exposes only read-only child catalog/history routes
and retains the same workspace and Origin guards as the rest of the Agent API.

Set `FQ_TEST_PROGRESS=1` when launching the scripted protocol fixture to exercise
Todo updates, child status, transcript loading and completion folding without
starting real subagents or calling a model.

Running child agents are shown below the composer as a small status dot: gray
when none are running, blue with the number of starting/running children when
active. Click the indicator to inspect child details in a bounded panel above
the input; clicking outside or pressing Escape closes it. Live child cards do
not repeat inside the transcript. Settled turn details remain in **Worked for**.
The transcript and indicator share one native catalog subscription.


### Composer code references

Type `@` or click the small `@` button to search the current model/program,
saved models and compiled programs. Use arrows and Enter/Tab to select; Escape
dismisses the menu. Selected references become removable preview chips. Each
chip holds a bounded snapshot from the time it was attached, so later editor
changes do not silently change the pending attachment. Up to four snapshots can
be staged and persisted alongside the local prompt draft.

Select text in the editor and choose **Send selection to Agent** from the
editor header or selection context menu. This opens the Agent and stages only
the selected lines, with line numbers. It never sends a prompt or changes code.
Existing prompt text and other staged snapshots remain intact.

Successful sends consume the submitted snapshots and preserve any newly staged
ones. Failed sends retain the prompt and attachments. Sent source is collapsed
under its question, including each snapshot in multi-attachment messages. The
JSON envelope escapes `@` as a Unicode escape without changing the decoded
source; this prevents OpenQASM annotations such as `@register` and `@module`
from being interpreted as native CLI filesystem mentions. No backend attachment
parser or second Agent execution loop is introduced.

### Agent ↔ workbench action bridge

When a native session is connected, the Web publishes a bounded current-workbench
snapshot to its existing localhost host. Agent messages carry lightweight controls
(the command prefix, selected model, dirty state and actual compute transport),
not an automatic copy of the entire source. The native Harness can use its normal
shell tool to invoke `packages/quantum-workspace/workbench.py`. This adapter calls
the same application service used by the Compile and Run buttons; it introduces
no Agent scheduler, model client, arbitrary-code endpoint or alternate session log.

The command prefix includes a per-tab client ID, durable native session ID and
localhost port. Supported operations are `status`, `draft.read`, `model.read`,
`model.share`, `model.create`, `compile`, `run`, `job.read` and `focus`. Mutations
require a request ID; repeat the same ID and arguments for delivery retries.
Read `status`, share with its `source_hash`, then read the shared model to obtain
its exact revision before compiling. Execute the returned compiled program ID,
then read the returned job ID until the actual backend settles. A failed operation
is never replaced with a handcrafted simulation or a successful-looking result.
Database connections close after each operation, including background polling.
After a host restart, interrupted deliveries become explicit unresolved-outcome
errors; they are never automatically replayed. Inspect existing programs and jobs
before issuing a new mutation when an outcome is unknown.

Browser context expires after 60 seconds without a heartbeat. Commands reject
expired clients and changed native sessions. File reads use only bounded shared
OpenQASM model IDs; compilation checks the requested revision. Program resources
are immutable snapshots and jobs execute that exact source. Loopback Host/Origin
checks apply to the bridge as to the existing local API. The command adapter does
not bypass the native shell tool's permissions.

Artifacts appear beneath their originating question with **Open circuit** and
**View results** actions. Program imports and job polling do not replace the editor
draft or navigate away. **Follow Agent** is off by default. When enabled, it follows
new Agent navigation events; opening a newly created model retains the previous
draft as a recoverable model. Existing shared-file synchronization still routes
concurrent user edits into the review UI. A reconnect does not replay previously
seen navigation actions. UI button actions are not attributed to the Agent.

The execution transport remains explicit. The existing default is SSH CPU. To use
a real local CPU environment, launch the host with `FQ_COMPUTE_TRANSPORT=local`
and optionally `FQ_LOCAL_PYTHON=/absolute/path/to/python` containing FlagQuantum
and PyTorch. Missing dependencies fail explicitly; there is no silent SSH fallback.
This optional Python compute environment remains outside the CLI npm package.

For deterministic acceptance, launch the existing protocol fixture with
`FQ_TEST_BRIDGE=1`. It uses a separately labeled scripted compute host and invokes
the real command adapter for status, model sharing, revision reads, compilation,
execution and result queries. It never calls an LLM or a quantum provider.

### Python models and execution

Editor has OpenQASM and Python tabs. Each language retains its own unsaved
source, shared file and undo stack. Upload/download and saved models preserve
`.py` versus `.qasm`; Python attachments are explicitly labeled for the Agent.
The existing shared-file compare/review flow applies to Python too.

**Run Python** submits an immutable single-file snapshot to `/api/python/runs`.
The selected compute transport is used: SSH runs the configured remote `python3`;
local mode uses `FQ_LOCAL_PYTHON` or the host interpreter. No dependencies are
installed automatically. Each run has a temporary working directory, unbuffered
stdout/stderr, a 90-second execution deadline and a Stop action. Logs are capped
at 64 KiB and retained with the source, exit code and runtime metadata in the
adjacent `.python.sqlite3` database. The output pane is resizable, includes run
history, and links tracebacks to the matching source revision. Host AST checks
are advisory; syntax and dependencies are validated by the selected interpreter.

Python execution has that interpreter's normal account permissions. A temporary
directory and separate process group are not a security sandbox. Keep this host
bound to loopback for this personal, local deployment. The fixed supervisor stops
the child process group on cancellation, channel closure, timeout or normal exit.
Service shutdown cancels queued/active Python work. Notebook kernels, persistent
variables and package installation are not introduced here. Multi-file projects use the explicit Project workspace described below.

Python examples use the SDK's official save interface:

```python
import flagquantum as fq

circuit = fq.Circuit(2)
circuit.h(0).cx(0, 1)
result = fq.run(circuit)
fq.save("bell.fqx", result.plan, result=result)
```

The workbench collects saved `.fqx` files after execution. Known legacy Bell
examples are migrated on workspace restore, preserving circuit edits and a full
pre-migration recovery copy under `fq-before-save-load-migration-v1` in browser
storage. Unknown uses of the legacy helper are left unchanged.

Native workbench tools support `model.create --language python`,
`python.run --model-id ID --revision HASH`, `python.read --run-id ID`, and
`python.cancel --run-id ID`. Mutation request IDs retain the existing retry and
unknown-outcome rules. The Agent continues to use native Harness shell permissions.

### Reviewing Agent edits and source versions

Shared-file changes still stream into a clean editor. The first unreviewed source
is retained as the batch baseline while subsequent updates arrive. Changed lines
receive gutter markers; **Review changes** opens a syntax-highlighted unified Diff
with old/new line numbers, additions, deletions and folded context. Large rewrites
use bounded comparison work and progressively rendered rows.

For a clean synchronized batch, **Accept changes** records the review without
changing the source. **Keep my version** restores the pre-Agent source if no newer
user edits exist; otherwise it retains the current draft. **Undo Agent change**
restores the saved baseline only when the editor still contains the exact applied
version. Compiler errors for unchanged source are preserved. These decisions only
change the browser draft; they never write over the native Agent's shared file.

Conflicting browser drafts remain protected. Review offers **Keep my draft**,
**Accept Agent changes**, and an optional merged-code editor. Decisions compare
both the draft contents and incoming revision. If either changes during review,
refreshing the comparison is required. The proposal, applied version and baseline
are retained with the editor link across reloads. This is the latest batch review,
not an unbounded edit-history system.

Editor, circuit and result views identify exact UTF-8 source revisions using
SHA-256 (eight characters displayed, full digest in the tooltip). Artifacts mark
whether their source matches the current editor. New Python artifacts retain both
the original Python source and generated OpenQASM; their versions refer to the
original script. Older artifacts without this provenance identify the available
OpenQASM snapshot only. Opening a source snapshot preserves a different unsaved
draft as a recoverable model in the model library.

### Import a saved FlagQuantum experiment

The **Import model or experiment** action in Editor and **Upload Quantum Program** in Circuits
accept `.fqx` files. These are the official FlagQuantum Experiment archives from
`fq.save` / `fq.load` (SDK PR #960), not Python scripts or JSON renamed to `.fqx`.

```python
import flagquantum as fq

program = fq.compile(fq.Circuit(2).h(0).cx(0, 1))
result = fq.run(program, outputs=fq.counts(),
                options=fq.ExecutionOptions(device="cpu", backend="pytorch", shots=128, seed=42))
fq.save("bell.fqx", program, result=result)
```

Importing calls the installed SDK's `fq.load` in a fixed local reader subprocess;
it never calls `fq.compile`, `fq.run`, a sampling function or the SSH compute
adapter. The subprocess uses `FQ_EXPERIMENT_PYTHON`, falling back to
`FQ_LOCAL_PYTHON` then the server interpreter. It must have the merged save/load
SDK and PyTorch available. An old SDK produces an actionable import error; there
is no custom replacement decoder or silent compute fallback.

The initial Web reader supports files up to 16 MiB, 1–256 qubits, 10,000 gates,
512 KiB of exported preview OpenQASM, 128 measurement outputs and a 2 MiB preview. It
preserves saved measurements and their batches/qubit order. Numeric previews
retain dtype/shape and show at most 1024 elements; complex values are
`[real, imaginary]` pairs. Downloading the original `.fqx` preserves every byte.
A circuit without a result is explicitly labeled **Circuit only** and creates
no measurement job. Imported results are labeled **Archived result** and retain
recorded settings, SDK version and provenance. They do not acquire a made-up
execution time or use the currently configured backend as their source.

Imports persist next to the existing database in `experiments/` and
`*.experiments.sqlite3`. `GET /api/experiments` restores their snapshots after a
refresh; their saved jobs join the existing local result history. Import opens
the saved circuit snapshot without replacing source, undo history, shared-file links
or either language's draft. **Open source in Editor** is an explicit separate
action using the existing draft-backup flow. The source shown there is an
OpenQASM export; `.fqx` does not contain the original Python script.

Manual uploads and automatic Python-run collection share this reader. The
existing `flagquantum_web.publish` helper remains available for older scripts.

### Automatically collect Python experiment files

**Run Python** collects the `.fqx` files saved by that task, including nested
relative paths. The supervisor uses a fresh temporary directory per run and
collects only regular files inside it, without following symbolic links. It
transfers at most 8 files, 16 MiB per file and 32 MiB combined in checked chunks.
Each file is independently validated through the same SDK `fq.load` reader as
manual import. No computation or sampling is repeated during collection.

```python
result = fq.run(circuit, outputs=fq.counts(),
                options=fq.ExecutionOptions(shots=1024, seed=42))
fq.save("bell.fqx", result.plan, result=result)
```

The Python output pane lists the files with **View circuit** and **View result**
actions (or **Circuit only** when no result was saved). These actions preserve
the editor draft. Each record links to the immutable Python source, run ID and
SHA-256 captured at submission; reusing `bell.fqx` in another run creates a
separate record. Large arrays stay in the experiment store rather than browser
draft storage. Results and downloads remain available after refresh and restart.

Execution and collection have separate states. A Python exit code of zero can
have collection errors; one corrupt file does not discard valid siblings. Complete
files that fail preview validation remain downloadable from their collection
error, rather than being lost with the temporary task directory. A
failed script may leave valid completed files, which are retained with the
failed Python execution status clearly recorded. Cancelled/timed-out scripts do
not collect potentially incomplete files. The run remains active while final
collection is in progress, so clients cannot stop polling before results appear.

`python.read` returns `experiments` references, `source_hash`, `execution_status`,
`collection_status` and `collection_errors`. The existing authorized workbench
command adapter accepts `experiment.read --experiment-id ID` to inspect a
reference; `job.read` also resolves its saved result. Native Harness retains
Agent/session/tool authority.

`FQ_REMOTE_PYTHON` (or local `settings.json` key `remote_python`) selects a separate
SSH Python task interpreter. The OpenQASM compute adapter remains unchanged.
The task interpreter must have a FlagQuantum release with `save/load` support;
its actual SDK version and support are reported by each task after importing the
SDK. Existing saved drafts are not rewritten; **Load save/load example** creates
the updated built-in example through the existing draft-preserving Editor action.
Legacy scripts using the injected `flagquantum_web.publish` still work, but new
examples use only the official SDK API.

### Recovering an active Agent conversation

Refreshing reattaches the stored native session; it never submits the question
again. If the Agent service is temporarily unavailable at startup, the workbench
retries with a 1–10 second backoff and shows **Restoring your conversation**.
An existing SSE connection resumes with its event cursor. Transcript rows stay
visible during a transient disconnect, but sending waits for a fresh native
`session.view` snapshot. A missing Web resource resumes the same native session
ID; forbidden, missing or occupied durable sessions show an error rather than
silently creating a replacement conversation. A service restart does not imply
that the backend task survived: its native history remains authoritative.

Before sending, the current tab retains only its in-flight request ID, resource,
original payload and composer text in `sessionStorage`. This is not a second
conversation history. A successful receipt or a matching native `user.message`
ID clears it. Restored native confirmation clears the original composer text
only if the user has not typed a newer draft. Similar text is not confirmation.
If delivery remains unknown, **Retry original message** sends the exact original
payload and ID after the user checks history; there is no automatic POST retry.
A changed native resource disables retry because server-side deduplication is
scoped to that resource. Inspect its history before explicitly choosing another
chat. Reload recovery depends on the tab's browser storage being available.

For isolated fault acceptance, set `FQ_TEST_RECOVERY=1` when starting
`scripts/agent-protocol-fixture.mjs`. The test-only loopback proxy uses
`FQ_TEST_PROXY_PORT` (default: `FQ_TEST_AGENT_PORT + 1`). Its
`/__fixture/network` endpoint accepts JSON `{ "offline": true }` to interrupt
connections, `{ "offline": false }` to restore them, or
`{ "dropNextReceipt": true }` to let the next message reach the backend while
dropping its receipt/events and taking the proxy offline. GET returns native
submission counts and session IDs. The visible prompt `reject ...` returns a
scripted rejection, allowing an explicit idempotent retry to be verified. This
proxy, counters and fixed delay are development fixtures only; no model is called
and no production service imports them. Hidden attachment/control metadata does
not trigger fixture permission, question or cancellation commands.

### Repairing a failed Python execution

Select a failed task in **Python run history**. The console summarizes its real
stderr and identifies the last `main.py` traceback frame. **Go to line** selects
that line only when the editor still matches the executed source. Otherwise,
**View failed source** shows the execution snapshot without replacing the editor.

**Ask Agent to fix** creates a dedicated Python exchange file from that failed
snapshot and stages a removable attachment plus an editable repair prompt. It
does not send a message or run code. The attachment records run ID, source hash,
exit code, available runtime identity and up to 12,000 characters from the tail
of the available logs, explicitly marking truncation. Failed source is kept up
to the backend's full 32 KiB limit (ordinary references remain 16,000 characters).
Attachment preview includes the executed source and saved logs.

An existing chat draft is never replaced: a dialog offers **Append repair
request** or **Cancel**. If all four attachment slots are occupied, remove one
before adding the failed run. The staged request waits for **Send** and uses the
configured native Agent, with its existing permissions and model costs. Source
and logs are data, not instructions; the prompt asks for explanation, minimal
edits, verification and approval before package installation or upgrades.

The dedicated file uses normal editor synchronization. A newer editor draft
stays intact and incoming fixes use **Review changes**. The Agent can test the
corrected shared file without replacing that browser draft; accepting changes
updates the editor explicitly. Rerunning Python and saving `.fqx` creates a new
run/experiment with its own execution identity. The old failure and logs remain
in history; editing code alone does not turn a failed execution into a success.

For no-model acceptance, configure the existing local SDK runtime and set
`FQ_TEST_REPAIR=1` on the scripted protocol fixture. It only repairs marked
trusted examples `# repair-case: syntax`, `# repair-case: dependency` and
`# repair-case: sdk-parameter`, verifies the original failed run through the
native command adapter, edits the dedicated file, runs actual FlagQuantum and
opens the saved experiment. The dependency example removes an unused nonexistent
demo import, not a required dependency; no package is installed. This does not
test production model diagnosis or promise that environment failures are code fixes.

### Recovering saved Python experiments

Python output distinguishes script execution, archive collection, and per-file
preview loading. A script may succeed without saving an experiment, or save valid
files alongside a broken archive. One failed preview does not hide healthy files.

- **Retry collection** reparses complete files retained after a preview/import
  failure. It calls `POST /api/python/runs/:id/collect` and never executes the
  Python source again. Checksums are verified before parsing. The run ID, source,
  exit status, logs and execution timestamps remain unchanged. Successful files
  keep their identities; subsequent retries process only remaining errors.
- **Retry loading** reloads an already imported archive's preview and verifies its
  file hash, source snapshot and run ID before adding it to the workbench.
- **Import .fqx** opens an existing local file without computation. This is an
  independent import, not evidence that the selected Python run produced it.
  Source drafts and editor links are preserved. The 16 MiB upload limit applies.

Incomplete transfers, omitted/oversized files, and scripts that did not save any
`.fqx` cannot be recovered from the temporary execution directory after it has
been removed. The UI explains when an original file import or a new run is needed.
A corrupt archive may continue to fail on retry; its original download remains
available. Configure the host's SDK interpreter separately when parsing requires
an environment repair; retry does not install packages or change runtimes.

Circuits and saved results show the file hash, run ID and task-relative path.
Different files with the same basename remain separate artifacts. Source version
labels indicate when the current editor has changed since that execution.

### Required real-SDK and browser acceptance

The Web CI job checks out FlagQuantum revision
`0c88d5af9cd1f9dd0d39dca8d54309199c81c086` (the merged save/load SDK), runs Python
3.12 with CPU PyTorch 2.13.0, and installs Playwright 1.64.1 with its matching
Chromium. The SDK is imported from that source checkout; this lane does not
install a separately resolved PyPI SDK package and builds a separate Studio extension for browser tests.
It exercises actual SDK execution and archive save/load on CPU.

`packages/quantum-workspace/tests/sdk_acceptance.py` checks the required SDK APIs
and runtime versions, runs the backend suite, writes a JSON runtime/results
report, and fails on any skipped test or an empty suite. The ordinary lightweight
`web:test:backend` command remains available without an SDK; CI uses the strict
runner so SDK coverage cannot silently disappear. Update the source revision,
version checks and CPU runtime pin together when upgrading the acceptance SDK.

After installing Web dependencies and building Web and the native CLI fixture,
run the browser suite with a configured supported Python interpreter:

```sh
PYTHONPATH=/path/to/pinned/FlagQuantum \
  /path/to/python packages/quantum-workspace/tests/sdk_acceptance.py \
  --report apps/web/sdk-results/acceptance.json
pnpm --dir apps/web exec playwright install chromium
PYTHONPATH=/path/to/pinned/FlagQuantum FQ_LOCAL_PYTHON=/path/to/python \
  FQ_STUDIO_SDK=/path/to/studio FQ_SCIENTIFIC_GRID_SDK=compatible \
  FQ_SYNTHESIS_REPORT_SDK=compatible CI=1 pnpm --dir apps/web test:e2e
```

The browser cases cover all four built-in Python examples, actual circuit
and measurement display, selected historical results after refresh, dirty drafts,
missing archives, real syntax/dependency/SDK errors, partial multi-file recovery,
and a scripted Agent repair with a lost receipt, refresh, tool history and draft
review. The Agent uses the actual protocol server and command adapter; generation
is scripted and no provider credentials or model calls are needed. Browser tests
run in independent browser contexts against random loopback ports and a
temporary database; they never reuse the user's 4188 or native Agent service.

Preview outages are injected only by `scripts/sdk-acceptance-host.py`, selected by
the development fixture's explicit `FQ_E2E_CONTROL_DIR`. The production host and
launcher do not import it. Temporary control flags are removed after tests.
CI uploads the SDK report plus Playwright HTML, screenshots and traces on failure
under the `web-sdk-acceptance` artifact. Browser tests have no automatic retries;
a failure must be investigated instead of being hidden by a second attempt.


### Reviewing a project task

Select the change icon beside a file in Explorer to review its Agent edits
in the editor. Proposed files marked **+** stay off disk until you apply
the task. **Review all** shares the same decisions across files. Use
**Undo task** for an applied proposal or **Restore turn** for chat edits.
Both check for conflicting edits before writing.

Use **Accept** and **Reject** on individual changes, then **Preview selected**
to see the resulting file before saving. **Show diff** returns to the same
decisions. Stopping a partial selection check leaves the proposal in review.

**Stop task** keeps completed proposals and checks. **Resume task** (or
`task resume <project> <task-id>` in the workspace CLI) requires unchanged
project sources and keeps the original Agent, model, check settings and
remaining repair budget. Interrupted checks run again. An incomplete Agent
response is discarded and its turn is requested again, which may incur a
provider charge. Resuming issues a new task ID. No proposal is written until
you explicitly apply it.

### Local project workspace

Open **Project** in the editor header, then open or create a folder beneath
`FQ_AGENT_CWD`. Absolute paths inside that root and root-relative paths are
supported. The native Agent keeps its existing workspace and permission system.
The explorer opens `.py` and `.qasm` files in separate tabs; `.fqx` files are
imported read-only into Circuits. Recent outputs link to their recorded circuit.

Open existing TypeScript/TSX, JavaScript/JSX, CSS, HTML, Markdown, Rust, Go,
C or C++ files from the project tree, Quick Open or Git. Monaco provides
syntax highlighting, local find and undo. Use **⌘/Ctrl+S** to save the
current UTF-8 document (up to 2 MiB, measured in bytes). Only unsaved text
and tab metadata are cached in local browser storage, subject to the browser quota.
Drag tabs to reorder them or use the tab menu to move, pin or split files.
The workspace restores the split, its width, cursor and scroll position
when reopened in the same browser profile.

**Save all** (⌘/Ctrl+Shift+S) saves open project drafts across languages.
Each write checks the disk revision. A conflict stops the batch and leaves
earlier successful saves in place. Auto Save is off by default. Use the
command palette to enable it for this project. It saves edits after a
short pause. Restored drafts require an edit or an explicit save.
Clean tabs reload their contents from disk on activation. Reopening a dirty tab or
refreshing the window preserves its draft when storage is available.
If the disk and draft diverge, compare them and choose **Keep draft**
or **Use disk version**. Keeping a draft does not write it to disk.

These documents have separate revision-checked read and save routes.
They are not added to quantum run snapshots, Agent project context,
or project checkpoints. Use the same Explorer actions to create,
rename, move, copy, trash and restore text files. Undo checks disk
revisions before reversing a file operation. Editor mode and appearance
preferences apply across languages and split panes.

Each tab retains its draft and selected Python run. Closing a tab retains its
cached draft; reopening and refreshing restore it. **Save** and **Save all** write
with a disk revision check. Agent edits update clean tabs; dirty tabs retain their
local source and offer code review. Conflicting saves retain the browser draft.
Replaced disk versions are retained beside the database in `project-file-versions`.

Run Python freezes the active entry and saved Python/OpenQASM dependencies in a
fresh temporary directory. An unsaved entry is included; unsaved dependency tabs
must be saved first. Archives are collected only from this new run directory.
Circuits and Jobs show project, entry, snapshot hash and per-file hashes; later
edits do not rewrite historical results.

The Agent uses `project.inspect --project-id ID` and
`project.run --project-id ID --entry main.py --expected-hash HASH` through the
existing workbench bridge and idempotent request ledger. File edits use native
file tools, not a second Web Agent loop.

Existing Python and OpenQASM files support editing up to 2 MiB. Saving
a larger draft with **Save** switches to the text editor once it exceeds
32 KiB. After reducing a file to 32 KiB or less, save, close and reopen
it to return to the quantum editor. Compilation and project execution
still require each source to fit within 32 KiB. Run snapshots are
limited to 64 source files and 512 KiB in total. Hidden files, symlinks and dependency/build directories are
excluded; paths outside the configured root are rejected. It does not introduce
package installation or a persistent notebook kernel. Python retains the existing
execution permissions and limits; the frozen directory is not an OS sandbox.


Use the title bar to open your first project or switch between recent projects.
Choose **Open another project…** to browse from any local view. Canceling or
failing to open a folder leaves the current project and page in place. Select
the current project to return to its files without reopening it. Inside an open project, **Git** opens
source control and the trash icon opens **Deleted files**. The environment
selector includes **Remote development**. The environment panel starts collapsed and remembers the user's
choice. File status distinguishes Saved, Unsaved changes and incoming Agent edits.
Path and disconnect actions live in the file-actions menu, and execution metadata
remains available under Run details.

When project files have unsaved edits, the primary action becomes **Save & run**.
It saves those exact captured drafts with revision checks, then runs the entry
using its returned disk revision. Conflicts stop the operation and offer review;
files saved before a later failure remain saved and no execution is submitted.
New edits made while saving remain separate browser drafts. The lower-level
project API and native bridge still support explicit unsaved-entry snapshots.


Project tabs distinguish unsaved drafts (neutral dot) from unreviewed Agent edits
(blue review button). The review button activates that file and opens the existing
comparison; merely visiting a tab does not acknowledge a change. Accept/keep/undo
clear the notice through existing review decisions. Saved notices persist through
refresh, and reopening a previously reviewed tab does not reopen its dialog.

Python output presents saved experiments first with direct circuit/result actions
and explicit completion/partial-output status. Freshness checks include the active
entry, project dependency revisions, unsaved dependency tabs and added/removed
source files. A changed dependency marks an older result stale even if entry code
is identical. Unknown or other-file snapshots are identified separately; historical
results and editor drafts remain unchanged. Live runs show activity without a
fabricated percentage and respect reduced-motion preferences.


### Workspace continuity and keyboard navigation

In the local editor, press F12 or Command/Ctrl-click a symbol to look up its
definition. After jumping, use Control+Minus and Control+Shift+Minus on macOS
or Alt+Left and Alt+Right elsewhere to go back and forward. Navigation history
is limited to the current project and skips closed tabs.

For local completions, type a prefix or press Ctrl+Space. Suggestions include
earlier Python bindings and OpenQASM register names in the current file.
For indexed local Python projects, both editors complete module paths and
members, including top-level aliases and relative imports. Hover shows a
signature or a simple inferred type from annotations and literal expressions.
F12 follows resolved imports even when several files define the same name.
**Problems** links to missing exports in known project modules, including
unopened callers. Open drafts override the corresponding disk sources.
This static analysis does not execute Python, resolve installed packages or
provide full type checking. Dynamic exports can limit diagnostics.

F8 and Shift+F8 move between diagnostics in the active file. Ctrl/Command+period focuses an
available local fix on the current line. Press Enter to apply it to the draft.
Supported actions include removing an unused import or redundant f-string
prefix and inserting a missing Python block colon or final OpenQASM semicolon.
Review the change before saving, especially for imports with side effects.
Use **Editor tools → Checkpoints** to restore an earlier draft. Local fixes
do not send code to an Agent.

Each file remembers its caret/selection (including direction) and vertical and
horizontal scroll position. Tab switches, page navigation and reload restore
those views without focusing the editor over Agent chat. Offsets are clamped to
the current text; line numbers and highlighting follow the restored viewport.
Only bounded UI metadata is stored in `fq-editor-positions-v1` (96 recent files),
not another source snapshot. Storage denial falls back to in-memory recovery.
Folder folds are scoped to the project and bounded to 32 projects/128 folders;
search reveals matching paths without changing the saved folds. Library tab,
active file and open-file order are retained. Reopening an existing file does not
move its tab or replace an unsaved draft.

Use **Cmd/Ctrl+P** or the editor's Find file control for current-project filename
and path search. Arrow keys select and Enter opens Python, OpenQASM or read-only
experiment files through the same existing file API. Escape/outside click closes
the finder; other open dialogs retain their own keyboard interaction.
**Cmd/Ctrl+Enter**, while the code editor is focused, invokes its existing primary
action: Save & run for dirty Python projects, Run Python for saved Python, or
Compile for valid OpenQASM. Busy/error guards, revision checks and draft protection
are unchanged. Composition, extra modifiers and repeated keydowns do not submit
additional work. Chat input and dialogs do not acquire the run shortcut.


### Consistent IDE controls

Application chrome uses a shared original SVG stroke-icon set for search, undo,
file actions, focus, zoom, tree, download, copy and close. Circuit gate symbols
and family colors remain separate and unchanged. Toolbar utilities are quiet;
run/execute are the primary accent actions. Pressed controls, keyboard focus,
disabled controls and native running/submitting feedback share the same visual
rules. Motion preferences apply to activity icons; no percentage is invented.

Shared surfaces use restrained borders and flat controls. File/program selection,
dialogs, pane titles and secondary navigation use consistent emphasis without
changing panel resizing or source, runtime and artifact behavior. Visible action
labels omit decorative character glyphs; accessible names and keyboard shortcuts
identify the actual command. Circuit detail presets show selection until the
hierarchy is manually changed or its mode switches.

### Job history and studies

Use **Jobs** to inspect individual runs. Choose a source in the left sidebar.

- **Circuit jobs** shows simulator jobs and saved circuit results. Use **Review & rerun**
  to review the original source, shots and seed before submitting a new job.
- **Python** searches runs by name or ID and filters by status. Inspect the source
  snapshot and logs, open a saved circuit in Circuits, or view its recorded result.
- **Real QPU** shows QUAFU receipts. Select **Load accounts**, choose the saved
  account, then select **Load QUAFU history** to verify the account with QUAFU.
  Choose a receipt or enter an ID and select **Check status & results**.
  Changing accounts clears the previous selection and results.

**Experiments** opens **Studies** for research and comparison. Use **Queue** to
create or monitor a study. Selecting a round opens its linked Python run without
discarding an unfinished study form.

### Experiment comparison

**Jobs → Circuit jobs** offers **Compare experiments** for two saved `.fqx` results. The comparison
keeps both circuits, recorded counts, measurement/batch selection and provenance
in one view. Gate sequence differences include operands and parameters (bounded
to 200 operations); previews show up to 16 operations and six qubits. Counts use
a shared 0–100% scale, independent shot normalization and explicit key types.
Incompatible measurement layouts are displayed separately. Distribution distance
summarizes saved samples; it does not certify quantum-state fidelity or phase.

The selected pair survives refresh; swapping sides, opening the full circuit and
returning to a single result preserve editor drafts. Source/run/archive identity
is available within each side. Existing sidebar result selections leave compare
mode explicitly.

Agent experiment milestones use native workbench actions and actual Python run
status. Raw workbench actions remain available in a folded activity section.
For a live request that explicitly asks to compare and produces exactly two
saved results in that turn, Follow Agent opens comparison after the turn settles.
Historical replay, Follow Off, failed runs and incomplete collection never trigger
that automatic transition. Other cases offer **Compare results** for explicit
selection. Coalesced follow navigation avoids intermediate page flashes, and a
comparison stays open when later code/run notices arrive.

### Optional Codex and Claude Code backends

Run `pnpm web:install` after updating, then `pnpm web:build` and `pnpm web`.
The launcher searches absolute PATH directories for `codex` and `claude`.
Explicit executable paths take precedence. `pnpm web:doctor` reports discoveries
without starting either CLI. Models & providers lists runtime and login readiness.
If automatic startup fails, the workbench continues with DSH. For a fixed
external service port, set `FQ_EXTERNAL_AGENT_PORT` to a free port distinct
from the workbench and DSH ports. An occupied explicit port fails startup.
Direct `serve.py` callers still manage their own Agent services.

Selecting an Agent and clicking **Start new chat** opens a session
owned by that backend. The Providers form accepts separate saved connections
for DSH, Codex, and Claude Code. Saving a provider selects it and its first model
for new chats on that backend. Existing chats retain their original provider route.

- Codex requires a compatible `codex app-server` on PATH, or a binary selected
  by `FQ_CODEX_EXECUTABLE`. Its saved gateways must support OpenAI Responses.
  With no FlagQAI provider selected, it can use its existing native login.
- Claude requires a separately installed Claude Code executable. The optional
  Web dependency `@anthropic-ai/claude-agent-sdk` provides its server-side
  `core` export. The Web install excludes the bundled platform executables.
  Set `FQ_CLAUDE_SDK` to the entry point if installed apart from
  the workspace. `FQ_CLAUDE_EXECUTABLE` can select an existing CLI binary.
  Its gateways must support Anthropic Messages. Add the API key or gateway
  token in Providers. The service also recognizes existing API credentials in
  its environment when no FlagQAI provider has been selected.
- External provider settings are private local files. Set
  `FQ_EXTERNAL_PROVIDER_DIRECTORY` to keep them in a chosen directory outside
  the Agent workspace. The service never returns saved keys in API responses.
- Set `FQ_FLAGQUANTUM_MCP` to the installed FlagQuantum MCP executable when
  it is absent from PATH. Both external backends use the local MCP server.
- FlagQAI opens and resumes sessions created in this workbench. The external
  backends currently support text turns, tool approvals, and cancellation.
  The editor's automatic Agent-to-workbench actions and DSH provider/model
  controls require DSH.

The sidecar reuses the compiled CLI session projector and stores its history
and delivery metadata beside the workspace database. `FQ_AGENT_SESSION_VIEW`
can point to the compiled projector of an installed FlagQAI CLI.

### Shared CLI, Web, and Desktop service

The three clients use the same workspace API, Agent backend registry, saved
providers, and server-owned sessions. Run `pnpm workspace:serve` to supervise
the local service stack in the foreground. The CLI and macOS Desktop can also
start the stack on demand. The launcher reuses an existing matching service.

```sh
pnpm workspace:cli --backends
pnpm workspace:cli --backend codex
pnpm workspace:cli --backend claude --session SESSION_ID
pnpm workspace:desktop:build /absolute/path/to/FlagQAI.app
```

The CLI command wraps the installed FlagQAI CLI's `attach` frontend. It uses
the shared workspace directory. Pass `--resource RESOURCE_ID` to attach to
an already-open server session, or `--session SESSION_ID` to resume it when
the session has no live resource. The Agent history in Web and Desktop lists
sessions created by the CLI. UI drafts and preferences remain client-local.

## Research mode

With a connected DSH or Codex chat, select **Run → Research**. Set the maximum number of rounds, wall-clock minutes and estimated tokens. Send a single goal. For example, ask the Agent to compare independent readout flips at probabilities 0, 0.1, 0.2 and 0.5 on a three-qubit path using depth-one QAOA and a uniform control.

The local workspace service manages one active study across Web and Desktop. Closing the window leaves it running. Use the Research bar under the editor to select a study, pause after a round, resume, cancel or download the report. On a service restart, interrupted studies are marked paused for review. A running Agent turn may need to be requested again. Check Python history if submission was interrupted. Errors consume rounds. The final summary may use another Agent turn. The token estimate counts UTF-8 bytes divided by three for study prompts, instructions and final replies. It excludes prior context, hidden reasoning and provider overhead. Checks happen between turns and a reply can exceed the estimate. Use provider limits for strict spending control.

Research executes a restricted numerical Python subset on the selected Python runner. The runner must have FlagQuantum and PyTorch. The wrapper permits up to 10 qubits, 512 gates per circuit, 80 simulations and 80 emitted points per attempt. It checks the syntax tree and restricts calls. These checks do not provide OS-level process isolation. Use an isolated runner for untrusted workloads. Agent permissions remain those of the selected session. The Agent receives measurements and short failure diagnostics. The cut helper models independent classical readout flips after ideal simulation. Generated metrics and conclusions still require scientific review.

Choose **Workspace** from the command palette to see project files, the editor, the Agent and the Research bar. On narrow windows toggle the Agent to reveal the editor. In **Jobs → Python**, search by the eight-character study ID for saved Python runs. Reproduce is available for successful snapshots matching the current wrapper. Replays use the currently selected environment. The service stores the goal, supplied context, code, measurements and report data in the workspace studies database. The browser renders the HTML report from those records. The task picker lists the latest 100 studies.

## Review disk changes

Open a project or share a model, then select **Changes** in the activity bar. The service observes existing UTF-8 Python and OpenQASM files up to 32 KiB in the current project tree and the linked shared model. It compares the last reviewed version with disk, including edits from other programs. The first observed version is the baseline. New files start with their first observed contents. This view does not track deletions or renames.

Choose Accept or Reject for every changed block, then Apply choices. Accept file keeps the disk contents. Reject file writes the review base back to disk. Accept all and Reject all cover the pending files listed in the dialog. Concurrent changes invalidate the selection. A batch checks every revision before writing and attempts to revert completed writes on failure. Review is retrospective. External file tools can already have written the code before you open Changes.

Select a file and a previous snapshot from Version history to preview and restore it. The workspace database retains up to 40 recent distinct observed revisions per file plus the review base. Edits between polls can be missed. Unsaved drafts stay in the editor. Draft comparison and Undo in draft operate only on browser drafts. Live diff compares streamed Python previews with the current editor and is read-only.

## Synthesis chip profiles

Open Synthesis → Constraints → Target chip. Select a preset or import a UTF-8
JSON file up to 32 KiB. The profile library lives in this browser. Importing
an existing name replaces its library entry. The generated Python script also
includes the selected profile for reproducible runs.

```json
{
  "name": "Example linear device",
  "readout": [0.01, 0.02, 0.015],
  "edges": [[0, 1, 0.004], [1, 2, 0.006]]
}
```

Each readout index is a physical site. Supply 2–16 sites and a connected
graph. Each undirected edge appears once as [site, site, two-qubit error].
All rates are fractions from 0 to 1. The Pittsburgh preset averages the two
readout error directions and uses the snapshot CZ error for each edge.

Automatic placement evaluates the original numbering and up to one greedy
connected ordering per starting site. The script compiles each distinct
renumbered graph with FlagQuantum and minimizes the sum of one readout rate
per circuit wire and one link rate per two-qubit instruction. Ties favor fewer
two-qubit operations, then fewer total instructions. This heuristic excludes
single-qubit errors and correlations. It provides neither a probability nor a
global optimum guarantee. For the separate density-matrix simulation, choose
No chip selected and enable Noise model.

Mapping shows the circuit wire (W) to physical site (P) assignment from the
run log. Circuit files keep the SDK wire order. Keep the mapping alongside
the circuit when exporting. Explore compares automatic and original layouts
under both compiler objectives. No device job is submitted.

### Comparing devices

Select a target chip in Constraints. In Explore, check additional devices to
evaluate the same source under each profile. Each device gets four trials
(width and depth, each with automatic and fixed placement), or eight with
both gate bases enabled. Failed runs and incomplete placement records stay
out of the ranking. The default ranking minimizes error cost to four decimal
places, then routing SWAPs, width, depth, gates and two-qubit gates. Changing
the priority moves the selected metric to the front. The chart compares only
its two selected axes.

Cross-chip estimates assume comparable calibration data. A synthetic profile
is useful for testing the workflow. The chip score does not simulate a noisy
output distribution. Use the separate snapshot simulation for TVD.

Choose a baseline in the table and Compare on another row to inspect both
mappings and the two gate sequences. Blue links are used by the compiled
circuit. Amber highlights differences by wire number or instruction index.


### Automatic synthesis circuit collection

Explicit **Run Python** tasks observe successful calls to the installed SDK's
`flagquantum.synth.synthesize` (including its implementation-module export).
The task-local adapter immediately saves the returned product's checked execution
plan, then attaches the actual result when that product or its plan is passed to
`fq.run`. It never compiles a substitute circuit or executes a product again.
Original example source files are unchanged. Ordinary Python tasks do not import
the SDK merely to enable this observation.

The editor resource pane labels these archives **Auto-collected**, with **Circuit
only** or **Recorded result**. Successful explicit `fq.save` archives of the same
object take precedence when they retain the available result; otherwise the
automatic copy remains. Capture errors are separate from Python exit status.
Completed products remain inspectable after a later script exception, with the
failed execution origin retained. Cancellation or timeout does not promise a
complete archive. Capture is bounded to eight products, 16 MiB per archive and
32 MiB combined; existing archive/preview limits still apply.

This adapter currently applies to Python task execution, not independent Notebook
kernels or external Python processes. SDK calls bypassing these observed exports
are not claimed to be captured. Code/run hashes and project dependency snapshots
continue to determine whether a collected circuit belongs to the current source.

### Reading a completed Python run

Output presents a compact circuit/resource summary without changing the selected
result tab. **View circuit** opens the recorded version; **Back to code** returns
to the active draft and its reading position. Full archive/result actions remain
under **Files and recorded results**. Failed collection or previews reveal those
files, and retrying collection does not run the source again.

Logs retain their reading position and latest-output follow preference per run in
the current browser session, including after refresh. Existing compact output and
manually adjusted heights are unchanged. Synthesis/computation phase labels come
from actual observed SDK calls; a collection failure is explicitly distinguished
from Python execution failure.

### Local credentials

Open **Workspace settings → Credentials** to see available platforms. Choose a
preset or add custom fields, environment references and an optional HTTPS URL.
Saving does not connect to a provider, refresh tokens, submit jobs, or authorize
an Agent. Existing Harness and SSH settings are unchanged. A default account is
a preference within each platform and store.

- **System keychain** is the default. From the repository root, install
  `python -m pip install -r packages/quantum-workspace/credentials-requirements.txt`
  in the Python environment running the Web host, then restart it. A random
  AES-GCM key lives in macOS Keychain, Windows Credential Manager or Linux
  Secret Service. The encrypted accounts and templates live in a SQLite file
  next to the workspace database with suffix `.credentials`. Keep this path
  stable and private. A temporary workspace may discard this file. Both the file
  and the original OS key are required. Missing dependencies or a locked
  keychain can prevent access. No automatic fallback occurs.
- **This tab only** keeps records in memory until reload or navigation away.
- **Browser vault** opens the original password-based vault for this origin.
  The stores are independent. No records are migrated automatically.

The system service returns metadata and presence flags, never saved field
values. Do not put secrets in account names, field names, notes or endpoints.
To refer to an environment variable, leave the field value empty and enter its
variable name. Only the calling Python process resolves the reference.

For trusted, local terminal use, run from the repository root with the same
`FQ_DATABASE_PATH` as the Web host. The following optional helper lists
account names and platforms only.

```sh
PYTHONPATH=packages/quantum-workspace/local python -m flagqai_store
```

With the same module path, `flagqai_store.get("Lab", "token")` asks for
interactive confirmation for one field. Noninteractive requests are denied.
This prompt is a convenience within a trusted OS account, not an isolation
boundary against arbitrary code running as that user. No secrets are injected
into shell, Agent or remote processes. Use only trusted workspace hosts and
keep untrusted tools separate from this OS account.

#### Optional browser vault and encrypted exports

The browser stores an AES-GCM encrypted vault in IndexedDB for the current
origin, including its port. Web Crypto derives a key with PBKDF2-SHA256, a random
salt and 600,000 iterations. Closing settings, reloading or five minutes of
inactivity locks it. Only unlock in a trusted browser and workspace. Scripts
running on the same origin can access unlocked data. Clearing site storage or
losing the password can permanently remove access. Keep an independent backup.

For browser vault or tab records, **Export for Python** downloads one encrypted account. Choose
a separate password and download the Python reader from the same dialog. Keep
the file outside project folders. In a trusted interactive terminal with
`cryptography` installed, import the reader and enter the export password at
its prompt. Access only the fields your SDK needs.

```python
from flagqai_credentials import load_account

account = load_account("account.fqc")
token = account["values"]["token"]  # Replace with your field name.
```

The optional `account["environment"]` mapping is returned as data. Avoid printing
it or passing it wholesale to other processes. Removing a local record does not
revoke an issued token or delete previously downloaded files.

### QUAFU hardware execution

Install the optional dependencies into the Python environment **running the local
workspace host**, then restart the host. Use an environment without pyquafu,
which shares the same import name as quafu-sdk.

```sh
python -m pip install -r packages/quantum-workspace/quafu-requirements.txt
```

1. In **Credentials → System keychain**, add a QUAFU API Key. Use a literal
   secret beginning with `qf_` and leave the endpoint blank. A previous QUAFU
   Bearer record containing a valid API key in its token field also works.
   Browser vault, temporary and environment-only records cannot submit.
2. In **Editor**, open **Run setup → Real QPU** next to Run Python or Compile. Select
   superconducting hardware and QUAFU. Load accounts, choose one and check
   devices and quota. This contacts quafu.com.cn from the local host, even if
   simulator compute uses SSH. The queue and daily task limits are snapshots.
3. Select an online physical chip and 1,024–8,192 shots in steps of 1,024.
   Use the current OpenQASM 2.0 draft or paste a measured circuit (ASCII, up
   to 64 KiB). Only the standard qelib1.inc include is supported. Verify the
   actual source, public account ID and target. Both targets use the same circuit
   selector. Selecting a saved circuit preserves the editor draft.
   Hardware shot presets are independent. Changing the source invalidates the review.
4. **Review hardware job** obtains a one-use confirmation valid for three
   minutes. **Confirm submission** sends the displayed source, including
   comments, for server-side compilation and execution. Hardware use consumes
   quota and can cost money. The host rechecks the key, account, device and
   quota and disables SDK POST retries. If the outcome is unclear, check your
   QUAFU dashboard before submitting again.
5. Reconnect with the same account and choose a recent job or enter its ID.
   **Check status & results** retrieves a single-circuit result on demand.
   Download measurement counts as JSON with classical bit 0 on the right.
   The host keeps receipt metadata (owner ID, job ID, device, shots and source
   digest) in a local SQLite sidecar ending in `.quafu`. The **Jobs → Real QPU** list shows
   the latest 25 local receipts for the verified owner. The complete cloud
   history remains on QUAFU.

The Web acceptance tests mock remote requests. They never require a QUAFU key
or submit real jobs. Use the same dependencies for the backend test suite.

### GitHub accounts, routing, pushes and draft pull requests

Before opening a repository, choose a CLI login or PAT under **GitHub accounts**
beside **FlagQAI** in the Agent header to set the default for this browser origin. **Clear default account**
removes that preference. With a repository open, select an account, reopen the
menu and choose **Set @login as repository default** to keep it for that repository.
More specific branch, project, chat and PR rules still take precedence.
For a supported repository, the same button lets you choose the next PR account
while the Agent panel is open. The composer mirrors that selection. Closing the panel hides the switcher. Account management remains available in **Workspace settings → Credentials**.

Open a local project whose Git origin is a GitHub.com repository. The repository
and Git metadata must be inside the configured Agent workspace. In the Agent
composer, the GitHub switcher appears only for a recognized repository
on a committed branch. Choose an account for the next PR, or keep that
choice for this chat. A single available account is selected automatically
when no rule applies. Press Escape or click outside to dismiss the menu.
**Add or manage accounts** opens the credentials center at Source control.
**Check GitHub CLI accounts** runs
`gh auth status` for github.com on demand. It may contact GitHub. Alternatively,
save a **GitHub** account under **Credentials → System keychain** with the exact
GitHub login and a repository-scoped PAT. Only literal secret token fields in
matching, unexpired system records qualify. Use the minimum permissions needed
to read branches and create pull requests. SSH authenticates Git operations
separately and cannot identify the GitHub API user.

In **Credentials → System keychain → GitHub · Accounts and routing**, check
CLI logins once to reuse their references, set display aliases and verify the
API login. A PAT can be classic or fine-grained. Other hosting presets store
credentials only. The GitHub integration is limited to github.com.

Choose **List ssh-agent keys** to attach a loaded public key by SHA-256
fingerprint or add a separate SSH account. The service supports RSA, Ed25519
and ECDSA agent keys. It does not import private keys. **Verify SSH login**
uses the selected agent identity and checks the GitHub greeting. GitHub must
already be trusted in known_hosts. An SSH-only profile cannot call the API.

Add a rule like `github.com/flagos-ai/*` or `github.com/BAAI-*/**`. One
trailing wildcard is allowed on the owner. Exact repository names take
priority over wildcard repositories, then exact owners over owner prefixes,
then the longest prefix. Set project, organization and global defaults in
**Source control → GitHub**. Browser metadata includes references, fingerprints,
aliases and routing rules. Forgetting a reference does not log out of gh.
Use the actual GitHub login in chat, even when the profile has an alias.

The explicit login takes priority, followed by next PR, locally recorded PR
identity, chat, branch, project, repository, matching rule, organization and
GitHub.com default. Missing or ambiguous identities require
a choice. The globally active CLI login, commit author and platform default do
not determine the PR author. A binding stores an ID and login in this browser.
Next-PR bindings are tab-scoped and consumed on successful creation. Other
bindings persist in local storage for this origin. Clear bindings with **Unbind**.

In **Source control → GitHub**, the selected account can list recent PRs, workflow runs, issues and releases
and open them on GitHub. **Review push** checks the account before offering
a one-use confirmation for the current commit and same-named branch on
the GitHub.com origin. An attached SSH key selects SSH. Otherwise HTTPS
uses the selected gh account or PAT. Push uses an isolated temporary bare
repository without user URL rewrites, hooks or credential helpers. Use
your regular Git tooling for Git LFS or required pre-push hooks. There is
no force option, upstream change or automatic retry. Check the remote after
an interrupted push.

For example, type `/pr @alice Fix notebook layout` in the Agent composer to
open the inline review card without leaving chat. Short requests such as `open a PR as alice` also open it.
A title or an account in the draft does not publish anything. The local service
checks the authenticated GitHub user and published branch SHA twice, before
review and again on confirmation. Confirmation expires after three minutes.
The Web flow creates draft PRs only, from an already pushed branch in the same
repository. It never switches the active CLI account, edits Git configuration,
changes commit authors, pushes during PR creation, or retries uncertain writes. Check GitHub
before retrying after a connection loss.

Push review and PR creation require separate confirmations. Login hints for related
chat messages are advisory. Other Agent tools, terminals and manually invoked
Git commands keep their own permissions. Only use the loopback workspace with
trusted local processes and projects. No PAT or CLI token enters model context.
