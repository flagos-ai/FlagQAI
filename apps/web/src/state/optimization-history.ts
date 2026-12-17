import type { SearchPlan } from "../components/SynthesisFrontier";
import type { Resource, searchSettings } from "./synthesis-explore";

export type SearchRecord = {
  id: string;
  time: number;
  name: string;
  agent: string;
  priority: Resource;
  scope: Parameters<typeof searchSettings>[1];
  limit: number;
  rounds: number;
  count: number;
  best: number;
  failures: string[];
  status:
    | "checkpoint"
    | "completed"
    | "stopped"
    | "plateau"
    | "duplicate"
    | "failed";
};
function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("flagqai-synthesis-history", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("searches", { keyPath: "id" });
      request.result.createObjectStore("plans");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}
// Commit each verified plan with its summary, so a reload never exposes a
// candidate without its circuit. Keep the summary list cheap to read.
async function transaction<T>(
  write: boolean,
  action: (tx: IDBTransaction) => IDBRequest<T>,
) {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(
        ["searches", "plans"],
        write ? "readwrite" : "readonly",
      );
      tx.onabort = () => reject(tx.error);
      try {
        const request = action(tx);
        tx.oncomplete = () => resolve(request.result);
      } catch (e) {
        tx.abort();
        reject(e);
      }
    });
  } finally {
    db.close();
  }
}
export async function saveSearch(record: SearchRecord, plan?: SearchPlan) {
  await transaction(true, (tx) => {
    if (plan) tx.objectStore("plans").put(plan, [record.id, plan.index]);
    return tx.objectStore("searches").put(record);
  });
}
export async function listSearches(): Promise<SearchRecord[]> {
  const items: SearchRecord[] = await transaction(false, (tx) =>
    tx.objectStore("searches").getAll(),
  );
  return items.sort((a, b) => b.time - a.time);
}
export async function loadPlans(record: SearchRecord): Promise<SearchPlan[]> {
  const plans: SearchPlan[] = await transaction(false, (tx) =>
    tx
      .objectStore("plans")
      .getAll(IDBKeyRange.bound([record.id, 0], [record.id, record.count])),
  );
  if (
    plans.length !== record.count + 1 ||
    plans.some(
      (p, i) =>
        p.index !== i ||
        !p.program.compiled ||
        p.settings.input !== "polynomial",
    )
  )
    throw Error("Incomplete history");
  // Each plan was cloned separately. Reunite the identical chip descriptor
  // for the reference-based eligibility check.
  const chip = plans[0].settings.chip;
  for (const p of plans) {
    if (JSON.stringify(p.settings.chip) !== JSON.stringify(chip))
      throw Error("Incompatible chip");
    p.settings.chip = chip;
  }
  return plans;
}
export type PlanRef = { id: string; index: number };
export function readPlan(ref: PlanRef): Promise<SearchPlan | undefined> {
  return transaction(false, (tx) =>
    tx.objectStore("plans").get([ref.id, ref.index]),
  );
}
