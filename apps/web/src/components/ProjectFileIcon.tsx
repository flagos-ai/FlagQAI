import { UIIcon } from "./UIIcon";

export function ProjectFileIcon({ path }: { path: string }) {
  const name = /\.(qasm|fqx)$/i.test(path)
    ? "circuit"
    : /\.py$/i.test(path) ? "code" : "file";
  return (
    <span aria-hidden="true" className="fq-project-file-kind" data-icon={name}>
      <UIIcon name={name} size={14} />
    </span>
  );
}
