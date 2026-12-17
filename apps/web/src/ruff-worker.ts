import init, {
  Workspace,
  PositionEncoding,
  type Diagnostic,
} from "@astral-sh/ruff-wasm-web";
const ready = init().then(
  () =>
    new Workspace(
      { lint: { select: ["F", "E9", "B006"] } },
      PositionEncoding.Utf16,
    ),
);
self.onmessage = async ({
  data: { source, format, id },
}: MessageEvent<{ source: string; format?: boolean; id: number }>) => {
  try {
    const engine = await ready;
    if (format) {
      self.postMessage({ id, format, after: engine.format(source) });
      return;
    }
    const rows = source.split("\n");
    let n = 0;
    const starts = rows.map((line) => {
      const start = n;
      n += line.length + 1;
      return start;
    });
    const result: Diagnostic[] = engine.check(source);
    const issues = result
      .filter((d) => d.code && /^([FEB]\d+)/.test(d.code))
      .slice(0, 150)
      .map((d) => {
        const { row: line, column } = d.start_location;
        const start = starts[line - 1] + column - 1;
        const end = starts[d.end_location.row - 1] + d.end_location.column - 1;
        return {
          line,
          column,
          start,
          length: Math.max(1, end - start),
          message: d.code + " · " + d.message,
          severity: [
            "F821",
            "F822",
            "F823",
            "F831",
            "F706",
            "F701",
            "F702",
          ].includes(d.code!)
            ? "error"
            : "warning",
        };
      });
    self.postMessage({ id, issues });
  } catch {
    self.postMessage({
      id,
      format,
      error: format
        ? "Cannot format. Check Python syntax and the local Ruff installation."
        : "Ruff unavailable",
    });
  }
};
