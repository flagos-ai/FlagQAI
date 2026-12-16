import { useState } from "react";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
import { CodeDiff } from "./CodeDiff";
import { rollbackBlock } from "../state/checkpoints";
import type { WorkspaceState } from "../contracts/quantum-workspace";
export function Checkpoints({
  state,
  close,
  restore,
}: {
  state: WorkspaceState;
  close: () => void;
  restore: (id: number) => void;
}) {
  const points = state.checkpoints ?? [];
  const [id, setId] = useState(points[0]?.id);
  const point = points.find((p) => p.id === id) ?? points[0];
  const reason = point && rollbackBlock(state, point);
  return (
    <Modal label="Checkpoints" className="fq-checkpoints" onClose={close}>
      <header>
        <strong>Checkpoints</strong>
        <CloseButton label="Close checkpoints" onClick={close} />
      </header>
      <p>Restore all drafts in a change together. Disk files stay untouched.</p>
      {point ? (
        <>
          <section>
            <nav aria-label="Saved checkpoints">
              {points.map((p) => (
                <button
                  key={p.id}
                  aria-pressed={p === point}
                  onClick={() => setId(p.id)}
                >
                  <strong>
                    {p.label} · {p.files.length}
                  </strong>
                  <span>{p.files[0].name}</span>
                  <small>{new Date(p.time).toLocaleString()}</small>
                </button>
              ))}
            </nav>
            <div className="fq-restore-files" key={point.id}>
              {point.files.map((file) => (
                <section key={file.id}>
                  <h4>{file.name}</h4>
                  <CodeDiff
                    before={file.after}
                    after={file.source}
                    language={file.language}
                    beforeLabel="After edit"
                    afterLabel="Restored draft"
                  />
                </section>
              ))}
            </div>
          </section>
          <footer>
            <span role="status">{reason || "Ready to restore"}</span>
            <button
              className="primary"
              disabled={!!reason}
              onClick={() => restore(point.id)}
            >
              Restore drafts
            </button>
          </footer>
        </>
      ) : (
        <p>AI edits and updates to open linked files will appear here.</p>
      )}
    </Modal>
  );
}
