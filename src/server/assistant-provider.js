import { aiFault } from "./ai-policy.js";
export async function assistantProvider(env, request) {
  if (typeof env.AI_PROVIDER === "function") return env.AI_PROVIDER(request);
  const response = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + env.DEEPSEEK_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: request.model,
      messages: request.messages,
      max_tokens: request.max_tokens,
      stream: false,
      ...(request.tools.length
        ? { tools: request.tools, tool_choice: "auto" }
        : {}),
    }),
    signal: request.signal,
  });
  if (!response.ok) throw aiFault("provider_http_" + response.status);
  const reader = response.body?.getReader();
  if (!reader) throw Error("model_protocol");
  const chunks = [];
  let size = 0;
  for (;;) {
    const row = await reader.read();
    if (row.done) break;
    size += row.value.length;
    if (size > 2 * 1024 * 1024) {
      await reader.cancel();
      throw Error("model_protocol");
    }
    chunks.push(row.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.length;
  }
  const data = JSON.parse(new TextDecoder().decode(bytes)),
    message = data.choices?.[0]?.message;
  if (!message) throw Error("model_protocol");
  return { ...message, tokens: data.usage ?? {} };
}
