# Workbench interaction audit

Baseline commit `d547d8e`. The review followed Editor → Synthesis → Circuits → Jobs, opened Experiments, then docked Agent. Checks used Chromium with an English workspace and the default Python draft. Widths are CSS pixels.

| Priority | Surface | Observed issue | Acceptance check |
| --- | --- | --- | --- |
| P0 | Global header | The command palette moved 34 px at 1440, 32 px at 1024 and 76 px at 800 when editor controls disappeared. | The command button keeps its position and size at each viewport as pages change and Agent opens. Hidden panel controls are unavailable to keyboard users. |
| P0 | Synthesis | At 720 an empty explorer and divider consumed 211 px. The last action wrapped onto its own line. | The program picker replaces the explorer. The source name has priority over the language badge. Run setup stays in the first row for the default draft. |
| P1 | Circuits | At 800 the action row grew to 71 px, separating Run setup from the other controls. | The 44 px row retains the circuit name and Run setup. Info and Gate reference use named icon buttons when space is limited. |
| P1 | Agent | At 800 the header grew to 63 px even with room for a compact identity. | The docked header measures 44 px. The GitHub selector stays beside FlagQAI. Very narrow docks can still wrap. |
| P1 | Experiments | Trash wrapped alone in the study filters. | Narrow sidebars show two balanced rows. Changing views preserves filters and unsent goals. |

## Regression coverage

- Run the navigation rail suite at 1440, 1024, 800 and 720. The cross-page check uses an empty archive so previous jobs cannot change the sample selection.
- Use the IDE panel and source editor suites to check manual resizing, keyboard toggles, draft retention and reload behavior. The editor can use two rows at narrow widths to preserve access to commands.
- Use the Jobs and experiment hub tests for history filtering, opening a saved result without replacing a draft, and returning to the queue.
- Use the GitHub identity suite to check long account names and header overlap. No provider calls are required for the layout check.

## Remaining review

Check localized labels, browser zoom and long project names together before setting tighter width thresholds. These measurements do not cover every locale, desktop scaling setting or hardware provider.
