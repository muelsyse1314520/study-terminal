const presets = [
  { id: "deepseek", name: "DeepSeek", baseURL: "https://api.deepseek.com" },
  { id: "openai", name: "OpenAI", baseURL: "https://api.openai.com/v1" },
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
function providerFor(endpoint) {
  try {
    const host = new URL(endpoint).hostname;
    return host === "api.deepseek.com"
      ? "deepseek"
      : host === "api.openai.com"
        ? "openai"
        : "custom";
  } catch {
    return "custom";
  }
}
function describeModel(endpoint, id, metadata) {
  const provider = providerFor(endpoint);
  let levels = [],
    source = "unknown";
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
      : describeModel(config.endpoint, config.model);
  if (!info.levels.includes(choice))
    throw Error("当前模型不支持所选推理等级，请重新选择");
  if (providerFor(config.endpoint) === "deepseek") {
    return choice === "none"
      ? { thinking: { type: "disabled" } }
      : { thinking: { type: "enabled" }, reasoning_effort: choice };
  }
  return { reasoning_effort: choice };
}
module.exports = { presets, providerFor, describeModel, reasoningParameters };
