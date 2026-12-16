import { useState } from "react";
import {
  parseChip,
  pittsburgh,
  demo,
  type Chip,
} from "../state/synthesis-chip";
import type { SynthesisSettings } from "../state/synthesis-recipe";
import { useLocale } from "./Locale";
const storage = "fq-device-library-v1";
export function library(): Chip[] {
  try {
    return JSON.parse(localStorage.getItem(storage) || "[]").map(parseChip);
  } catch {
    return [];
  }
}
export function ChipSelector({
  settings: s,
  update,
}: {
  settings: SynthesisSettings;
  update: (v: SynthesisSettings) => void;
}) {
  const { chinese: cn } = useLocale();
  const [saved, save] = useState(library);
  const [error, warn] = useState("");
  const chips = [pittsburgh, demo, ...saved];
  const index = chips.findIndex(
    (c) => JSON.stringify(c) === JSON.stringify(s.chip),
  );
  if (s.chip && index < 0) chips.push(s.chip);
  const choose = (chip?: Chip) =>
    update({ ...s, chip, fixedLayout: undefined });
  return (
    <div className="fq-chip-picker">
      <label>
        {cn ? "目标芯片" : "Target chip"}
        <select
          aria-label={cn ? "目标芯片" : "Target chip"}
          disabled={!!s.calibration}
          value={!s.chip ? -1 : index < 0 ? chips.length - 1 : index}
          onChange={(e) => {
            warn("");
            choose(chips[Number(e.target.value)]);
          }}
        >
          <option value={-1}>{cn ? "通用拓扑" : "No chip selected"}</option>
          {chips.map((c, i) => (
            <option key={i} value={i}>
              {c.name} · {c.readout.length}Q
            </option>
          ))}
        </select>
      </label>
      {s.chip && (
        <label>
          {cn ? "物理布局" : "Placement"}
          <select
            value={s.fixedLayout ? "fixed" : "auto"}
            onChange={(e) =>
              update({ ...s, fixedLayout: e.target.value === "fixed" })
            }
          >
            <option value="auto">{cn ? "自动优化" : "Automatic"}</option>
            <option value="fixed">{cn ? "原始编号" : "Original order"}</option>
          </select>
        </label>
      )}
      <label className="fq-import-chip">
        {cn ? "导入芯片 JSON" : "Import chip JSON"}
        <input
          type="file"
          accept=".json,application/json"
          disabled={!!s.calibration}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            try {
              if (file.size > 32768) throw Error();
              const chip = parseChip(JSON.parse(await file.text()));
              const list = [chip, ...saved.filter((c) => c.name !== chip.name)];
              localStorage.setItem(storage, JSON.stringify(list));
              save(list);
              choose(chip);
              warn("");
            } catch {
              warn(
                cn
                  ? "导入失败。请使用示例格式、2–16 个连通比特及 0–1 误差率，文件不超过 32 KB。"
                  : "Import failed. Use the sample format, 2–16 connected sites, rates from 0 to 1 and ≤32 KB.",
              );
            }
          }}
        />
      </label>
      <a
        download="chip-example.json"
        href={
          "data:application/json;charset=utf-8," +
          encodeURIComponent(JSON.stringify(demo, null, 2))
        }
      >
        {cn ? "下载示例" : "Sample JSON"}
      </a>
      {index >= 2 && (
        <button
          type="button"
          onClick={() => {
            const list = saved.filter((c) => c.name !== s.chip?.name);
            localStorage.setItem(storage, JSON.stringify(list));
            save(list);
            choose();
          }}
        >
          {cn ? "移出列表" : "Remove chip"}
        </button>
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
