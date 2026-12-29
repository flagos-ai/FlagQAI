# Repository work rules

Keep the first release centered on the native CLI. Do not add Web or Desktop
implementations to this repository without an explicit product decision.
DeepSeek Harness remains authoritative for Agent execution, sessions, tools,
permissions and persistence; the CLI and local service are adapters and clients.

Apply [Occam's razor](CONTRIBUTING.md#occams-razor) to every product and
engineering change. Before adding a control, step, option, abstraction,
dependency or source of state, identify the concrete need and check whether
removing, reusing or extending something already solves it. If the addition
is necessary, explain why in the change summary. Verify the affected workflow,
including accessibility, recovery and permission boundaries.

For user-facing changes, apply the [FlagQAI product design principles](CONTRIBUTING.md#product-design-principles)
adapted from Dieter Rams, Apple and Ben Shneiderman. Follow the
[interaction review](CONTRIBUTING.md#interaction-review) before handoff. Apply the [desktop application quality bar](CONTRIBUTING.md#desktop-application-quality-bar)
to every workbench change, including secondary surfaces and failure states.
Report what was verified in the browser and what still needs native testing.

Preserve the imported dsh-TUI and dsh-std copyright and license notices. Do
not import portrait/animation assets until redistribution rights are verified.
Never commit credentials, generated `apps/cli/lib`, package archives or installed
dependencies. Use English for new code, docs, issues and PRs. Keep commits on
`feat/` branches authored and committed as FlagQuantum
<liuwei.chem.phys@gmail.com>.

After source edits, run focused tests, the staged package verification and a
clean installed-package acceptance when relevant. Do not publish npm packages,
change repository visibility or make paid model calls as part of verification.
