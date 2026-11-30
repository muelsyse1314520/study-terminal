function string(value, name, max = 12000, empty = false) {
  if (
    typeof value !== "string" ||
    (!empty && !value.trim()) ||
    value.length > max
  )
    throw Error(name + "无效");
  return value.trim();
}
function strings(value, name, max = 20) {
  if (
    !Array.isArray(value) ||
    value.length > max ||
    value.some((x) => typeof x !== "string") ||
    new Set(value).size !== value.length
  )
    throw Error(name + "无效或重复");
  return value;
}
function validateResults(kind, data, context, { modelOutput = false } = {}) {
  if (
    !data ||
    !Array.isArray(data.items) ||
    !data.items.length ||
    data.items.length > 10000
  )
    throw Error("生成结果需要 items 数组（1–10000 项）");
  const sourceIDs = new Set(context.sources.map((s) => s.id)),
    conceptIDs = new Set((context.concepts || []).map((s) => s.id));
  const seen = new Set();
  return data.items.map((item, index) => {
    try {
      if (!item || typeof item !== "object") throw Error("生成条目无效");
      const refs = strings(item.sources, "引用", 30);
      if (!refs.length || refs.some((id) => !sourceIDs.has(id)))
        throw Error("引用缺失或不属于本批课件");
      const allowed =
        kind === "summary"
          ? ["fact", "explanation", "extension"]
          : ["fact", "extension"];
      if (
        !allowed.includes(item.kind) ||
        (!context.options.extrapolate && item.kind === "extension")
      )
        throw Error("内容类型无效或未允许外推");
      let result;
      if (kind === "summary") {
        result = {
          title: string(item.title, "知识点标题", 200),
          kind: item.kind,
          body: string(item.body, "知识点正文"),
          conditions: string(item.conditions, "适用条件", 4000, true),
          confusions: string(item.confusions, "易混点", 4000, true),
          sources: refs,
        };
        if (item.kind === "extension" && !result.conditions)
          throw Error("延伸理解需要说明前提和适用范围");
      } else {
        if (
          !["single", "boolean", "short"].includes(item.type) ||
          !context.options.types.includes(item.type)
        )
          throw Error("题型不在请求范围内");
        const options = strings(item.options, "选项", 6).map((x) =>
          string(x, "选项", 2000),
        );
        if (
          new Set(options.map((x) => x.toLowerCase().replace(/\s/g, "")))
            .size !== options.length
        )
          throw Error("选项重复");
        const rawAnswer =
          modelOutput &&
          ((item.type === "boolean" && typeof item.answer === "boolean") ||
            (item.type === "single" && Number.isSafeInteger(item.answer)))
            ? String(item.answer)
            : item.answer;
        const answer = string(rawAnswer, "参考答案", 6000);
        if (
          item.type === "single" &&
          (options.length < 2 ||
            !/^\d$/.test(answer) ||
            Number(answer) >= options.length)
        )
          throw Error("单选答案越界");
        if (
          item.type === "boolean" &&
          (!["true", "false"].includes(answer) || options.length)
        )
          throw Error("判断题答案应为 true 或 false，选项为空");
        if (item.type === "short" && options.length)
          throw Error("简答题选项应为空");
        const concepts = strings(item.concepts || [], "关联知识点");
        if (concepts.some((id) => !conceptIDs.has(id)))
          throw Error("关联知识点不属于任务范围");
        result = {
          type: item.type,
          prompt: string(item.prompt, "题干", 6000),
          options,
          answer,
          explanation: string(item.explanation, "解析", 8000),
          kind: item.kind,
          sources: refs,
          concepts,
        };
      }
      const webRefs = strings(item.webSources || [], "网络引用", 20),
        allowedWeb = new Set((context.webSources || []).map((s) => s.id));
      if (webRefs.some((id) => !allowedWeb.has(id)))
        throw Error("网络引用不属于本任务");
      if (
        ((context.options.search &&
          context.options.searchMode !== "optional") ||
          (item.concepts || []).some((id) =>
            (context.concepts || []).some(
              (c) => c.id === id && c.webSources?.length,
            ),
          )) &&
        (!webRefs.length || item.kind !== "extension")
      )
        throw Error("联网生成内容必须标注为延伸理解并提供网络来源");
      if (webRefs.length && item.kind !== "extension")
        throw Error("网络补充不能标注为课件事实");
      if (webRefs.length) result.webSources = webRefs;
      const bodyRefs = JSON.stringify(result).match(/\[W\d+\]/g) || [];
      if (bodyRefs.some((ref) => !webRefs.includes(ref.slice(1, -1))))
        throw Error("正文网络引用缺失或不属于本项");
      const key =
        (kind === "summary" ? result.kind + ":" : "") +
        (result.title || result.prompt).replace(/\s/g, "").toLowerCase();
      if (seen.has(key)) throw Error("生成结果含重复题干或标题");
      seen.add(key);
      return result;
    } catch (error) {
      throw Error(
        `第 ${index + 1} ${kind === "summary" ? "条知识点" : "题"}：${error.message}`,
      );
    }
  });
}
function parseJSON(raw) {
  const clean = raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, "$1");
  try {
    return JSON.parse(clean);
  } catch {
    throw Error("模型返回的 JSON 无法解析，请重试当前批次");
  }
}
module.exports = { validateResults, parseJSON };
