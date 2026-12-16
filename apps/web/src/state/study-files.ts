import { figure, plain, project, markdown, notebook } from "./study-export.ts";
import {
  type Report,
  reportDocument,
  reproduction,
  versions,
} from "./study-report.ts";
const bytes = (s: string) => new TextEncoder().encode(s);
function join(chunks: Uint8Array[]) {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}
// Standard ZIP store entries. The archive only contains small UTF-8 text files.
export function archive(files: Record<string, string>) {
  const local: Uint8Array[] = [],
    directory: Uint8Array[] = [];
  let offset = 0;
  for (const [path, content] of Object.entries(files)) {
    const name = bytes(path),
      data = bytes(content);
    let crc = -1;
    for (const byte of data) {
      crc ^= byte;
      for (let i = 0; i < 8; i++)
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const header = new Uint8Array(30),
      v = new DataView(header.buffer);
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(4, 20, true);
    v.setUint16(6, 2048, true);
    v.setUint16(12, 33, true);
    v.setUint32(14, ~crc, true);
    v.setUint32(18, data.length, true);
    v.setUint32(22, data.length, true);
    v.setUint16(26, name.length, true);
    const central = new Uint8Array(46),
      c = new DataView(central.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    central.set(header.slice(4), 6);
    c.setUint32(42, offset, true);
    local.push(header, name, data);
    directory.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const end = new Uint8Array(22),
    e = new DataView(end.buffer),
    index = join(directory);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, directory.length / 2, true);
  e.setUint16(10, directory.length / 2, true);
  e.setUint32(12, index.length, true);
  e.setUint32(16, offset, true);
  return join([...local, index, end]);
}
// Each PDF page contains a single high-resolution JPEG so local CJK fonts
// render the same in browsers, WebKit and offline readers.
function documentPDF(pages: Uint8Array[]) {
  const chunks: Uint8Array[] = [bytes("%PDF-1.4\n")],
    offsets = [0];
  let offset = chunks[0].length;
  function object(content: string, stream?: Uint8Array) {
    offsets.push(offset);
    const parts: Uint8Array[] = [
      bytes(
        offsets.length -
          1 +
          " 0 obj\n<<" +
          content +
          (stream ? " /Length " + stream.length : "") +
          ">>\n",
      ),
    ];
    if (stream) parts.push(bytes("stream\n"), stream, bytes("\nendstream\n"));
    parts.push(bytes("endobj\n"));
    for (const part of parts) {
      chunks.push(part);
      offset += part.length;
    }
  }
  object("/Type /Catalog /Pages 2 0 R");
  object(
    "/Type /Pages /Count " +
      pages.length +
      " /Kids [" +
      pages.map((_, i) => 3 + 3 * i + " 0 R").join(" ") +
      "]",
  );
  pages.forEach((p, i) => {
    object(
      `/Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Image ${4 + i * 3} 0 R >> >> /Contents ${5 + i * 3} 0 R`,
    );
    object(
      "/Type /XObject /Subtype /Image /Filter /DCTDecode /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width 1785 /Height 2526",
      p,
    );
    object("", bytes("q 595 0 0 842 0 0 cm /Image Do Q"));
  });
  chunks.push(
    bytes(
      "xref\n0 " +
        offsets.length +
        "\n0000000000 65535 f \n" +
        offsets
          .slice(1)
          .map((n) => String(n).padStart(10, "0") + " 00000 n \n")
          .join("") +
        "trailer\n<< /Size " +
        offsets.length +
        " /Root 1 0 R >>\nstartxref\n" +
        offset +
        "\n%%EOF\n",
    ),
  );
  return join(chunks);
}
export async function pdf(report: Report) {
  let b = report;
  const canvas = document.createElement("canvas");
  canvas.width = 1785;
  canvas.height = 2526;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(3, 3);
  let y = 0;
  const pages: Uint8Array[] = [];
  const ink = "#172b47",
    muted = "#48627c",
    blue = "#135eb8";
  function font(size: number, bold = false) {
    ctx.font =
      (bold ? "600 " : "400 ") +
      size +
      'px system-ui, "PingFang SC", sans-serif';
  }
  function label(
    s: string,
    x: number,
    top: number,
    size = 10,
    color = ink,
    bold = false,
    width = 508,
  ) {
    font(size, bold);
    ctx.fillStyle = color;
    ctx.fillText(s, x, top, width);
  }
  function begin() {
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 595, 842);
    label("FlagQAI    /    RESEARCH", 44, 39, 10, blue, true);
    label(b.group, 466, 39, 10, muted, false, 85);
    ctx.fillStyle = "#dae5f2";
    ctx.fillRect(44, 51, 507, 1);
    ctx.fillRect(44, 794, 507, 1);
    label("FlagQuantum     ·     CPU simulation", 44, 813, 9, muted);
    label(String(pages.length + 1).padStart(2, "0"), 527, 813, 9, blue, true);
    y = 77;
  }
  function end() {
    const binary = atob(canvas.toDataURL("image/jpeg", 0.94).split(",")[1]);
    pages.push(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  }
  function room(n: number) {
    if (y + n > 781) {
      end();
      begin();
    }
  }
  function heading(title: string) {
    room(52);
    label(title, 44, y + 6, 13, blue, true);
    y += 27;
  }
  function para(text: string, size = 10.5, color = ink) {
    for (const line of plain(text).split("\n").filter(Boolean)) {
      if (/^#+ /.test(line)) {
        heading(line.replace(/^#+ /, ""));
        continue;
      }
      if (/^\s*\|[-: |]+\|\s*$/.test(line)) continue;
      let current = "";
      function flush() {
        room(size + 5);
        label(current, 44, y, size, color);
        y += size + 6;
        current = "";
      }
      font(size);
      for (const token of line.match(/[a-zA-Z0-9_.-]{1,45}|./gu) ?? []) {
        if (current && ctx.measureText(current + token).width > 505) flush();
        current += token;
      }
      if (current) flush();
      y += 5;
    }
  }
  for (const [prefix, item] of versions(report)) {
    b = item;
    begin();
    if (prefix === "A · " && report.differences) {
      heading("Version comparison");
      for (const line of report.differences) para(line, 10);
    }
    room(95);
    label(prefix + "Experimental results", 44, y + 6, 21, ink, true);
    y += 34;
    para(b.goal);
    if (b.source) para(b.source, 9, muted);
    heading("Method");
    para(b.method);
    para(b.parameters, 9, muted);
    para(reproduction(b), 10, blue);
    const img = new Image();
    img.src =
      "data:image/svg+xml;charset=utf-8," + encodeURIComponent(figure(b));
    await img.decode();
    const height = (507 * img.height) / img.width;
    if (height < 630) {
      room(height + 30);
      ctx.drawImage(img, 44, y, 507, height);
      y += height + 19;
    } else
      para(
        "Chart exceeds the printable area. See the complete measurement table below.",
      );
    for (const line of b.findings) para(line, 10, blue);
    const analysis = b.analysis
      .replace(/^\s*\|.*\|\s*$/gm, "")
      .replace(/^(#+ .+)\n+\s*(?=#+ )/gm, "");
    const sections = analysis.split(/(?=^## )/m).filter((s) => s.trim());
    room(sections.length ? 180 : 55);
    heading("Agent analysis");
    if (!sections.length) para(b.analysis || "No analysis recorded.");
    for (const section of sections) {
      font(10.5);
      const needed = section
        .split("\n")
        .reduce(
          (n, line) =>
            n +
            (line.trim()
              ? Math.ceil(ctx.measureText(line).width / 495) * 17 + 8
              : 0),
          0,
        );
      room(Math.min(needed, 340));
      para(section);
    }
    heading("Limitations");
    para(b.limitations);
    heading("Runtime");
    for (const env of b.environment) para(env, 9, muted);
    function header() {
      heading("Recorded measurements");
      ctx.fillStyle = "#eaf2ff";
      ctx.fillRect(44, y - 13, 507, 19);
      ["Round", "Metric", "x", "y"].forEach((t, i) =>
        label(t, [50, 170, 363, 450][i], y, 9, blue, true),
      );
      y += 20;
    }
    room(Math.min(280, b.rows.length * 17 + 55));
    header();
    for (const row of b.rows) {
      if (y + 16 > 781) {
        end();
        begin();
        header();
      }
      row.forEach((v, i) =>
        label(
          i < 2 ? v : String(+Number(v).toPrecision(10)),
          [50, 170, 363, 450][i],
          y,
          9,
          ink,
          false,
          [110, 185, 80, 96][i],
        ),
      );
      ctx.fillStyle = "#e6edf5";
      ctx.fillRect(44, y + 5, 507, 0.5);
      y += 17;
    }
    for (const run of b.runs) {
      room(Math.min(350, run.code.split("\n").length * 13 + 45));
      heading("Code and parameters · " + run.key);
      for (const line of run.code.split("\n")) {
        let part = "";
        for (const c of line) {
          if (part.length >= 88) {
            draw();
            part = "";
          }
          part += c;
        }
        draw();
        function draw() {
          room(13);
          ctx.font = "9px Menlo, monospace";
          ctx.fillStyle = ink;
          ctx.fillText(part, 44, y, 505);
          y += 13;
        }
      }
      y += 12;
    }
    end();
  }
  return documentPDF(pages);
}
export const formats = {
  html: "Research report · HTML",
  pdf: "Research report · PDF",
  md: "Research report · Markdown",
  ipynb: "Jupyter Notebook",
  zip: "Python project · ZIP",
};
export type Format = keyof typeof formats;
export async function exportFile(b: Report, format: Format) {
  const data =
    format === "pdf"
      ? await pdf(b)
      : format === "zip"
        ? archive(project(b))
        : bytes(
            format === "html"
              ? reportDocument(b)
              : format === "md"
                ? [
                    ...(b.differences
                      ? [
                          "# Version comparison",
                          ...b.differences.map((d) =>
                            d
                              .replaceAll("&", "&amp;")
                              .replaceAll("<", "&lt;")
                              .replaceAll(">", "&gt;"),
                          ),
                        ]
                      : []),
                    ...versions(b).map(([prefix, item]) =>
                      markdown(item, undefined, prefix, reproduction(item)),
                    ),
                  ].join("\n\n")
                : notebook(b),
          );
  return {
    data,
    name:
      "FlagQAI-" +
      (b.baseline ? b.baseline.group + "-vs-" : "") +
      b.group +
      "." +
      format,
    type: {
      html: "text/html;charset=utf-8",
      pdf: "application/pdf",
      md: "text/markdown;charset=utf-8",
      ipynb: "application/x-ipynb+json",
      zip: "application/zip",
    }[format],
  };
}
