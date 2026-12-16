// Only loaded by the worker integration test. No network requests.
import { execFileSync } from "node:child_process";
const {
  parent,
  mode,
  backend = "dsh",
} = JSON.parse(process.env.FOLLOWUP_FIXTURE);
let turn = 0,
  id;
globalThis.fetch = async (url, init = {}) => {
  const path = new URL(url).pathname;
  const json = (data, status = 200) => Response.json(data, { status });
  if (path === "/api/studies/" + parent.id) return json(parent);
  if (path === "/v1/sessions/new")
    return json({
      session: {
        id: "new",
        sessionId: "native",
        cwd: "/fixture",
        backendId: backend,
      },
    });
  if (path.endsWith("/messages")) {
    const msg = JSON.parse(init.body);
    id = msg.clientMessageId;
    if (
      mode !== "adaptive" &&
      !turn &&
      (!msg.text.includes("noise") ||
        !msg.text.includes("0.82") ||
        !msg.text.includes("p=0.1"))
    )
      throw Error("Missing recorded context");
    if (
      mode === "adaptive" &&
      !msg.text.includes(
        turn ? "Summarize this study" : "Adaptive optimization",
      )
    )
      throw Error("Unexpected adaptive turn");
    turn++;
    return json({ receipt: { accepted: true } }, 202);
  }
  if (path.endsWith("/events")) {
    const text =
      mode === "adaptive"
        ? turn === 1
          ? "plan\n```python\nreset(1)\nry(0,theta)\nemit('score',theta,probabilities()[1])\n```"
          : "report"
        : mode === "ask"
          ? "Observed 0.82"
          : turn === 1
            ? "Plan\n```python\nreset(2)\nx(0)\nemit('noise',0.2,cut([(0,1)],0.2))\n```"
            : turn === 2
              ? "STOP done"
              : 'Measured 0.68\nCHART {"kind":"line","x":"p","y":"cut"}';
    const records = [
      { type: "turn.start" },
      { type: "user.message", source: "user", id },
      {
        type: "assistant.message",
        canonical: true,
        blocks: [{ type: "text", text }],
      },
      { type: "turn.end", reason: { kind: "completed" } },
    ];
    return new Response(
      records
        .map(
          (event, i) =>
            "event: agent-event\ndata: " +
            JSON.stringify({
              event: { ...event, turn },
              id: 10 * turn + i,
              session: "new",
              meta: {},
            }) +
            "\n\n",
        )
        .join(""),
      { headers: { "content-type": "text/event-stream" } },
    );
  }
  if (path === "/api/python/runs" && ["branch", "adaptive"].includes(mode)) {
    const { source } = JSON.parse(init.body);
    if (mode === "branch" && !source.includes("emit('noise',0.2"))
      throw Error("Wrong branch source");
    const text = process.env.TEST_FQ_PYTHON
      ? execFileSync(process.env.TEST_FQ_PYTHON, ["-c", source], {
          encoding: "utf8",
        })
      : mode === "adaptive"
        ? "FQ_STUDY " +
          JSON.stringify(
            JSON.parse(source.match(/for theta in (\[.*?\]):/)[1]).map((x) => ({
              metric: "score",
              x,
              y: Math.sin(x / 2) ** 2,
            })),
          )
        : 'FQ_STUDY [{"metric":"noise","x":0.2,"y":0.68}]';
    return json({ id: "run2", source, status: "completed", logs: [{ text }] });
  }
  throw Error("Unexpected request " + path);
};
