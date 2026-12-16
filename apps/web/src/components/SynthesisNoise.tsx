import { useState, useEffect } from "react";
import { pythonAPI } from "../api/python-runs";
import { noiseReport, percent, snapshotDate } from "../state/synthesis-noise";

export function SynthesisNoise({
  cn,
  runId,
  logs,
}: {
  cn: boolean;
  runId?: string;
  logs?: { text: string }[];
}) {
  const [saved, setSaved] = useState<ReturnType<typeof noiseReport> | null>();
  const report = noiseReport(logs) ?? saved;
  useEffect(() => {
    if (!runId || logs) return;
    const abort = new AbortController();
    pythonAPI
      .read(runId, abort.signal)
      .then((r) => setSaved(noiseReport(r.logs) ?? null))
      .catch(() => {
        if (!abort.signal.aborted) setSaved(null);
      });
    return () => abort.abort();
  }, [runId, logs]);
  if (!report)
    return (
      <p>
        {!logs && runId && saved === undefined
          ? cn
            ? "读取模拟结果…"
            : "Loading simulation…"
          : cn
            ? "没有噪声数据，请重新综合。"
            : "Noise data unavailable. Synthesize again."}
      </p>
    );
  const { series, count, tvd } = report;
  return (
    <section className="fq-noise">
      <strong>IBM FakePittsburgh · {snapshotDate}</strong>
      <span>
        {cn ? "原生门" : "Native gates"} {count} · TVD {percent(tvd)}
      </span>
      <div className="fq-probs">
        {(cn
          ? ["基态", "理想", "门噪声", "门 + 读出"]
          : ["State", "Ideal", "Gate noise", "Gates + readout"]
        ).map((h) => (
          <b key={h}>{h}</b>
        ))}
        {series[0].map((_, i) => (
          <div key={i}>
            <code>
              {i.toString(2).padStart(Math.log2(series[0].length), "0")}
            </code>
            {series.map((a, k) => (
              <span key={k}>
                <i style={{ width: percent(a[i]) }} />
                {percent(a[i])}
              </span>
            ))}
          </div>
        ))}
      </div>
      <small>
        {cn
          ? "历史快照模拟 · 门退极化与独立读出误差。TVD 衡量最终分布与理想分布的距离，越小越好。"
          : "Snapshot simulation · Depolarizing gates and independent readout errors. TVD measures the final distribution’s distance from ideal. Lower is better."}
      </small>
    </section>
  );
}
