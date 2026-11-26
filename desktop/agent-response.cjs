// Normalize provider evidence. Never infer a search from prose or a generated URL.
function safeURL(value) {
  try {
    const u = new URL(value);
    return ["https:", "http:"].includes(u.protocol) &&
      !u.username &&
      !u.password &&
      u.href.length <= 4096
      ? u.href
      : null;
  } catch {
    return null;
  }
}
const text = (v, max = 2000) => (typeof v === "string" ? v.slice(0, max) : "");
const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : undefined);
function normalizeResponse(
  data,
  { config, parameters, search = false, elapsed = 0 },
) {
  if (
    !data ||
    typeof data !== "object" ||
    data.error ||
    data.code ||
    ["failed", "incomplete"].includes(data.status)
  )
    throw Error("模型或搜索服务返回错误，请重试或关闭联网搜索");
  const choice = data.choices?.[0] || data.output?.choices?.[0],
    message = choice?.message || {},
    output = Array.isArray(data.output) ? data.output : [];
  const answer =
    typeof message.content === "string"
      ? message.content
      : Array.isArray(message.content)
        ? message.content.map((c) => c.text || "").join("")
        : output
            .filter((i) => i.type === "message")
            .flatMap((i) => i.content || [])
            .filter((i) => i.type === "output_text")
            .map((i) => i.text)
            .join("");
  if (choice?.finish_reason === "length")
    throw Error("回答达到输出上限，请缩小问题范围后重试");
  if (!answer?.trim()) throw Error("模型没有返回可显示的文字");
  if (answer.length > 200000) throw Error("回答过长，请缩小问题范围");
  const sources = new Map();
  function add(s, cited = false) {
    const url = safeURL(s?.url || s?.link);
    if (!url) return;
    const prior = sources.get(url);
    if (sources.size >= 100 && !prior) return;
    sources.set(url, {
      url,
      title: text(s.title, 500) || prior?.title || text(url, 500),
      snippet: text(s.snippet || s.content, 4000) || prior?.snippet || "",
      cited: cited || !!prior?.cited,
    });
  }
  let used = false,
    failed = false;
  for (const step of message.server_tool_calls || [])
    for (const call of step.calls || []) {
      if (call.status === "completed") used = true;
      if (call.status === "failed") failed = true;
      for (const s of call.sources || []) add(s);
      if (call.page) add(call.page);
    }
  for (const call of output.filter((i) => i.type === "web_search_call")) {
    if (call.status === "completed") used = true;
    if (call.status === "failed") failed = true;
    for (const s of call.action?.sources || []) add(s);
    if (call.page) add(call.page);
  }
  for (const s of data.search_info?.search_results ||
    data.output?.search_info?.search_results ||
    [])
    add(s);
  for (const s of data.web_search || []) add(s);
  const annotations = [
    ...(message.annotations || []),
    ...output
      .filter((i) => i.type === "message")
      .flatMap((i) => (i.content || []).flatMap((c) => c.annotations || [])),
  ];
  for (const a of annotations)
    if (a.type === "url_citation") add(a.url_citation || a, true);
  const usage = data.usage || {},
    tools = usage.server_tool_use || {};
  if (
    Object.values(tools).some((v) => typeof v === "number" && v > 0) ||
    sources.size ||
    usage.x_tools?.search?.count > 0
  )
    used = true;
  const reasoningTokens = count(
    usage.completion_tokens_details?.reasoning_tokens ??
      usage.output_tokens_details?.reasoning_tokens ??
      usage.output_tokens_details?.thinking_tokens,
  );
  return {
    answer,
    run: {
      version: 1,
      model: text(data.model || config.model, 200),
      adapter: config.adapter || "auto",
      parameters,
      elapsedMs: Math.round(elapsed),
      search: {
        requested: search,
        status: !search
          ? "off"
          : failed
            ? "failed"
            : used
              ? "used"
              : "not_reported",
      },
      webSources: [...sources.values()],
      usage: {
        inputTokens: count(usage.prompt_tokens ?? usage.input_tokens),
        outputTokens: count(usage.completion_tokens ?? usage.output_tokens),
        reasoningTokens,
      },
      reasoningReported: !!message.reasoning_content || reasoningTokens > 0,
      finishReason: text(choice?.finish_reason || data.status, 50),
    },
  };
}
async function readResponse(response) {
  if (!response.headers?.get("content-type")?.includes("text/event-stream"))
    return response.json();
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let buffer = "",
    bytes = 0,
    finished = false,
    result = { choices: [{ message: { content: "", reasoning_content: "" } }] };
  function event(frame) {
    for (const line of frame.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      const value = line.slice(5).trim();
      if (value === "[DONE]") {
        finished = true;
        continue;
      }
      if (!value) continue;
      const data = JSON.parse(value);
      if (data.error || data.code) throw Error("模型或搜索服务返回错误");
      if (data.usage) result.usage = data.usage;
      if (data.model) result.model = data.model;
      const searchInfo = data.search_info || data.output?.search_info;
      if (searchInfo?.search_results?.length)
        result.search_info = {
          search_results: [
            ...(result.search_info?.search_results || []),
            ...searchInfo.search_results,
          ],
        };
      if (data.web_search) result.web_search = data.web_search;
      const c = data.choices?.[0] || data.output?.choices?.[0];
      if (c) {
        const delta = c.delta || c.message || {},
          m = result.choices[0].message;
        m.content += Array.isArray(delta.content)
          ? delta.content.map((c) => c.text || "").join("")
          : delta.content || "";
        if (delta.reasoning_content) m.reasoning_content = "reported";
        if (delta.annotations)
          m.annotations = [...(m.annotations || []), ...delta.annotations];
        if (delta.server_tool_calls)
          m.server_tool_calls = [
            ...(m.server_tool_calls || []),
            ...delta.server_tool_calls,
          ];
        if (c.finish_reason && c.finish_reason !== "null") {
          finished = true;
          result.choices[0].finish_reason = c.finish_reason;
        }
      }
    }
  }
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 16000000) throw Error("响应过大，请缩小范围");
      buffer += decoder.decode(value, { stream: true });
      let match;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        event(buffer.slice(0, match.index));
        buffer = buffer.slice(match.index + match[0].length);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) event(buffer);
    if (!finished) throw Error("连接提前结束，回答不完整，请重试");
    return result;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
module.exports = { safeURL, normalizeResponse, readResponse };
