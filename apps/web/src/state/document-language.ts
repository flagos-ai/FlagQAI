const languages: Record<string, [string, string]> = {
  py: ["python", "Python"],
  qasm: ["qasm", "OpenQASM"],
  ts: ["typescript", "TypeScript"],
  tsx: ["typescript", "TypeScript JSX"],
  js: ["javascript", "JavaScript"],
  jsx: ["javascript", "JavaScript JSX"],
  mjs: ["javascript", "JavaScript"],
  cjs: ["javascript", "JavaScript"],
  css: ["css", "CSS"],
  html: ["html", "HTML"],
  md: ["markdown", "Markdown"],
  rs: ["rust", "Rust"],
  go: ["go", "Go"],
  c: ["c", "C"],
  h: ["c", "C"],
  cpp: ["cpp", "C++"],
  hpp: ["cpp", "C++"],
};
export function isTextDocument(path: string) {
  return !!documentLanguage(path) && !/\.(py|qasm)$/i.test(path);
}
export function documentLanguage(path: string) {
  const suffix = path.split(".").at(-1)?.toLowerCase() ?? "";
  return Object.hasOwn(languages, suffix) ? languages[suffix] : undefined;
}
