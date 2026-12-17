export async function request<T>(
  action: string,
  params: object = {},
): Promise<T> {
  const response = await fetch("/api/quafu", {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "X-FlagQAI-Workspace": "credentials",
    },
    body: JSON.stringify({ action, ...params }),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}
