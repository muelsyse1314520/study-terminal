const presets = [
  { id: "deepseek", name: "DeepSeek", baseURL: "https://api.deepseek.com" },
  { id: "openai", name: "OpenAI", baseURL: "https://api.openai.com/v1" },
  {
    id: "qwen",
    name: "通义千问 · 百炼",
    baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  },
  {
    id: "zhipu",
    name: "智谱 GLM",
    baseURL: "https://open.bigmodel.cn/api/paas/v4",
  },
  { id: "custom", name: "自定义兼容接口", baseURL: "" },
];
const effortValues = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
];
const knownReasoningModels = new Set([
  "o1",
  "o3",
  "o3-mini",
  "o4-mini",
  "gpt-5",
  "gpt-5-mini",
  "gpt-5-nano",
  "gpt-5.1",
  "gpt-5.2",
  "gpt-5.4",
  "gpt-5.5",
  "gpt-5.6-terra",
  "gpt-6-astra",
  "gpt-6-sol",
  "gpt-6-luna",
  "gpt-6.1-sol",
  "gpt-6.2-astra",
  "gpt-6.2-sol",
]);
const adapters = ["auto", "deepseek", "qwen", "zhipu", "openai", "custom"];
function providerFor(endpoint, adapter = "auto") {
  if (!adapters.includes(adapter)) throw Error("接口协议无效");
  if (adapter !== "auto") return adapter;
  try {
    const host = new URL(endpoint).hostname;
    return host === "api.deepseek.com"
      ? "deepseek"
      : host === "api.openai.com"
        ? "openai"
        : host === "open.bigmodel.cn"
          ? "zhipu"
          : [
                "dashscope.aliyuncs.com",
                "dashscope-intl.aliyuncs.com",
                "dashscope-us.aliyuncs.com",
              ].includes(host) || host.endsWith(".maas.aliyuncs.com")
            ? "qwen"
            : "custom";
  } catch {
    return "custom";
  }
}
function describeModel(endpoint, id, metadata, adapter = "auto") {
  const provider = providerFor(endpoint, adapter);
  let levels = [],
    source = "unknown",
    reasoningMode = "effort";
  const declared = metadata?.effort?.supported_levels;
  if (Array.isArray(declared)) {
    levels = [...new Set(declared.filter((v) => effortValues.includes(v)))];
    source = "api";
  } else if (
    provider === "deepseek" &&
    /^(deepseek-flash|deepseek-v4-(pro|flash|flash-vision-exp))$/.test(id)
  ) {
    levels = ["low", "high", "max"];
    source = "known";
  } else if (
    provider === "qwen" &&
    /^(qwen3\.8|qwen4)/.test(id) &&
    !/(omni|instruct|coder|embedding|rerank)/.test(id)
  ) {
    levels = [
      ...(id === "qwen3.8-2.4t-a95b" ? [] : ["none"]),
      "low",
      "high",
      "xhigh",
    ];
    source = "known";
    reasoningMode = "qwen-effort";
  } else if (
    provider === "qwen" &&
    /^(qwen3(?:\.|-|$)|qwen-plus|qwen-turbo|qwq)/.test(id) &&
    !/(omni|instruct|coder|embedding|rerank)/.test(id)
  ) {
    levels = [
      ...(id.includes("thinking") || id.startsWith("qwq") ? [] : ["none"]),
      "low",
      "medium",
      "high",
    ];
    source = "known";
    reasoningMode = "budget";
  } else if (provider === "zhipu" && /^glm-(4\.[567]|5)/i.test(id)) {
    levels = /^glm-5\.3/i.test(id)
      ? ["low", "high", "max"]
      : /^glm-5\.2/i.test(id)
        ? ["none", "high", "max"]
        : ["none", "enabled"];
    source = "known";
    reasoningMode = "thinking";
  } else if (knownReasoningModels.has(id.replace(/-\d{4}-\d{2}-\d{2}$/, ""))) {
    // A conservative common subset; metadata can expose additional supported levels.
    levels = ["low", "medium", "high"];
    source = "known";
  }
  if (provider === "deepseek" && levels.length && !levels.includes("none"))
    levels.unshift("none");
  return {
    id,
    name: typeof metadata?.name === "string" ? metadata.name.slice(0, 200) : id,
    levels: ["default", ...levels],
    source,
    reasoningMode,
    levelLabels:
      reasoningMode === "budget"
        ? {
            low: "低 · 2,048 tokens",
            medium: "中 · 8,192 tokens",
            high: "高 · 16,384 tokens",
          }
        : { enabled: "开启思考" },
    searchSupported: ["deepseek", "qwen", "zhipu", "openai"].includes(provider),
    inputModalities: Array.isArray(metadata?.input_modalities)
      ? metadata.input_modalities.filter((v) => ["text", "image"].includes(v))
      : [],
  };
}
function reasoningParameters(config) {
  const choice = config.reasoning || "default";
  if (choice === "default") return {};
  const info =
    config.modelInfo?.id === config.model
      ? config.modelInfo
      : describeModel(config.endpoint, config.model, undefined, config.adapter);
  if (!info.levels.includes(choice))
    throw Error("当前模型不支持所选推理等级，请重新选择");
  const provider = providerFor(config.endpoint, config.adapter);
  if (provider === "qwen") {
    if (choice === "none") return { enable_thinking: false };
    if (info.reasoningMode === "budget")
      return {
        ...(!config.model.startsWith("qwq") &&
        !config.model.includes("thinking")
          ? { enable_thinking: true }
          : {}),
        thinking_budget: { low: 2048, medium: 8192, high: 16384 }[choice],
      };
    return { enable_thinking: true, reasoning_effort: choice };
  }
  if (provider === "zhipu")
    return choice === "none"
      ? { thinking: { type: "disabled" } }
      : choice === "enabled"
        ? { thinking: { type: "enabled" } }
        : { thinking: { type: "enabled" }, reasoning_effort: choice };
  if (provider === "deepseek") {
    return choice === "none"
      ? { thinking: { type: "disabled" } }
      : { thinking: { type: "enabled" }, reasoning_effort: choice };
  }
  return { reasoning_effort: choice };
}
module.exports = {
  presets,
  providerFor,
  describeModel,
  reasoningParameters,
  adapters,
};
