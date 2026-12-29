import { projectLinks, pathOf } from "./project-links.ts";
import type { ProjectFile, ProjectInfo } from "./project-workspace";
import type { AgentAttachment } from "./agent-attachments";

export type SourceDoc = {
  document?: boolean;
  id: string;
  name: string;
  path?: string;
  workspacePath?: string;
  source: string;
  python: boolean;
  file?: ProjectFile;
  projectId?: string;
};
export type Passage = {
  doc: SourceDoc;
  start: number;
  line: number;
  endLine: number;
  text: string;
  label: string;
  weights: Map<string, number>;
};
const vocabulary = [
  "entangle entanglement bell epr ghz 纠缠 贝尔",
  "measure measurement measurements readout 测量 读出",
  "sample samples sampling shots counts histogram 采样 频次 直方图",
  "probability probabilities amplitudes amplitude 概率 振幅",
  "simulate simulation simulator statevector 模拟 仿真 态矢",
  "prepare preparation initialize 初始化 制备",
  "optimize optimization optimizer minimize minimizecost 优化 最小化",
  "maxcut qaoa 最大割 组合优化",
  "noise noisy decoherence 噪声 退相干",
  "mitigate mitigation errorcorrection 误差缓解 纠错",
  "qubit qubits qreg 量子比特",
  "circuit circuits quantumcircuit 线路 电路",
  "gate gates 量子门",
  "compile compiler compilation transpile transpiler 编译 转译",
  "synthesis synthesize 综合 合成",
  "depth 层数 深度",
  "fourier qft 傅里叶",
  "rotation rotate rx ry rz 旋转",
  "hadamard hgate 哈达玛",
  "cx cnot controllednot 受控非",
  "oracle grover 预言机 振幅放大",
  "hamiltonian energy vqe 哈密顿 能量",
  "gradient gradients derivative 梯度 求导",
  "cost loss objective 损失 目标函数 代价",
  "parameter parameters params 参数",
  "execute execution run running launch 运行 执行",
  "result results output 输出 结果",
  "error errors exception failure failed traceback 报错 异常 失败 错误",
  "load read importdata parse 读取 加载 解析",
  "write save persist export 保存 导出 写入",
  "plot chart draw visualize visualization 绘图 可视化",
  "validate validation verify check 校验 验证 检查",
  "train training 训练",
  "random seed 随机 种子",
  "graph edges nodes vertex 图论 节点",
  "matrix matrices 矩阵",
  "search lookup find 检索 查找 搜索",
];
const aliases = new Map<string, string>();
vocabulary.forEach((group, i) =>
  group.split(" ").forEach((w) => aliases.set(w, "topic" + i)),
);
const stop = new Set(
  "def import as from in is or and the a to of with where what how can this that for code my does why please list show me an return true false none self if else print py qasm fq flagquantum numpy np python openqasm".split(
    " ",
  ),
);
function terms(input: string) {
  const words: string[] = [];
  const tokens =
    input
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .match(/[a-z][a-z0-9]*|[\u3400-\u9fff]+/g) ?? [];
  for (const t of tokens) {
    if (stop.has(t) || t.length < 2) continue;
    if (/^[a-z]/.test(t)) {
      words.push(t);
      const topic = aliases.get(t);
      if (topic) words.push(topic);
      continue;
    }
    for (const [alias, topic] of aliases)
      if (!/^[a-z]/.test(alias) && t.includes(alias)) words.push(topic);
    for (let i = 0; i < t.length - 1; i++) words.push(t.slice(i, i + 2));
  }
  if (/max[-_ ]?cut/i.test(input)) words.push(aliases.get("maxcut")!);
  if (/\.h\s*\(/i.test(input)) words.push(aliases.get("hadamard")!);
  return words;
}
function weighted(text: string, label: string, path: string) {
  const counts = new Map<string, number>();
  for (const [input, weight] of [
    [text, 1],
    [label, 2],
    [path, 0.7],
  ] as const)
    for (const term of terms(input))
      counts.set(term, (counts.get(term) ?? 0) + weight);
  return counts;
}
function split(doc: SourceDoc) {
  const rows = doc.source.split("\n");
  const parts: Passage[] = [];
  let offset = 0,
    start = 0,
    first = 0,
    label = "";
  function flush(i: number) {
    const text = doc.source.slice(start, offset).trimEnd();
    if (text.trim())
      parts.push({
        doc,
        start,
        line: first + 1,
        endLine: first + text.split("\n").length,
        text,
        label,
        weights: weighted(text, label, doc.name),
      });
    start = offset;
    first = i;
  }
  for (const [i, row] of rows.entries()) {
    const head = /^\s*(?:(?:async\s+)?def|class|gate|qfunc)\s+([\w.]+)/.exec(
      row,
    );
    if (head || i - first >= 32 || offset - start + row.length > 2200) flush(i);
    if (head) label = head[1];
    offset += row.length + 1;
  }
  flush(rows.length);
  return parts;
}
const pieces = new WeakMap<SourceDoc, Passage[]>();
export function projectIndex(docs: SourceDoc[]) {
  const blocks = docs.flatMap((doc) => {
    let cached = pieces.get(doc);
    if (!cached) {
      cached = split(doc);
      pieces.set(doc, cached);
    }
    return cached;
  });
  // Build weights on demand. Typing in the editor does not rescore other files.
  let ranking: ReturnType<typeof buildRanking> | undefined;
  function buildRanking() {
    const frequency = new Map<string, number>();
    for (const b of blocks)
      for (const word of b.weights.keys())
        frequency.set(word, (frequency.get(word) ?? 0) + 1);
    const idf = (w: string) =>
      Math.log(1 + (blocks.length + 0.5) / ((frequency.get(w) ?? 0) + 0.5));
    const vectors = blocks.map((b) => {
      const vector = new Map<string, number>();
      let norm = 0;
      for (const [w, n] of b.weights) {
        const v = Math.log1p(n) * idf(w);
        norm += v * v;
        vector.set(w, v);
      }
      for (const [w, v] of vector) vector.set(w, v / Math.sqrt(norm));
      return vector;
    });

    const postings = new Map<string, number[]>();
    vectors.forEach((vector, i) => {
      for (const word of vector.keys()) {
        const list = postings.get(word);
        if (list) list.push(i);
        else postings.set(word, [i]);
      }
    });
    return { idf, frequency, vectors, postings };
  }
  function search(query: string, limit = 40) {
    const words = new Set(terms(query.trim().slice(0, 2000)));
    if (!words.size) return [];
    const { idf, frequency, vectors, postings } = (ranking ??= buildRanking());
    const queryVector = new Map(Array.from(words, (w) => [w, idf(w)]));
    const dot = (v: Map<string, number>, q: Map<string, number>) => {
      let score = 0;
      for (const [w, n] of q) score += n * (v.get(w) ?? 0);
      return score;
    };
    // Expand the query using the strongest term co-occurrences in this project.
    const candidates = new Set<number>();
    for (const term of words)
      for (const id of postings.get(term) ?? []) candidates.add(id);
    const scores = new Map<number, number>();
    const seeds = Array.from(candidates, (i) => {
      const score = dot(vectors[i], queryVector);
      scores.set(i, score);
      return { score, i };
    })
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);
    if (!seeds.length) return [];
    const related = new Map<string, number>();
    for (const { score, i } of seeds)
      for (const [w, n] of vectors[i]) {
        if (!words.has(w) && frequency.get(w)! > 1)
          related.set(w, (related.get(w) ?? 0) + (n * score) / seeds.length);
      }
    const hints = new Map(
      Array.from(related)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 18),
    );
    for (const word of hints.keys())
      for (const i of postings.get(word) ?? []) candidates.add(i);
    return Array.from(candidates, (i) => ({
      block: blocks[i],
      score: (scores.get(i) ?? 0) + 0.32 * dot(vectors[i], hints),
      direct: scores.has(i),
    }))
      .filter((r) => r.direct || r.score > seeds[0].score * 0.04)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
  const graphs = new Map<string, ReturnType<typeof projectLinks>>();
  function graph(project: string) {
    if (!graphs.has(project))
      graphs.set(
        project,
        projectLinks(docs.filter((d) => d.projectId === project)),
      );
    return graphs.get(project)!;
  }
  return {
    docs,
    search,
    blocks: blocks.length,
    graph,
    passage: (doc: SourceDoc, line: number) =>
      pieces.get(doc)?.find((b) => b.line <= line && line <= b.endLine),
  };
}
export type ProjectIndex = ReturnType<typeof projectIndex>;
export function relatedCode(
  index: ProjectIndex,
  query: string,
  projectId: string,
  activeId: string,
  existing: AgentAttachment[],
  excluded: Set<string>,
  editor?: AgentAttachment,
) {
  const snippets: AgentAttachment[] = [];
  if (!query.trim() || existing.length >= 4 || !projectId) return snippets;
  const seen = new Set([activeId, ...existing.map((a) => a.id), ...excluded]);
  const matches = index
    .search(query, 100)
    .filter(
      (r) =>
        r.direct &&
        r.block.doc.projectId === projectId &&
        !excluded.has(r.block.doc.id),
    );
  const { definitions, links } = index.graph(projectId);
  const words = new Set(query.toLowerCase().match(/[a-z_]\w*/g));
  const exact = definitions.filter(
    (d) => !excluded.has(d.doc.id) && words.has(d.symbol.name.toLowerCase()),
  );
  const first = matches.find((r) => r.block.doc.id !== activeId)?.block;
  // Prefer the actual imported symbol over a similarly named file or function.
  const linked = links.find(
    (l) =>
      l.from.id === activeId &&
      !excluded.has(l.from.id) &&
      !excluded.has(l.to.id) &&
      (words.has(l.callee.toLowerCase()) ||
        words.has(l.symbol.name.toLowerCase())),
  );
  // When the prompt names no symbol, anchor related files to the selected
  // call or failing line. Only use the editor snapshot explicitly included.
  const focus = editor?.failure?.line ?? editor?.diagnostics?.[0]?.line ??
    editor?.selection?.startLine;
  const focusedCall = focus && links.find((link) =>
    link.from.id === activeId && link.line === focus &&
    !excluded.has(link.to.id) && !excluded.has(link.from.id));
  const focused = focus && !excluded.has(activeId)
    ? definitions.find((d) => focusedCall
        ? d.symbol === focusedCall.symbol
        : d.doc.id === activeId && d.symbol.line <= focus && d.symbol.end >= focus)
    : undefined;
  const seed =
    exact.find((d) => query.includes(pathOf(d.doc))) ??
    exact.find((d) => d.doc.id === activeId) ??
    (linked
      ? definitions.find((d) => d.symbol === linked.symbol)
      : undefined) ??
    exact.find((d) => d.doc === first?.doc) ??
    exact[0] ??
    focused ??
    definitions.find(
      (d) => d.doc === first?.doc && d.symbol.name === first.label,
    );
  if (seed && exact.includes(seed) && !existing.length)
    seen.delete(seed.doc.id);
  const candidates: { block: Passage; reason: string }[] = [];
  function add(doc: SourceDoc, line: number, reason: string) {
    const block = index.passage(doc, line);
    if (block && !excluded.has(doc.id)) candidates.push({ block, reason });
  }
  const refs: NonNullable<AgentAttachment["references"]> = [];
  function reference(doc: SourceDoc, line: number, role: string) {
    if (
      excluded.has(doc.id) ||
      refs.length >= 12 ||
      refs.some((r) => r.path === pathOf(doc) && r.line === line)
    )
      return;
    refs.push({ path: pathOf(doc), line, role });
  }
  if (seed) {
    const name = seed.symbol.name;
    add(seed.doc, seed.symbol.line, "Definition · " + name);
    reference(seed.doc, seed.symbol.line, "Definition");
    const callers = links.filter(
      (l) => l.to === seed.doc && l.symbol === seed.symbol,
    );
    for (const l of callers.sort((a, b) => Number(a.test) - Number(b.test))) {
      const role = l.test ? "Test" : "Caller";
      add(l.from, l.line, role + " · " + name);
      reference(l.from, l.line, role);
    }
    for (const l of links)
      if (
        l.from === seed.doc &&
        l.line >= seed.symbol.line &&
        l.line <= seed.symbol.end
      ) {
        add(l.to, l.symbol.line, "Dependency · " + l.symbol.name);
        reference(l.to, l.symbol.line, "Dependency");
      }
  }
  for (const { block } of matches)
    if (
      block.doc.id !== activeId &&
      !exact.some(
        (d) =>
          d.doc === block.doc &&
          d.symbol.name === seed?.symbol.name &&
          d.doc !== seed.doc,
      )
    )
      candidates.push({ block, reason: "Keyword match" });
  for (const { block: b, reason } of candidates) {
    if (seen.has(b.doc.id) || existing.some((a) => a.source.includes(b.text)))
      continue;
    seen.add(b.doc.id);
    const source = b.text.slice(0, 2000),
      end = b.line + source.split("\n").length - 1;
    snippets.push({
      id: b.doc.id,
      name: pathOf(b.doc) + " · L" + b.line + "–" + end,
      kind: "model",
      language: b.doc.python ? "python" : "qasm",
      source,
      selection: { startLine: b.line, endLine: end },
      truncated: b.text.length > source.length,
      reason,
      workspaceFile: b.doc.file?.workspace_path ?? b.doc.workspacePath,
      ...(snippets.length === 0 && refs.length > 0 ? { references: refs } : {}),
    });
    if (snippets.length >= Math.min(2, 4 - existing.length)) break;
  }
  return snippets;
}
export function manifest(project?: ProjectInfo) {
  return JSON.stringify([
    project?.id,
    project?.snapshot_hash,
    project?.files
      ?.filter((f) => f.kind === "source")
      .map((f) => [f.path, f.revision, f.size]),
  ]);
}
