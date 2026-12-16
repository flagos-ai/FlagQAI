#!/usr/bin/env node
import { spawn } from "node:child_process";
import { once } from "node:events";
import { ensureWorkspaceService } from "../../../packages/workspace-service/index.mjs";
import { createFlagQaiClient } from "../../../packages/sdk/index.mjs";

import { taskCLI, taskUsage } from "../../../packages/workspace-service/task-cli.mjs";

const args = process.argv.slice(2);
try {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(taskUsage);
    console.log("Usage: node apps/cli/bin/workspace.mjs [--backend dsh|codex|claude] [attach options]\n"
      + "       node apps/cli/bin/workspace.mjs --backends\n       node apps/cli/bin/workspace.mjs study optimize dsh|codex min|max gamma:0:3.14,beta:0:1.57 <goal> [--method grid|random|spsa|cobyla] [--seed n] [budget and target options]\n       node apps/cli/bin/workspace.mjs study optimize dsh|codex min|max lower upper <goal> [--target n] [--tolerance n] [--patience n] [--rounds n] [--minutes n] [--tokens n]\n       node apps/cli/bin/workspace.mjs study queue | study pause|resume|cancel <id> | study compare <baseline> <id> [more ids, up to 8 studies]\n       node apps/cli/bin/workspace.mjs study list|tree|search|show|compare|diagnose|repair|csv|reproduce|ask|branch [study-id] [request]\n       node apps/cli/bin/workspace.mjs study rename|favorite|unfavorite|archive|unarchive|trash|restore <study-id> [title]\n       node apps/cli/bin/workspace.mjs study favorites|archive-list|trash-list\n       node apps/cli/bin/workspace.mjs study diagnose <id> [--agent --confirm]  |  study repair <id> --confirm\n       node apps/cli/bin/workspace.mjs study export <study-id> pdf|html|md|ipynb|zip [new-file] [--compare baseline-id]");
  } else {
    const { cwd, env, url } = await ensureWorkspaceService();
    if (args[0] === "task") await taskCLI(url, args.slice(1));
    else if(args[0]==="study"){const {studyCLI}=await import("../../../packages/workspace-service/study-cli.mjs");await studyCLI({url,cwd},args.slice(1));}else if (args.length === 1 && args[0] === "--backends") {
      const backends = await createFlagQaiClient({ baseUrl: url }).listBackends();
      for (const backend of backends) {
        const status = !backend.detection.installed ? "unavailable" : backend.detection.auth === "missing" ? "needs configuration" : "available";
        console.log(`${backend.id}\t${backend.label || backend.id}\t${status}`);
      }
    } else {
      const child = spawn(env.FQ_CLI_EXECUTABLE || "flagqai",
        ["attach", url, "--cwd", cwd, ...args], { stdio: "inherit", env });
      const [code, signal] = await once(child, "exit");
      process.exitCode = code ?? (signal === "SIGINT" ? 130 : 1);
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
