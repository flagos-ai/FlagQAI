# FlagQAI

English · [简体中文](README.zh-CN.md)

**An AI-assisted quantum development workspace for the browser and terminal.**

Write a Bell circuit in Python, inspect its gates, then compare the measured
outcomes with the distribution you expected. FlagQAI keeps the source,
circuit and result connected so you can trace a surprising result back to the
code that produced it. For supported functions, you can also [derive a
circuit from a high-level specification](#from-intent-to-circuit) without
writing individual gates.

[Start the Web workbench](#start-the-web-workbench) · [Install the CLI](#quick-start) · [Web guide](apps/web/README.md) · [CLI guide](apps/cli/README.md)

![FlagQAI Editor with the Python Bell pair example and a completed local run](docs/images/workbench/editor.png)

## Start the Web workbench

Use Node.js 24+, pnpm 11.26.0 and Python 3.9+ from the repository root.
The Web app runs from source. The CLI tarball contains only the terminal distribution.
You can open the editor without model credentials.

```sh
pnpm web:install
pnpm web:build
pnpm web:doctor --no-agent
pnpm web --no-agent
```

Open [localhost on port 4187](http://127.0.0.1:4187). To run the examples,
use a Python environment with [FlagQuantum](https://github.com/flagos-ai/FlagQuantum),
PyTorch and support for reading and writing `.fqx` archives. Activate that
environment, stop the previous launcher and run the following in a POSIX shell.

```sh
export FQ_COMPUTE_TRANSPORT=local
export FQ_LOCAL_PYTHON="$(command -v python3)"
export FQ_EXPERIMENT_PYTHON="$FQ_LOCAL_PYTHON"
pnpm web:doctor --no-agent
pnpm web --no-agent
```

Check that both local compute and the archive reader report ready. For a remote
interpreter, follow the [SSH setup](apps/web/README.md#build-and-run-locally).

## Run a Bell pair

1. In **Editor**, open the default **Python Bell pair** example and choose
   **Run Python**. The script saves the circuit and result to `bell.fqx`.
   The same toolbar offers OpenQASM compilation and a Notebook with a shared
   Python kernel.
2. Choose **View circuit**. In **Circuits**, look for a Hadamard on the first
   qubit followed by a controlled X on the second. Open **Run setup**, choose
   **Simulator**, set 2,048 shots and choose **Run simulation**.
3. In **Jobs**, check the measurement distribution. An ideal Bell pair gives
   `00` and `11` with equal probability. The observed counts vary with sampling.
   **Review & rerun** restores the circuit, shots and seed for review.

| Circuits · Inspect gates and configure a run | Jobs · Check the distribution and revisit the source |
| --- | --- |
| [![Two-qubit Bell circuit with simulator settings](docs/images/workbench/circuits.png)](docs/images/workbench/circuits.png) | [![Bell simulation with 2,048 shots and two observed states](docs/images/workbench/jobs.png)](docs/images/workbench/jobs.png) |

## From intent to circuit

**Available today.** In the Web workbench, express a supported computation as
a Python function and specify constraints. FlagQAI passes both to FlagQuantum,
which synthesizes a circuit and reports its resource use.

For example, suppose you want to compute `x² + y` with a one-bit unsigned
`x` and a two-bit unsigned `y`. The chip has linear connectivity and you want
to minimize qubit use within a budget of 16 qubits. Open **Synthesis → Programs → Polynomial**.
In **Constraints**, choose **Minimize width** and **Linear chain**, set
**Max qubits** to 16, then choose **Synthesize circuit**.
Here is the equivalent core SDK example.

```python
from flagquantum import synth

def main(x: int, y: int) -> int:
    square = x * x
    return square + y

program = synth.synthesize(
    main,
    inputs={"x": synth.UInt(1), "y": synth.UInt(2)},
    input_state=synth.InputState.uniform(),
    objective="width",
    topology="line",
    max_qubits=16,
)
print(program.report["resources"])
```

With FlagQuantum 0.4.0, one local run reported 9 qubits and a depth of 74.
These are measurements of the generated circuit for this configuration.
They do not establish optimality or prove that the circuit implements every
requirement. Use **Circuit** to inspect the gates and **Explore** to compare
candidate plans.

**Still in development.** An Agent can help draft the function. Turning an
arbitrary natural-language goal into a precise specification, choosing an
algorithm and verifying the circuit against the original goal remain open
steps in the [roadmap](#roadmap).

### Explore a synthesis recipe

In **Synthesis → Programs**, choose **Fourier transform**. Open **Concept** and
move the input slider to see how the phases change. Inspect the generated
script before running it. You can also enter Synthesis from your current
editor source. Advanced chip layouts and gate-to-source links depend on the
[Studio SDK](packages/quantum-workspace/studio-sdk/README.md).

![Fourier transform concept view with the input slider and phase plot](docs/images/workbench/synthesis.png)

Use **Experiments** to set a research goal and follow study rounds.
Use **Jobs** for individual circuit, Python and hardware runs.

## Agents, projects and credentials

- **Agents.** To add Agent services, run `pnpm cli:install`, `pnpm cli:build`
  and `node apps/cli/bin/flagqai.js setup` once, then start with `pnpm web`.
  DeepSeek Harness (DSH) is the default. The launcher discovers installed
  Codex and Claude Code executables. Use `pnpm web --no-external-agent` for
  DSH alone. Configure provider access before sending prompts. Charges may apply.
- **Projects.** Choose **Project → Open project**. The browser remembers drafts,
  selected circuits and Agent conversations per local project. Save files to
  persist changes on disk. Switching projects leaves running Agent tasks active.
- **GitHub.** Open the account menu next to **FlagQAI** in the Agent panel.
  Reuse a GitHub CLI login or add a PAT. A project default can be overridden
  with `/pr @alice Fix layout`. Review the account, repository and branches
  before confirming. This leaves the global `gh` login and Git author unchanged.
- **Credentials.** Open **Workspace settings → Credentials** for platform
  accounts or custom entries. The [Web guide](apps/web/README.md#local-credentials) covers
  system keychain dependencies, temporary storage and browser vault recovery limits.

### QUAFU hardware execution

The Web workbench supports a separate **Run setup → Real QPU** flow.
Follow the [QUAFU setup and confirmation steps](apps/web/README.md#quafu-hardware-execution)
before submitting. Check the account, device, source and quota. Confirmation
sends the source, including comments, to the provider and may incur charges.
If the outcome is unclear, check the provider dashboard before trying again.
CI uses simulated QUAFU responses. Live hardware execution remains unverified.

## Quick start

Build the standalone terminal CLI from the repository root.

### Requirements

- Node.js **24+** and npm for the recommended development setup. Node.js
  22.19 or later is also accepted.
- pnpm **11.26.0** to build from source.
- [uv](https://docs.astral.sh/uv/getting-started/installation/) for initial
  FlagQuantum MCP setup. Its managed launcher uses Python 3.12.
- A supported model provider or compatible API gateway, with credentials and a
  model ID.

The quantum runtime runs on your computer. Initial setup may download Python and
substantial dependencies, including PyTorch. Allow time and disk space for it.
The optional scientific-record helper requires Python 3.9+ and uses only the
Python standard library.

### Build and install

The `@flagqai/cli` npm package is **not published**. Build a local tarball from
source:

```sh
pnpm --dir apps/cli install --frozen-lockfile
pnpm --dir apps/cli run compile
pnpm --dir apps/cli run verify:package
node apps/cli/scripts/pack-flagqai.mjs --out ./dist
```

The packer prints the generated tarball path. For the current `0.1.0` package:

```sh
npm install -g ./dist/flagqai-cli-0.1.0.tgz --omit=peer
flagqai setup
flagqai doctor
flagqai
```

`flagqai setup` installs the pinned Harness runtime, the FlagQuantum MCP, and
the CLI profile under a managed runtime directory. Normal startup runs that
installed MCP directly rather than resolving it through `uvx`. The first setup
may take several minutes. No global Harness installation is required.

Inside FlagQAI, open `/provider` to configure an official provider or a custom
gateway, then `/model` to select the route. Credentials are saved through the
Harness credential store.

### Plain coding without the quantum runtime

```sh
FLAGQAI_ENABLE_FLAGQUANTUM_MCP=0 flagqai
```

## Try a quantum calculation

Start FlagQAI in your workspace and ask:

> Create a two-qubit Bell state with H(0) and CX(0,1). Use FlagQuantum to obtain
> exact probabilities, export OpenQASM 3, and save the results in this workspace.

Expected probabilities are approximately `[0.5, 0, 0, 0.5]` in computational
basis order. This is local classical simulation. When assessing the result,
read the recorded tool activity rather than the final sentence of a reply.

## CLI and scientific evidence

The CLI reports three separate kinds of evidence.

| Layer | What it means |
| --- | --- |
| **Readiness** | The runtime and tools are installed and reachable. `flagqai doctor` and the startup preflight check this. |
| **Execution** | A tool call actually happened. This is read back from backend session events, not inferred from a successful exit code. |
| **Validation** | An independent numerical check passed. This is a separate computation, not a restatement of the tool's own report. |

A passing startup check does not mean a calculation is correct. A tool that
returned does not mean a scientific conclusion holds. The code records this
distinction in its own types: `scientificResultValidated` reports `null`
rather than a verdict it did not compute, and the evidence records name the
exact capability and validator that ran.

FlagQAI does not issue a general scientific-validity verdict, and no part of
this release is designed to produce one.

## Relationship to FlagQuantum

[FlagQuantum](https://github.com/flagos-ai/FlagQuantum) is the separate
Python/PyTorch quantum-computing framework. The Web workbench uses a configured local or
remote Python environment. The native CLI uses a pinned MCP integration.
DeepSeek Harness manages the default Agent loop, tools, permissions and durable
sessions.

`flagqai setup` installs the pinned `flagquantum-mcp-server==0.3.2` distribution
under managed Python 3.12. It does not clone FlagQuantum or track its `main`
branch. Framework features and backend validation in FlagQuantum do not
become FlagQAI capabilities automatically: exposure, compatibility and
end-to-end evidence must be verified for the pinned integration. See the
[repository ownership and integration boundary](docs/ARCHITECTURE.md#relationship-to-flagquantum).

## What you can do today

The table covers the native CLI and its pinned integration.

| Area | Available now |
| --- | --- |
| Scientific coding | Use the agent's coding and shell tools to develop and run local calculation scripts, inspect files, and iterate on experiments. Scientific libraries must be installed in your environment. |
| Quantum simulation | Use FlagQuantum MCP to simulate supported circuits locally, and export them as OpenQASM 3. |
| OpenQASM import | Turn OpenQASM text back into FlagQuantum IR with `import_openqasm_tool`, so exported text can be compiled, routed or simulated without being rebuilt. It reads the canonical subset FlagQuantum writes and refuses foreign text rather than approximating it. |
| Semantic analysis | Inspect gates, layers and parameters with `analyze_circuit_tool`, `describe_layers_tool` and `inspect_parameters_tool`; bind symbolic parameters before execution. |
| Compilation and optimization | Run target-independent compilation and optimization through `compile_circuit_tool` and `optimize_circuit_tool`. |
| Hardware mapping | Route a circuit onto line, ring, grid or a custom coupling map with `route_circuit_tool`, and compare the cost of several topologies with `compare_topologies_tool`. SWAP overhead is reported as `instruction_delta` rather than hidden. |
| Variational training | Run the supported two-qubit VQE training route for an explicitly supplied reduced Hamiltonian, with a fixed `two_qubit_single_excitation` ansatz. |
| Experiment records | Use the bundled Python helper to record metrics, checkpoints, caller-defined thresholds, environment metadata, and SHA-256 artifact manifests. |
| Execution evidence | Read observed FlagQuantum tool calls and backend session telemetry through the local service and SDK, including a narrow numerical check for the supported two-qubit VQE contract. |
| Persistent workflows | Create and resume sessions, review tool activity, answer permission requests, and cancel work. |

The pinned `flagquantum-mcp-server==0.3.2` exposes these through 27 MCP tools.
The CLI's **startup preflight verifies a narrower set**: circuit simulation,
the two-qubit trainer, and the six research-capability tools used by the
molecular route. OpenQASM emission and import are exercised by the installed
acceptance script, not by the preflight. Every other tool is callable by the
agent but is covered by neither, so its results rest on the evidence you read
from the session.

## Record a scientific run

The bundled Python helper works directly from your own scripts, with no model
request. Save this as `integrate.py`:

```python
import math
from flagqai_science import start_run

run = start_run(
    {"task_id": "sin-integral", "description": "Integrate sin(x) on [0, pi]"},
    "./results",
)

# Composite trapezoidal rule; the analytical integral is 2.
steps = 10_000
dx = math.pi / steps
estimate = dx * (
    0.5 * (math.sin(0.0) + math.sin(math.pi))
    + math.fsum(math.sin(i * dx) for i in range(1, steps))
)
error = abs(estimate - 2.0)
tolerance = 1e-6

run.log_metric("integral", estimate, step=0)
run.record_validation("absolute_error", error, tolerance)
run.save_checkpoint({"steps": steps, "estimate": estimate})
run.finish("passed" if error <= tolerance else "failed")
print(f"integral={estimate:.10f}, absolute_error={error:.3e}")
```

Run it with the installed helper:

```sh
PYTHONPATH="$(flagqai science --pythonpath)" python3 integrate.py
```

The helper writes a run directory containing `result.json`,
`benchmark_meta.json`, checkpoints, and a SHA-256 `manifest.json`. It records
the measurements, thresholds, and status your script supplies; it does not
judge whether the science is right.

## Local service and SDK

Run the same agent runtime behind a local HTTP/SSE service:

```sh
flagqai serve --port 4096
```

Attach from another terminal:

```sh
flagqai attach http://127.0.0.1:4096 --cwd /path/to/workspace
```

The service supports session creation and resumption, messages, live events,
permission responses, and cancellation, and binds to loopback by default.
The in-repository [SDK](packages/sdk/README.md) exposes
`client.flagQuantumEvidence(resourceId)` for observed quantum tool activity and
`client.scienceTelemetry(resourceId)` for backend-owned session telemetry.

## Architecture

```text
Web workbench --> Workspace host --> Local Python / SSH / QUAFU

Terminal CLI / attached terminal
              |
      Harness adapter / local service
              |
       DeepSeek Harness
         |          |
    Coding tools    FlagQuantum MCP
                         |
                Local quantum computation

Python calculation scripts --> Scientific run records and manifests
```

Harness owns agent execution, tools, approvals, and durable session state.
FlagQAI provides the terminal experience, service interfaces, the
scientific-record helper, and the quantum integration.

## Known boundaries

These are limits of the current release, not of the product direction.

**Quantum scope.** The routes the startup preflight verifies are
`simulate_circuit_tool`, `train_parameters_tool`, and the six
research-capability tools, pinned at `flagquantum-mcp-server==0.3.2`. The
variational route is bounded to two qubits with a fixed ansatz and an
explicitly supplied reduced Hamiltonian. It is not an end-to-end molecular
electronic-structure workflow, and it does not scale to chemically relevant
system sizes.

**Synthesis.** The Web workbench supports [high-level function synthesis](#from-intent-to-circuit),
including the polynomial example, GHZ state preparation and the quantum Fourier
transform. The pinned CLI MCP compiles, optimizes and routes supplied circuits.
Its routing tool reports SWAP overhead as `instruction_delta`.

**Hardware.** CLI calculations above use local simulation and synthetic
coupling maps. The [Web hardware workflow](#quafu-hardware-execution) has
separate dependencies and requires explicit confirmation.

**Platforms and hosted CI.** The source candidate merged by
[PR #1](https://github.com/flagos-ai/FlagQAI/pull/1) passed the hosted Ubuntu
Node 22/24, macOS Node 24 and Windows Node 24 jobs. Clean installed CLI,
provider configuration, draft editing, a local scripted Agent turn and normal
exit were verified on Linux x64 Node 22, macOS arm64 Node 24 and Windows x64
Node 24. Ubuntu Node 24 runs source/package checks without that installed PTY
path. The [acceptance status](docs/releases/ACCEPTANCE_STATUS.md) pins the
commit, job links, package hashes and per-platform scientific coverage.
Linux arm64 has separate [historical source-build acceptance](docs/releases/LINUX_ARM64_ACCEPTANCE.md),
including its pin-specific compiler requirement; it is outside that hosted matrix.

Windows functional acceptance does not establish sandbox confinement. Its
current configuration still uses `danger-full-access` with approval `never`.
The hosted passes use local scripted model endpoints and do not verify live
model providers, QPUs or every FlagQuantum backend.

**Publication.** The npm package sets `"private": true` and is intentionally
unpublishable. Removing that flag is a separate, reviewed release decision.

## Roadmap

Current development priorities include the following work.

1. Generalize beyond the two-qubit fixed-ansatz route: ansatz families,
   fermion-to-qubit mappings, and error mitigation, reusing established public
   implementations rather than reimplementing them.
2. Extend function-based synthesis to natural-language goals. Translate intent
   into a reviewable specification, select an algorithm or ansatz and make
   approximation-error budgets explicit.
3. Close the loop from model-proposed circuit to deterministic acceptance:
   structural checks, comparison against analytic references, and recorded
   evidence for each step.
4. Verify the QUAFU submission and result workflow on live hardware and
   record the device, calibration context and measurement evidence.
5. Maintain the hosted acceptance matrix and separately verify the Windows
   permission/confinement policy before changing its support claims.

These are development directions, not available features.

## Development and documentation

- [Web workbench](apps/web/README.md) and [workspace architecture](docs/architecture/QUANTUM_WORKSPACE_WEB.md)
- [CLI guide](apps/cli/README.md): configuration, commands, quantum preflight,
  and installed-package checks.
- [Architecture](docs/ARCHITECTURE.md): component responsibilities and runtime
  boundaries.
- [Local service](packages/server/README.md),
  [protocol](packages/protocol/README.md), and
  [SDK](packages/sdk/README.md): integration contracts.
- [Acceptance status](docs/releases/ACCEPTANCE_STATUS.md): exact hosted evidence,
  publication state, platform coverage and remaining limits.
- [Release checklist](docs/releases/CLI_FIRST_RELEASE.md): source review,
  dependency review, and platform acceptance.

To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities
through the process in [SECURITY.md](SECURITY.md). Outstanding release gates are
tracked in the
[open-source readiness report](docs/releases/OPEN_SOURCE_READINESS.md).

## License and acknowledgments

FlagQAI-authored additions use [Apache-2.0](LICENSE), except where a file or
package carries another notice. The terminal implementation derives from
dsh-TUI v0.14.0 and retains its MIT notices. Bundled dsh-std and other
third-party components retain their respective licenses and attribution.

See [third-party notices](THIRD_PARTY_NOTICES.md),
[CLI distribution notices](apps/cli/OPEN_SOURCE_NOTICES.md), and
[upstream provenance](apps/cli/UPSTREAM.md) for details. The repository-level
license does not replace the licenses of imported components.
