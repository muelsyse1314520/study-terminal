const { safeURL } = require("./agent-response.cjs");
function validWebSources(sources, ids = false) {
  return (
    Array.isArray(sources) &&
    sources.length <= 1000 &&
    sources.every(
      (s) =>
        s &&
        typeof s === "object" &&
        (!ids || /^W[1-9]\d*$/.test(s.id)) &&
        typeof s.url === "string" &&
        !!safeURL(s.url) &&
        typeof s.title === "string" &&
        s.title.length <= 500 &&
        typeof s.snippet === "string" &&
        s.snippet.length <= 4000 &&
        typeof s.cited === "boolean",
    ) &&
    (!ids || new Set(sources.map((s) => s.id)).size === sources.length)
  );
}
function validRun(run) {
  if (!run || typeof run !== "object" || Array.isArray(run)) return false;
  if (!Object.keys(run).length) return true;
  if (
    run.version !== 1 ||
    typeof run.model !== "string" ||
    run.model.length > 200 ||
    typeof run.adapter !== "string" ||
    !Number.isSafeInteger(run.elapsedMs) ||
    run.elapsedMs < 0 ||
    !run.search ||
    typeof run.search.requested !== "boolean" ||
    !["off", "used", "failed", "not_reported"].includes(run.search.status) ||
    !validWebSources(run.webSources) ||
    typeof run.reasoningReported !== "boolean" ||
    !run.usage ||
    !run.parameters
  )
    return false;
  if (Object.values(run.usage).some((n) => !Number.isSafeInteger(n) || n < 0))
    return false;
  if (
    !Object.keys(run.parameters).every((k) =>
      [
        "model",
        "thinking",
        "reasoning_effort",
        "reasoning",
        "enable_thinking",
        "thinking_budget",
        "tools",
        "enable_search",
        "search_options",
      ].includes(k),
    )
  )
    return false;
  return JSON.stringify(run.parameters).length < 16000;
}
module.exports = { validRun, validWebSources };
