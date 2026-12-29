import { useLocale } from "./Locale";
import { useEffect, useState } from "react";
import type { AgentConversation } from "../hooks/useAgentConversation";
import { useAutoCompaction } from "../hooks/useAutoCompaction";
import { Modal } from "./Modal";
import { CloseButton } from "./CloseButton";
export function AgentAutoCompaction({
  agent,
  onClose,
}: {
  agent: AgentConversation;
  onClose: () => void;
}) {
  const { t: tr } = useLocale();
  const { policy, setPolicy, error } = useAutoCompaction(agent.session?.id);
  const [enabled, setEnabled] = useState(false),
    [threshold, setThreshold] = useState("80"),
    [saving, setSaving] = useState(false),
    [notice, setNotice] = useState("");
  useEffect(() => {
    if (policy) {
      setEnabled(policy.enabled);
      setThreshold(String(Math.round(policy.thresholdRatio * 100)));
    }
  }, [policy]);
  const locked =
    saving ||
    agent.busy ||
    agent.sending ||
    agent.view.working ||
    !!agent.view.context?.compaction ||
    !!Object.keys(agent.view.permissions).length ||
    !!Object.keys(agent.view.questions).length;
  const valid = /^\d+$/.test(threshold) && +threshold >= 50 && +threshold <= 95;
  const save = async () => {
    if (!policy || locked || !valid) return;
    setSaving(true);
    setNotice("");
    const updated = await agent.setCompactionPolicy({
      enabled,
      thresholdRatio: +threshold / 100,
    });
    if (updated) {
      setPolicy(updated);
      setNotice(tr("Saved to this session's native policy."));
    } else setNotice(tr("Not saved. Check the session status and retry."));
    setSaving(false);
  };
  return (
    <Modal
      className="fq-auto-compaction-dialog"
      label={tr("Automatic context compaction")}
      onClose={onClose}
    >
      <header>
        <h2>{tr("Automatic compaction")}</h2>
        <CloseButton
          label={tr("Close compaction settings")}
          onClick={onClose}
        />
      </header>
      <div className="fq-auto-current">
        {tr("Current")}{" "}
        {policy
          ? `${policy.enabled ? tr("On") : tr("Off")} · ${Math.round(policy.thresholdRatio * 100)}%`
          : error
            ? tr("Unavailable")
            : tr("Loading…")}
      </div>
      {error && <p role="alert">{error}</p>}
      <label className="fq-auto-toggle">
        <span>{tr("Automatically compact context")}</span>
        <input
          type="checkbox"
          role="switch"
          aria-label={tr("Automatic compaction")}
          checked={enabled}
          disabled={!policy || locked}
          onChange={(event) => {
            setEnabled(event.target.checked);
            setNotice("");
          }}
        />
      </label>
      <label className="fq-auto-threshold">
        {tr("Compaction threshold")}
        <input
          type="number"
          min="50"
          max="95"
          step="1"
          aria-label={tr("Compaction threshold percent")}
          value={threshold}
          disabled={!policy || locked}
          onChange={(event) => {
            setThreshold(event.target.value);
            setNotice("");
          }}
        />
        <span>%</span>
      </label>
      <footer>
        <span role="status">{notice}</span>
        <button
          title={tr("Summarization may use model tokens")}
          onClick={() => void save()}
          disabled={!policy || locked || !valid}
        >
          {saving ? tr("Saving…") : tr("Save")}
        </button>
      </footer>
    </Modal>
  );
}
