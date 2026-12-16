# Compute node registry

The loopback workspace service owns node selection. A node ID identifies a saved
profile on that service, independent of its editable display name. The reserved
ID `local` means the machine hosting the service. A null active ID indicates
that the initial SSH target has not been configured.

- GET `/api/compute-environment/nodes` returns `nodes` (id, name, config),
  `active_node`, `node_revision`, and the current execution config and revision.
- POST to the same endpoint with `action` set to `save`, the observed
  `node_revision`, `name`, and `config`. Supply `node_id` for an edit or omit
  it to allocate a new ID. The response includes `selected_node`. To remove
  an inactive SSH profile send `action` set to `delete`, its ID and node revision.
- POST the exact config to `/api/compute-environment/check`. Then POST
  `config`, `check_id`, `expected_revision`, `node_revision`, `name` and
  `node_id` to `/api/compute-environment/activate`. Omit the ID for a new
  profile. A successful activation saves and selects the profile atomically.
  Reload the registry after a revision conflict. Checks expire after ten minutes.

The registry and execution revisions are separate. Saving inactive profiles
does not invalidate execution capabilities. Queued jobs keep their original
runtime. Do not attach the registry to job provenance or exports.

SSH uses non-interactive authentication on the service machine. Configure host trust
and authentication there. Only the identity file path belongs in settings.
An explicit port overrides the SSH config alias port. A successful check verifies
a Python process, circuit execution and archive round trip at that time. Local macOS isolation does not apply to remote runs.

## Remote workspace terminal

Open a folder on a saved SSH node, then click Terminal in the file editor.
The service host needs POSIX PTY support and OpenSSH. The node needs a working
Python 3 interpreter and an interactive shell. Each tab opens an independent shell in the selected folder.

On POSIX hosts, the service uses an OpenSSH control socket in a private
directory per service and a distinct socket per saved node and configuration.
SSH stays connected while idle. Closing the workspace or switching to local
editing retains the shared connection. Use **Disconnect SSH** in the toolbar
or select the connected node in **Open remote folder** to disconnect after
a reload. Confirming disconnect ends all workspace sessions, shells and
on-node agents for that node on this workbench service. Save drafts in
other tabs first. It does not change the selected compute environment.
Each request starts a fresh worker and sends one newline-terminated JSON record.
Ordinary terminals can borrow an existing transport. They can also connect
independently if the network drops. A normal service shutdown closes its masters. On-node agents with local model forwarding use separate
SSH connections. The service never retries a save or command automatically.

Commands run with the SSH user's normal
permissions and can access locations outside the project. Saving a file and
running a command are separate operations.

Use Conda at an empty shell prompt to insert a command. For example, choose
`conda activate`, type an environment name, and press Enter. The remote
shell needs Conda initialization. Other tabs, Agent, and the default Python
runner retain their own environments.

The browser streams output using a POST to `/api/remote-terminal` with
`action=start`, the file session ID, rows and cols. The response header
`X-Terminal-Id` identifies the tab for input, resize and close requests.
Every control request includes the file session and terminal ID. Terminal
output consists of newline-separated JSON records with base64 output, idle
heartbeats or an exit code. The workspace supports three simultaneous tabs
per file session and twelve per local service.

Collapsing the panel keeps shells running. Closing a tab or workspace, page
reloads, disconnections and service restarts can terminate foreground jobs.
Use a scheduler or a remote multiplexer such as tmux for long-running work.
There is no automatic reconnection or command replay.

## Agent chat over SSH

Open a remote folder, then use the Agent panel marked **SSH** or click
**Ask Agent** in the editor. Select DSH or Codex and a model configured on
the local machine. This workflow does not require either CLI on the node.
Chat history and drafts are kept separately for each SSH project in the
current browser tab. Local chat remains separate.

The Agent can list, search and read project files without individual
confirmation. Use a dedicated project directory. The selected model receives
file names, requested file contents and command output. Check proposed diffs
and commands before approving them. Writes check revisions per file and
are not transactional across files. Commands run with the SSH user's
permissions, starting at the project root. They can affect other directories
and have a 120-second limit. Review command arguments for sensitive data.

## On-node Agent

Open an SSH folder and choose **On-node Agent** in the terminal bar. Check the
host, directory and privilege warning before selecting DSH or Codex. This starts
an interactive CLI under the SSH account in the opened folder. The folder is
the initial working directory, not an access boundary. Only open trusted
projects. CLI permissions and file access belong to the node.

The model source beside each launch button defaults to **Node configuration**.
For a local provider, select **Local · provider / model** before starting the
CLI. This authorizes the node to spend on that model while the tab is open.
Use only a trusted SSH account and host. Prompts and context from the node
pass through the workstation to the configured provider. Collapse keeps
the connection alive. Close the tab to revoke access. Start a new tab after
changing models or rotating a key.

The local service needs Node.js, a saved HTTPS provider with an API key, and
SSH reverse forwarding to a local Unix socket. The DSH launcher must accept
a FlagQAI profile patch. Codex uses the Responses API. Chat Completions and
Anthropic Messages are also supported for DSH. The relay accepts one model
and one inference path. It never forwards arbitrary destinations, request
headers, provider error bodies or redirects. Provider API keys are read
on the local machine. A per-tab random access token travels over the SSH
terminal into the CLI environment. Treat it as sensitive while the tab is
open. The DSH overlay contains a loopback URL and variable name only.
Remote login sessions, chat history and files can persist on the node.
Closing the terminal stops the local relay. It cannot cancel charges for
requests already accepted by the provider.

The server accepts only `dsh` and `codex` as launch targets. Provide an
executable launcher of that name in `~/.local/share/flagqai/agents/bin`,
`~/.local/bin` or an absolute directory on the non-interactive SSH PATH.
A managed DSH launcher should start an installed terminal profile, e.g.
`dsh --profile flagqai`. A bare profile-based DSH distribution requires
a wrapper. The project directory is rechecked before launch. Each CLI
occupies a terminal tab and shares its lifetime and limits.

Collapse the active Agent terminal to check the current file for changes.
An unsaved divergent draft is kept and blocks saving until the conflict is
resolved. Refresh the file tree for newly created files. For explicit
per-file approval using a local model instead, open a saved file and use
**Ask Agent** followed by **File review**.
