const { providerFor, reasoningParameters } = require("./model-catalog.cjs");
function dashscopeSearch(config, messages, reasoning) {
  const url = new URL(config.endpoint);
  if (providerFor(config.endpoint) !== "qwen")
    throw Error(
      "百炼联网来源需要官方 DashScope 接口，请使用官方地址；该中转地址暂不支持原生来源",
    );
  if (/omni/.test(config.model))
    throw Error("当前暂不支持 Omni 的联网协议，请选择普通千问模型");
  const multimodal = /^(qwen4|qwen3\.[568]|qwen3\.7-(plus|flash)|qwen-vl)/.test(
    config.model,
  );
  url.pathname =
    "/api/v1/services/aigc/" +
    (multimodal ? "multimodal-generation" : "text-generation") +
    "/generation";
  const converted = messages.map((m) => ({
    ...m,
    content: multimodal
      ? Array.isArray(m.content)
        ? m.content.map((c) =>
            c.type === "text" ? { text: c.text } : { image: c.image_url.url },
          )
        : [{ text: m.content }]
      : m.content,
  }));
  if (!multimodal && converted.some((m) => Array.isArray(m.content)))
    throw Error("该百炼模型的原生接口不支持图片，请选择多模态模型");
  return {
    endpoint: url.href,
    headers: { "X-DashScope-SSE": "enable" },
    body: {
      model: config.model,
      input: { messages: converted },
      parameters: {
        ...reasoning,
        enable_search: true,
        search_options: { enable_source: true },
        result_format: "message",
        incremental_output: true,
      },
    },
  };
}
function requestPlan(config, messages, { search = false, json = false } = {}) {
  const provider = providerFor(config.endpoint, config.adapter),
    reasoning = reasoningParameters(config);
  let endpoint = config.endpoint,
    headers = {},
    body = { model: config.model, messages, stream: false, ...reasoning };
  if (provider === "qwen") {
    body.stream = true;
    body.stream_options = { include_usage: true };
  }
  if (search) {
    if (
      (provider === "deepseek" && config.model === "deepseek-v4-pro") ||
      provider === "openai"
    ) {
      endpoint = endpoint.replace(/\/chat\/completions$/, "/responses");
      body = {
        model: config.model,
        input: messages.map((m) => ({
          ...m,
          content: Array.isArray(m.content)
            ? m.content.map((c) =>
                c.type === "text"
                  ? { type: "input_text", text: c.text }
                  : { type: "input_image", image_url: c.image_url.url },
              )
            : m.content,
        })),
        tools: [{ type: "web_search" }],
        include: ["web_search_call.action.sources"],
        store: false,
      };
      if (config.reasoning && config.reasoning !== "default")
        body.reasoning = { effort: config.reasoning };
    } else if (provider === "deepseek")
      body.tools = [
        { type: "deepseek_web_search" },
        { type: "deepseek_read_url" },
      ];
    else if (provider === "qwen") {
      const plan = dashscopeSearch(config, messages, reasoning);
      endpoint = plan.endpoint;
      body = plan.body;
      headers = plan.headers;
    } else if (provider === "zhipu")
      body.tools = [
        {
          type: "web_search",
          web_search: {
            enable: true,
            search_engine: "search_std",
            search_result: true,
          },
        },
      ];
    else
      throw Error(
        "当前接口尚未配置原生联网搜索协议，请在模型设置中选择参数协议",
      );
  }
  if (json) {
    if (search) throw Error("联网搜索不能与强制 JSON 输出同时使用");
    body.response_format = { type: "json_object" };
  }
  const parameters = { model: body.model },
    controls = body.parameters || body;
  for (const key of [
    "thinking",
    "reasoning_effort",
    "reasoning",
    "enable_thinking",
    "thinking_budget",
    "tools",
    "enable_search",
    "search_options",
  ])
    if (controls[key] !== undefined)
      parameters[key] = structuredClone(controls[key]);
  return { endpoint, body, parameters, headers };
}
module.exports = { requestPlan };
