import { matcher, type Options, type Group } from "./state/text-search";
import type { SourceDoc } from "./state/project-index";
import { projectsAPI } from "./api/projects";

async function search({
  docs,
  project,
  options,
  missing,
}: {
  docs: SourceDoc[];
  project?: string;
  options: Options;
  missing: number;
}) {
  const { find, accepts } = matcher(options);
  const open = new Set(
    docs.filter((d) => d.projectId === project).map((d) => d.path),
  );
  let count = 0,
    size = 0;
  function scan(batch: SourceDoc[]) {
    const groups: Group[] = [];
    for (const doc of batch) {
      const hits = find(doc.source, 20001 - count);
      if (!hits.length) continue;
      count += hits.length;
      size += doc.source.length;
      if (count > 20000 || size > 16000000) {
        postMessage({ limited: true, missing, groups, done: true });
        return false;
      }
      groups.push({ doc, hits });
    }
    postMessage({ groups, missing });
    return true;
  }
  if (!scan(docs.filter((d) => accepts(d.path ?? d.name)))) return;
  if (project) {
    const { paths, errors } = await projectsAPI.names(project);
    missing += errors?.length ?? 0;
    const files = paths.filter(
      (p) => /\.(py|qasm)$/i.test(p) && !open.has(p) && accepts(p),
    );
    for (let i = 0; i < files.length; i += 32) {
      const batch = await projectsAPI.searchFiles(
        project,
        files.slice(i, i + 32),
      );
      missing += batch.skipped.length;
      if (
        !scan(
          batch.files.map((file) => ({
            id: file.id,
            name: file.path,
            source: file.source,
            file,
            projectId: project,
            python: /\.py$/i.test(file.path),
          })),
        )
      )
        return;
    }
  }
  postMessage({ done: true, missing });
}
self.onmessage = (e) =>
  search(e.data).catch((e) => postMessage({ error: e.message, done: true }));
