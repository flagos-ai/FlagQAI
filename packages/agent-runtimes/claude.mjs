import { randomUUID } from "node:crypto";

export function claudeProviderOptions(provider) {
  if (!provider) return {};
  const env = { ...process.env };
  for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "ANTHROPIC_UNIX_SOCKET", "ANTHROPIC_MODEL",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL",
    "ANTHROPIC_DEFAULT_FABLE_MODEL"]) delete env[name];
  const base = provider.baseURL.replace(/\/v1$/, "");
  env.ANTHROPIC_BASE_URL = base;
  const auth = provider.kind === "catalog" ? "ANTHROPIC_API_KEY" : "ANTHROPIC_AUTH_TOKEN";
  env[auth] = provider.apiKey || "local-no-key";
  return { env, model: provider.models[0], settings: { env: { ANTHROPIC_BASE_URL: base } } };
}

export function claudeDriver(binary, sdk, quantum) {
  const configured = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
  return {
    id: "claude",
    label: "Claude Code",
    async detect(provider) {
      const installed = Boolean(binary && sdk?.query);
      const ready = Boolean(provider) || configured();
      return {
        installed, auth: ready ? "ok" : "missing",
        hint: !installed ? "Install Claude Code and the Claude Agent SDK."
          : ready ? "Uses the saved FlagQAI provider or local Anthropic API configuration."
            : "Save a provider below to start a Claude Code chat.",
      };
    },
    async connect(cwd, output, provider) {
      let active;
      return {
        async run(text, signal, selectedModel) {
          const id = output.nativeId || randomUUID();
          const abortController = new AbortController();
          const abort = () => abortController.abort();
          signal.addEventListener("abort", abort);
          if (signal.aborted) abort();
          const resume = Boolean(output.nativeId);
          async function* prompt() {
            yield { type: "user", message: { role: "user", content: text }, parent_tool_use_id: null, session_id: id };
          }
          let completed = false;
          let attempt;
          try {
            active = sdk.query({
              prompt: prompt(),
              options: {
                cwd, abortController, pathToClaudeCodeExecutable: binary,
                settingSources: [], permissionMode: "default", includePartialMessages: true,
                allowDangerouslySkipPermissions: false,
                ...claudeProviderOptions(provider),
                ...(selectedModel ? { model: selectedModel } : {}),
                ...(resume ? { resume: id } : { sessionId: id }),
                // Only the local executable path travels in MCP arguments. Gateway credentials stay in the environment.
                ...(quantum ? { mcpServersDelivery: "argv",
                  mcpServers: { flagquantum: { command: quantum } } } : {}),
                canUseTool: async (name, input, options) => {
                  const allow = await output.approve(name, input, options.decisionReason, options.toolUseID);
                  return allow ? { behavior: "allow", updatedInput: input } :
                    { behavior: "deny", message: "Permission declined in FlagQAI." };
                },
              },
            });
            for await (const item of active) {
              if (item.type === "system" && item.subtype === "init" && !resume)
                await output.setNativeId(item.session_id);
              if (item.type === "stream_event") {
                const event = item.event;
                if (event.type === "message_start") {
                  attempt = event.message.id;
                  output.assistantStart(attempt);
                } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
                  if (attempt) output.delta(attempt, event.delta.text);
                }
              }
              if (item.type === "assistant") {
                const message = item.message;
                const content = message.content.filter(block => block.type === "text").map(block => block.text).join("\n");
                output.assistant(message.id, content, message.model);
                for (const block of message.content) {
                  if (block.type !== "tool_use") continue;
                  output.call(block.id, block.name, block.input);
                }
              }
              if (item.type === "user" && Array.isArray(item.message.content)) {
                for (const block of item.message.content) {
                  if (block.type === "tool_result") output.result(block.tool_use_id, block.content, block.is_error === true);
                }
              }
              if (item.type === "result") completed = item.subtype === "success" && !item.is_error;
            }
          } finally {
            signal.removeEventListener("abort", abort);
            active?.close();
            active = undefined;
          }
          if (!completed && !signal.aborted) throw new Error("Claude Code did not complete");
        },
        async close() { active?.close(); },
      };
    },
  };
}
