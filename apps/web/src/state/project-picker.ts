import { documentLanguage } from "./document-language.ts";
const reserved = new Set([
  "node_modules",
  "vendor",
  "__pycache__",
  "venv",
  "dist",
  "build",
  "site-packages",
]);

export function projectTarget(root: string, folder: string, input: string) {
  const value = input.replace(/\/+$/, "");
  if (input.startsWith("/")) {
    if (!root) return null;
    if (value === root) return ".";
    const prefix = root === "/" ? "/" : root + "/";
    return value.startsWith(prefix) ? value.slice(prefix.length) : null;
  }
  if (!value || value === ".") return folder;
  return folder === "." ? value : folder + "/" + value;
}

export function pathIssue(path: string | null, file = false) {
  if (path === null) return "outside";
  if (!file && path === ".") return;
  if ([...path].length > 240) return "length";
  if (
    path
      .split("/")
      .some(
        (part) =>
          !part.trim() ||
          part.startsWith(".") ||
          reserved.has(part) ||
          /[\\:\x00-\x1f]/.test(part),
      )
  )
    return "invalid";
  if (file && (!path.split("/").at(-1)?.includes(".") || !documentLanguage(path))) return "extension";
}

export function pathHint(issue: ReturnType<typeof pathIssue>, cn: boolean) {
  switch (issue) {
    case "outside":
      return cn
        ? "请选择当前工作区内的文件夹。"
        : "Choose a folder inside this workspace.";
    case "length":
      return cn
        ? "路径不能超过 240 个字符。"
        : "Use a path of at most 240 characters.";
    case "invalid":
      return cn
        ? "请用 / 分隔名称，避开隐藏目录、依赖目录和上级路径。"
        : "Separate names with /. Avoid hidden, dependency and parent folders.";
    case "extension":
      return cn
        ? "请选择支持的文件扩展名。"
        : "Choose a supported file extension.";
  }
}
