import type { ProjectInfo } from "./project-workspace";
import { pathIssue } from "./project-picker.ts";

export function pastePaths(project: ProjectInfo, paths: string[], folder: string, directory?: string[]) {
  if (project.truncated && !directory)
    throw Error("Too many files for this project.");
  const taken = new Set(directory ?? [...(project.folders ?? []), ...(project.files ?? []).map(f => f.path), ...(project.documents ?? []).map(f => f.path)]);
  return paths.map(path => {
    const name = path.slice(path.lastIndexOf("/") + 1);
    const dot = name.lastIndexOf(".");
    const base = (folder ? folder + "/" : "") + name.slice(0, dot);
    const ext = name.slice(dot);
    let result = base + ext;
    for (let i = 1; taken.has(result); i++)
      result = base + "_copy" + (i === 1 ? "" : "_" + i) + ext;
    if (pathIssue(result, true)) throw Error("Invalid copy destination: " + result);
    taken.add(result);
    return result;
  });
}
