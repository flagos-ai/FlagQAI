import type { Vault } from "../state/credentials.ts";
export type Snapshot = { revision: string; vault: Vault };
export async function systemCredentials(change?: Snapshot): Promise<Snapshot> {
  const response = await fetch("/api/credentials", {
    method: "POST",
    redirect: "error",
    mode: "same-origin",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "X-FlagQAI-Workspace": "credentials",
    },
    body: JSON.stringify(change ?? {}),
  });
  if (!response.ok) throw Error(String(response.status));
  const result = await response.json();
  if (
    typeof result?.revision !== "string" ||
    !Array.isArray(result.vault?.accounts) ||
    !Array.isArray(result.vault?.templates)
  )
    throw Error("invalid");
  return result;
}
