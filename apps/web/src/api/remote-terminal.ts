export async function postTerminal(data: object, signal?: AbortSignal) {
  const r = await fetch("/api/remote-terminal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    signal,
  });
  if (!r.ok) throw Error((await r.json()).error || "SSH session unavailable");
  return r;
}
