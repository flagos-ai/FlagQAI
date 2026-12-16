import { jointCSV, jointDefaults } from "./joint.mts";
import { standard, invalid, optimizationSummary } from "./adaptive.mts";
import { defaults } from "../../apps/web/src/state/research.ts";
import {
  studyName,
  batchComparison,
  pendingStudy,
  tree,
  comparison,
  diagnose,
  repairText,
} from "./research-center.mts";
import { createFlagQaiClient } from "../sdk/index.mjs";
import { followupRequest } from "./followup.mts";
import { studyPlot, csv } from "../../apps/web/src/state/studio.ts";
export async function studyCLI({ url, cwd }, [action = "list", key, ...words]) {
  async function request(path = "", body) {
    const r = await fetch(
      url + "/api/studies" + path,
      body
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : {},
    );
    const item = await r.json();
    if (!r.ok) throw Error(item.error);
    return item;
  }
  const rows = await request("/library");
  if (action === "optimize") {
    const multi = words[1]?.includes(":");
    const [direction, lo, hi, goal, ...flags] = multi
      ? [words[0], "0", "1", ...words.slice(2)]
      : words;
    if (
      !["dsh", "codex"].includes(key) ||
      !goal?.trim() ||
      goal.startsWith("--") ||
      goal.length > 2000 ||
      !lo?.trim() ||
      !hi?.trim()
    )
      throw Error(
        'Use study optimize dsh|codex min|max lower upper "goal" [--target n] [--tolerance n] [--patience n] [--rounds n] [--minutes n] [--tokens n]',
      );
    const optimize = {
      ...standard,
      direction,
      lower: Number(lo),
      upper: Number(hi),
    };
    if (multi) {
      optimize.joint = {
        ...jointDefaults(),
        axes: words[1].split(",").map((spec) => {
          const parts = spec.split(":");
          if (parts.length !== 3 || parts.some((x) => !x.trim()))
            throw Error("Use gamma:0:3.14,beta:0:1.57");
          return {
            name: parts[0],
            lower: Number(parts[1]),
            upper: Number(parts[2]),
          };
        }),
      };
    }
    const limits = { ...defaults, optimize };
    for (let i = 0; i < flags.length; i += 2) {
      const flag = flags[i],
        val = Number(flags[i + 1]);
      if (multi && flag === "--method") {
        optimize.joint.method = flags[i + 1];
        continue;
      }
      if (!flags[i + 1]?.trim() || !Number.isFinite(val))
        throw Error("Expected a number for " + flag);
      if (multi && flag === "--seed") optimize.joint.seed = val;
      else if (["--target", "--tolerance", "--patience"].includes(flag))
        optimize[flag.slice(2)] = val;
      else if (["--rounds", "--minutes", "--tokens"].includes(flag))
        limits[flag.slice(2)] = val;
      else throw Error("Unknown option " + flag);
    }
    const error = invalid(optimize);
    if (error) throw Error(error);
    if (
      [
        ["rounds", 1, 10],
        ["minutes", 1, 30],
        ["tokens", 2000, 48000],
      ].some(
        ([k, lo, hi]) =>
          !Number.isInteger(limits[k]) || limits[k] < lo || limits[k] > hi,
      )
    )
      throw Error("Use 1–10 rounds, 1–30 minutes and 2000–48000 tokens.");
    const session = await createFlagQaiClient({ baseUrl: url }).openSession({
      backendId: key,
      cwd,
    });
    const result = await request("", {
      session: session.id,
      native: session.sessionId,
      backend: session.backendId,
      goal,
      prompt: goal,
      limits,
    });
    console.log(result.id, result.status);
    return;
  }
  if (
    [
      "list",
      "tree",
      "search",
      "favorites",
      "archive-list",
      "trash-list",
    ].includes(action)
  ) {
    const folder =
      action === "favorites"
        ? "Favorites"
        : action === "archive-list"
          ? "Archive"
          : action === "trash-list"
            ? "Trash"
            : "Studies";
    const query = action === "search" ? [key, ...words].join(" ") : "";
    for (const { row: r, depth } of tree(rows, folder, query))
      console.log(
        "  ".repeat(depth) +
          (depth ? "↳ " : "") +
          r.id +
          "  " +
          r.kind +
          " · " +
          r.status +
          "  " +
          (r.favorite ? "★ " : "") +
          studyName(r).replace(/\s+/g, " ").slice(0, 110),
      );
    return;
  }
  function find(key) {
    const hits = rows.filter((t) => key && t.id.startsWith(key));
    if (hits.length !== 1) throw Error("Unknown or ambiguous study id");
    return hits[0];
  }
  if (action === "queue") {
    const items = rows
      .filter((t) => pendingStudy(t.status) || t.status === "paused")
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    for (const r of items)
      console.log(
        [
          r.id,
          r.backend,
          r.status,
          r.position ? "#" + r.position : "",
          r.completedRounds + "/" + r.rounds + " rounds",
          Math.floor(r.elapsed / 1000) + "/" + r.minutes * 60 + "s",
          "~" + r.used + "/" + r.tokens + " tokens",
          r.label,
        ].join("  "),
      );
    if (!items.length) console.log("No active or paused studies.");
    return;
  }
  const row = find(key),
    id = row.id;
  if (
    [
      "rename",
      "archive",
      "unarchive",
      "favorite",
      "unfavorite",
      "trash",
      "restore",
    ].includes(action)
  ) {
    console.log(
      await request("/" + id + "/organize", { action, title: words.join(" ") }),
    );
    return;
  }
  if (row.trashed && action !== "show") throw Error("Restore the study first.");
  if (["pause", "resume", "cancel"].includes(action)) {
    const item = await request("/" + id + "/" + action, {});
    console.log(item.id, item.status);
    return;
  }
  if (action === "compare" && words.length > 1) {
    if (words.length > 7) throw Error("Compare up to 8 studies.");
    const selected = [row, ...words.map(find)];
    if (selected.some((r) => r.trashed))
      throw Error("Restore deleted studies first.");
    console.log(
      JSON.stringify(
        batchComparison(
          await Promise.all(selected.map((r) => request("/" + r.id))),
        ),
        null,
        2,
      ),
    );
    return;
  }
  const parent = await request("/" + id);
  if (action === "compare") {
    const other = find(words[0]);
    if (other.trashed || id === other.id)
      throw Error("Select two different, non-deleted records.");
    const result = comparison(
      parent.study,
      (await request("/" + other.id)).study,
    );
    console.log(
      JSON.stringify(
        {
          a: id,
          b: other.id,
          matchingAxes: result.compatible,
          sameCode: result.code,
          strategies: result.strategies,
          differences: result.differences,
          left: result.left.series,
          right: result.right.series,
        },
        null,
        2,
      ),
    );
    return;
  }
  if (["diagnose", "repair"].includes(action)) {
    const source = row.parent ? await request("/" + row.parent) : undefined;
    if (action === "diagnose" && words[0] !== "--agent") {
      console.log(JSON.stringify(diagnose(parent, source), null, 2));
      return;
    }
    if (!words.includes("--confirm"))
      throw Error(
        "Review study diagnose first. Add --confirm to send code, measurements and diagnostics to the configured Agent and run a new branch.",
      );
    if (action === "diagnose") {
      action = "ask";
      words = [
        (
          "Explain the recorded findings and suggest a verification plan. " +
          diagnose(parent, source).facts.join("\n")
        ).slice(0, 2000),
      ];
    } else {
      action = "branch";
      words = [repairText(parent, source)];
    }
  }
  if (action === "show")
    return console.log(
      JSON.stringify(
        parent.study.limits?.optimize
          ? { ...parent, optimization: optimizationSummary(parent.study) }
          : parent,
        null,
        2,
      ),
    );
  if (action === "reproduce") {
    const { replayRequest, overview } = await import("./study-replay.mts");
    let result = await request("", replayRequest(parent));
    console.error("Reproduction " + result.id);
    while (pendingStudy(result.status)) {
      await new Promise((resolve) => setTimeout(resolve, 750));
      result = await request("/" + result.id);
    }
    const replay = result.study.replay;
    if (!replay) throw Error(result.label);
    const summary = overview(replay);
    console.log(
      JSON.stringify(
        {
          id: result.id,
          status: result.status,
          label: result.label,
          ...summary,
          ...replay,
        },
        null,
        2,
      ),
    );
    if (result.status !== "completed" || summary.verdict !== "Reproduced")
      process.exitCode = 1;
    return;
  }
  if (action === "export") {
    const [format, ...args] = words;
    const index = args.indexOf("--compare");
    let baseline;
    if (index >= 0) {
      const a = find(args[index + 1]);
      if (
        a.id === id ||
        a.trashed ||
        a.status !== "completed" ||
        !["md", "html", "pdf"].includes(format)
      )
        throw Error(
          "Choose a different completed baseline for PDF, HTML or Markdown.",
        );
      baseline = (await request("/" + a.id)).study;
      args.splice(index, 2);
    }
    if (args.length > 1) throw Error("Expected one output path.");
    const [path] = args;
    if (!["pdf", "html", "md", "zip", "ipynb"].includes(format))
      throw Error("Choose pdf, html, md, ipynb or zip");
    if (parent.status !== "completed") throw Error("Select a completed study.");
    const { prepareReport } =
      await import("../../apps/web/src/state/study-report.ts");
    const { exportFile } =
      await import("../../apps/web/src/state/study-files.ts");
    const { writeFile } = await import("node:fs/promises");
    const b = await prepareReport(
      parent.study,
      async (id) => {
        const res = await fetch(
          url + "/api/python/runs/" + encodeURIComponent(id),
        );
        if (!res.ok) throw Error("Run unavailable");
        return res.json();
      },
      baseline,
    );
    const data =
      format === "pdf"
        ? await (
            await import("../../apps/web/scripts/study-pdf.mjs")
          ).renderStudyPDF(b)
        : (await exportFile(b, format)).data;
    const output =
      path ||
      "FlagQAI-" +
        (baseline ? baseline.group + "-vs-" : "") +
        b.group +
        "." +
        format;
    await writeFile(output, data, { flag: "wx" });
    console.log(output);
    return;
  }
  if (action === "csv") {
    const joint = parent.study.limits?.optimize?.joint;
    if (joint) return console.log(jointCSV(parent.study));
    const plot = studyPlot(parent.study);
    if (!plot.series.length) throw Error("No measurements");
    return console.log(csv(plot.series, plot.x, plot.y));
  }
  if (!["ask", "branch"].includes(action))
    throw Error("Use list, show, csv, export, reproduce, ask or branch");
  const body = await followupRequest(
    createFlagQaiClient({ baseUrl: url }),
    cwd,
    parent,
    action,
    words.join(" "),
  );
  const result = await request("", body);
  console.log(result.id, result.status);
}
