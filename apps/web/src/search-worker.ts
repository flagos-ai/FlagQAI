import { matcher, type Options, type Group } from "./state/text-search";
import type { SourceDoc } from "./state/project-index";
import { projectsAPI } from "./api/projects";

async function search({
  docs,
  project,
  options,
  extra,
  missing,
}: {
  docs: SourceDoc[];
  project?: string;
  options: Options;
  extra?: string[];
  missing: number;
}) {
  const { find, accepts } = matcher(options);
  const open = new Set(
    docs.filter((d) => d.projectId === project).map((d) => d.path ?? d.name),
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
    if (groups.length) postMessage({ groups, missing });
    return true;
  }
  if (!scan(docs.filter((d) => accepts(d.path ?? d.name)))) return;
  if (project) {
    const { paths, errors } = extra
      ? { paths: extra, errors: [] }
      : await projectsAPI.names(project);
    missing += errors?.length ?? 0;
    const files = paths.filter(
      (p) => !/\.fqx$/i.test(p) && !open.has(p) && accepts(p),
    );
    let progress = performance.now();
    for (let i = 0; i < files.length;) {
      const batch = await projectsAPI.searchFiles(
        project,
        files.slice(i, i + 32),
        undefined,
        true,
      );
      const consumed = batch.files.length + batch.skipped.length;
      if (!consumed) throw Error("Search returned an empty batch.");
      i += consumed;
      missing += batch.skipped.length;
      if (performance.now() - progress > 1000) {
        postMessage({ missing });
        progress = performance.now();
      }
      if (
        !scan(
          batch.files.map((file) => ({
            id: file.id,
            name: file.path,
            path: file.path,
            document:
              !/\.(py|qasm)$/i.test(file.path) ||
              new TextEncoder().encode(file.source).length > 32768,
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
