export async function githubRequest<T>(
  action: string,
  params: object = {},
): Promise<T> {
  const response = await fetch("/api/github", {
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
  const value = await response.json();
  if (!response.ok) throw Error(value.error);
  return value;
}
