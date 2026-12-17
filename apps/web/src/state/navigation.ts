import type { Page } from "../contracts/quantum-workspace.ts";

// Route IDs also appear in saved workspaces, links and Agent actions.
export const destinations = [
  {
    page: "model",
    label: "Editor",
    hint: "Write and run Python, OpenQASM and notebooks",
  },
  {
    page: "synthesis",
    label: "Synthesis",
    hint: "Build and optimize circuits",
  },
  {
    page: "program",
    label: "Circuits",
    hint: "Inspect gates, depth and saved circuits",
  },
  {
    page: "jobs",
    label: "Jobs",
    hint: "Review circuit, Python and hardware runs",
  },
] as const satisfies readonly { page: Page; label: string; hint: string }[];

export const commandAliases: Record<string, string> = {
  "Go to Editor": "Go to Model 前往模型",
  "Go to Circuits": "Go to Quantum 前往量子电路",
  "Go to Experiments": "Research Center 研究中心",
};
