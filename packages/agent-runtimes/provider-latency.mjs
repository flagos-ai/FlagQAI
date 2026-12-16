import { pathToFileURL } from "node:url";
import { resolveModel, providerEndpoint } from "./model-relay.mjs";

// Use only the selected stored route. No user prompt, session or workspace data.
export async function probe({ api, base, key, model }, request = fetch) {
  const anthropic = api === "anthropic-messages";
  const responses = api === "openai-responses";
  const prompt = "Reply only with OK.";
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  const response = await request(providerEndpoint(api, base), {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(60000),
    headers: {
      "Content-Type": "application/json",
      ...(anthropic
        ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
        : { Authorization: "Bearer " + key }),
    },
    body: JSON.stringify({
      model,
      stream: true,
      ...(responses
        ? { input: prompt, max_output_tokens: 128, store: false }
        : { messages: [{ role: "user", content: prompt }], max_tokens: 128 }),
    }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return { error: "HTTP " + response.status };
  }
  let buffer = "",
    size = 0;
  const sse = response.headers
    .get("content-type")
    ?.includes("text/event-stream");
  for await (const chunk of response.body.pipeThrough(
    new TextDecoderStream(),
  )) {
    if ((size += chunk.length) > 262144) break;
    buffer += chunk;
    if (!sse && !buffer.trimStart().startsWith("data:")) continue;
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      const e = JSON.parse(data);
      if (e.error) return { error: "Provider error" };
      const text = anthropic
        ? e.delta?.text
        : responses
          ? e.type === "response.output_text.delta"
            ? e.delta
            : ""
          : e.choices?.[0]?.delta?.content;
      if (typeof text === "string" && text.trim())
        return { firstTextMs: elapsed() };
    }
  }
  return { error: "No streamed text" };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const config = await resolveModel(JSON.parse(process.argv[2]));
    console.log(JSON.stringify(await probe(config)));
  } catch (e) {
    console.log(
      JSON.stringify({
        error:
          e?.name === "TimeoutError" ? "Timeout" : "Check provider settings",
      }),
    );
  }
}
