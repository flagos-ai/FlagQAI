export async function sourceControlRequest<T>(
  projectId: string,
  action: string,
  data: object = {},
  signal?: AbortSignal,
): Promise<T> {
  const r = await fetch(
    "/api/projects/" + encodeURIComponent(projectId) + "/source-control",
    {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...data }),
    },
  );
  if (r.status === 404)
    throw Error(
      "This server does not have Source Control. Restart the Web service.",
    );
  const body = await r.json();
  if (!r.ok) throw Object.assign(Error(body.error ?? "Could not complete operation."), {status: r.status});
  return body;
}
