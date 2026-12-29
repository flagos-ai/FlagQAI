export const taskUsage = [
  "task start <project> dsh|codex <goal> [--model provider model] [--tests | --run script.py]",
  "task status <project>",
  "task apply <project> <task-id> <file...|--all>",
  "task cancel|resume|discard|undo <project> <task-id>",
  "Start and resume send project Python sources and diagnostics to the Agent. --tests discovers test_*.py, *_test.py and test.py. --run executes one script. Both use the isolated local macOS runner with up to three repairs. A new task replaces the previous undo.",
].join("\n");

export async function taskCLI(url, [action, path, ...args]) {
  if (
    !path ||
    !["start", "status", "apply", "cancel", "resume", "discard", "undo"].includes(action)
  )
    throw Error(taskUsage);
  const post = async (route, data) => {
    const r = await fetch(url + "/api/projects" + route, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const result = await r.json();
    if (!r.ok) throw Error(result.error || "Task failed");
    return result;
  };
  const project = await post("", { path });
  const send = async (action, data = {}) =>
    (await post("/" + project.id + "/task", { action, ...data })).task;
  let task = await send("status");
  if (action === "start") {
    const backend = args.shift();
    let model;
    const option = args.indexOf("--model");
    if (option >= 0) {
      const [, provider, id] = args.splice(option, 3);
      if (!provider || !id) throw Error(taskUsage);
      model = { provider, model: id };
    }
    const tests = args.includes("--tests");
    if (tests) {
      args.splice(args.indexOf("--tests"), 1);
      if (args.includes("--tests") || args.includes("--run"))
        throw Error(taskUsage);
    }
    const run = args.indexOf("--run");
    if (run >= 0 && run !== args.length - 2) throw Error(taskUsage);
    const entry = run < 0 ? "" : args.splice(run)[1];
    task = await send(action, {
      backend,
      model,
      entry,
      tests,
      goal: args.join(" "),
      hash: project.snapshot_hash,
      id: task?.id,
    });
  } else if (action !== "status") {
    const id = args.shift();
    if (!id || id !== task?.id)
      throw Error("Use the current task ID from task status.");
    const paths =
      args.length === 1 && args[0] === "--all"
        ? task.changes.map((c) => c.path)
        : args;
    task = await send(action, { id, paths });
  }
  if (!task) {
    console.log("No project task");
    return;
  }
  let index = 0;
  const id = task.id;
  console.log(id, task.backend, task.goal);
  while (true) {
    if (task.id !== id) throw Error("Task replaced.");
    for (const line of task.events.slice(index)) console.log(line);
    index = task.events.length;
    if (!["start", "resume"].includes(action) || task.status !== "running") break;
    await new Promise((resolve) => setTimeout(resolve, 750));
    task = await send("status");
  }
  for (const check of task.checks ?? [])
    console.log(
      check.attempt ? "Repair " + check.attempt : "Proposal",
      check.passed ? "✓" : "✗",
      check.files.join(", ") || (task.tests ? "Test discovery" : "Syntax"),
    );
  console.log(task.status);
  if (task.status === "review")
    for (const file of task.changes) {
      console.log("---", file.path);
      for (const line of (file.before ?? "").split("\n"))
        if (file.before !== null) console.log("-" + line);
      for (const line of file.after.split("\n")) console.log("+" + line);
    }
  if (task.error) throw Error(task.error);
}
