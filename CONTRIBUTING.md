# Contributing to FlagQAI

FlagQAI currently focuses on the CLI, its Harness adapter, the local service,
and scientific and quantum workflows. The optional React quantum workbench is
source-only and separately built in `apps/web`; it is not included in the CLI
release artifact. Desktop remains outside this release's scope.

## Occam's razor

Choose the simplest design that fully serves the user's task. Ask what
would stop working if the proposed addition were left out. If there is no
concrete answer, leave it out.

- **Interaction.** Give each action one primary home. Reuse context instead
  of asking twice. Keep frequent actions direct and reveal advanced options
  when relevant. Keyboard shortcuts can invoke the same action.
- **Interface.** Prefer a clear label or state change to permanent explanatory
  text. For example, keep SSH in the environment chooser and show a restore
  control when a remote session is parked. Preserve brand recognition,
  accessible names, visible focus, actionable errors and necessary warnings.
- **Implementation.** Keep one authoritative owner for each piece of state.
  Reuse existing components and APIs where they fit. Add an abstraction,
  dependency or configuration option only for a demonstrated need.
- **Review.** Compare the affected workflow before and after the change.
  Check what users must see, decide and do. Remove redundant steps and
  obsolete code within scope. Preserve user data, consent, recovery paths
  and scientific correctness.

## Product design principles

Apply these principles alongside [Occam's razor](#occams-razor) when designing
and reviewing FlagQAI workflows, from a terminal command to the workbench.
Start with the user's task and follow it through completion or recovery.

### Dieter Rams · Ten principles of good design

“Less, but better” guides what we build and what we remove.

1. **Innovative.** Use a new capability when it solves a concrete problem.
2. **Useful.** Judge a feature by the task someone can complete with it.
3. **Aesthetic.** Use spacing, alignment and typography to make the work easy to scan.
4. **Understandable.** Make the current project, target and next action apparent.
5. **Unobtrusive.** Keep the user's code, circuit or results in focus.
6. **Honest.** Distinguish simulated and hardware results, estimates and measurements, and proposed and applied edits.
7. **Long-lasting.** Preserve familiar commands, saved work and reproducible workflows across releases.
8. **Thorough down to the last detail.** Check long paths, empty lists, focus after closing a view and interrupted runs.
9. **Environmentally responsible.** Reuse valid results and avoid needless polling, computation and model calls.
10. **As little design as possible.** Remove anything users can do without while preserving safety and accessibility.

Validate visual choices across languages and cultures. A convention familiar
to one audience may be confusing to another.

### Apple · Platform design principles

- **Purpose.** Every feature costs time and attention. Identify what users gain and what can be left out.
- **Agency.** Let people choose when to run, cancel, accept or undo work.
- **Responsibility.** Make permissions, data sharing, costs and irreversible consequences clear before commitment.
- **Familiarity.** Follow platform conventions for shortcuts, selection, navigation and dismissal.
- **Clarity.** Use precise verbs and show the state of the affected item where the user acts.
- **Craft.** Keep layout, focus and input behavior predictable across window sizes and input methods.
- **Delight.** Let a responsive workflow that remembers the user's place provide the reward. Avoid decoration that delays the task.

### Ben Shneiderman · Eight golden rules of interface design

1. **Strive for consistency.** Keep global navigation stable. Open peer destinations such as Experiments and Changes in the workspace.
2. **Seek universal usability.** Support keyboard access, assistive technology, localization and small displays. Offer shortcuts for frequent tasks.
3. **Offer informative feedback.** Acknowledge actions promptly and show progress for long jobs.
4. **Design sequences to yield closure.** End each task with a clear outcome and a reachable result or recovery action. Inline feedback often suffices.
5. **Prevent errors.** Validate inputs before starting a run and guard destructive actions.
6. **Permit easy reversal.** Support undo or restore where possible. Preserve drafts on cancellation.
7. **Keep users in control.** Avoid unexpected navigation and focus changes. Let users interrupt work when supported.
8. **Reduce short-term memory load.** Keep relevant context visible and carry selections forward within the task.

### Interaction review

Walk through the changed task with a keyboard as well as the usual input
method. Check what happens on success, failure, cancellation and return
where applicable. Verify that users can tell what changed, what was saved
and how to continue. Record the relevant observations in the pull request.

### Desktop application quality bar

Treat the workbench as a desktop application from the first interaction.
Apply the same standard to every reachable surface, including menus opened
from other menus, contextual tools, empty views, diagnostics and recovery.
Keep the current distribution boundary. A desktop build is a separate
release decision.

Review the entire affected workflow before submitting a change.

- **Visual craft.** Compare the resting, hover, focus, pressed, selected,
  disabled and busy states that apply. Use shared typography, icons, spacing,
  colors and motion. Check baselines, hit targets, scrollbars and clipping.
  Keep global controls and both brand marks stable across destinations.
- **Window behavior.** Resize continuously from a wide workspace to a narrow
  split and a short window. Dock and reopen panels. Keep the active tab,
  primary action and dismissal controls reachable. Check long filenames,
  translated labels and real content at normal and enlarged text sizes.
- **Input and accessibility.** Complete the task by pointer and keyboard.
  Verify focus order, shortcuts, selection, clipboard behavior, IME composition
  and focus return. Check meaningful accessible names and state announcements.
  Preserve distinctions in light, dark and high-contrast modes. Respect
  reduced motion and never rely on color alone.
- **Feedback and performance.** Exercise cold start, slow responses, long
  transcripts or large projects as applicable. Typing, scrolling and resizing
  should stay responsive. Avoid layout jumps, stale results, duplicate notices
  and background work after a task ends. Measure regressions on a repeatable
  workload and record the environment.
- **Continuity and trust.** Switch projects, interrupt a request and reopen
  the workspace. Verify drafts, selection, scroll position, layout and run
  identity. Distinguish a missing resource from a temporary disconnect.
  Recovery must never silently resend a message, rerun code, change the
  execution target or grant additional access.

For visible changes, inspect the rendered result at desktop and constrained
sizes, including English and Chinese where text changes. Record the relevant
states, checks and remaining gaps in the PR. Add a focused regression test
for reproducible interaction defects. Treat lost work, unintended actions,
inaccessible controls and visible clipping in the changed flow as defects
to fix before handoff.

Before shipping a native desktop build, verify on each supported OS with
the installed application. Exercise system menus and shortcuts, file pickers
and permissions, window focus, multiple displays and scale changes, assistive
technology, sleep and resume, offline startup, updates and crash recovery.
Browser emulation alone cannot establish native behavior.

## Development

Use Node.js 24+ and pnpm 11.26.0. From the repository root:

```sh
pnpm --dir apps/cli install --frozen-lockfile
pnpm --dir apps/cli run compile
pnpm --dir apps/cli run tui
```

See the [README](README.md) for installed-package setup and provider
configuration. Use a `feat/` branch and write new code, documentation, issues,
and pull requests in English. Keep credentials and local experiment output
out of commits.

## Verify a change

Run the focused checks for the behavior you change. The staged package check
is required when changing source, packaging, dependencies, or bundled material:

```sh
pnpm --dir apps/cli run verify:package
node apps/cli/scripts/verify-guide.mjs
```

For broad CLI changes, run the build regression suite:

```sh
pnpm --dir apps/cli run verify:build
```

For installation or runtime changes, also run isolated installed-package
acceptance with the scripted model:

```sh
node apps/cli/scripts/verify-quantum-task.mjs --clean-install --interactions
```

This acceptance downloads dependencies and uses temporary local state. It
does not require a paid model request. Real-provider tests must be explicitly
authorized and must not use credentials from unrelated profiles.

The installed guide is generated from `apps/cli/docs/`. After editing a
bundled chapter or its link renderer, regenerate and verify it:

```sh
node apps/cli/scripts/build-guide.mjs
node apps/cli/scripts/verify-guide.mjs
```

## Pull requests

Describe the problem, resulting behavior, exact verification performed, and
known limitations. For scientific changes, state the model or Hamiltonian,
units, reference result, and acceptance tolerance where relevant. Distinguish
a scripted fixture from a live model run and local simulation from hardware.

Harness remains authoritative for agent execution, sessions, tools,
permissions, and persistence. Changes must preserve this boundary. Retain
upstream copyright notices and record the origin, version, and license of
new dependencies, copied code, test data, and artwork. A license at the
repository root does not establish rights to imported material.

See the [release checklist](docs/releases/CLI_FIRST_RELEASE.md) and
[readiness report](docs/releases/OPEN_SOURCE_READINESS.md) before preparing a
public source export. Report suspected vulnerabilities using
[SECURITY.md](SECURITY.md).
