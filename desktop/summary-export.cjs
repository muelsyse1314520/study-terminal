const { LearningStore } = require("./learning-store.cjs");
function summarySnapshot(library, doc, ids) {
  const record = library.document(doc),
    store = new LearningStore(() => library);
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 1000 ||
    new Set(ids).size !== ids.length
  )
    throw Error("请选择 1–1000 个知识点导出");
  const items = ids.map((id) => store.item(id));
  if (items.some((i) => i.doc !== doc || i.kind !== "summary" || i.disabled))
    throw Error("知识点不属于该课件或已停用");
  const jobs = [...new Set(items.map((i) => i.job))].map((id) => store.job(id));
  return {
    title: record.name.replace(/\.[^.]+$/, "") + " · 知识点总结",
    document: record.name,
    course: record.course,
    created: new Date().toISOString(),
    items,
    coverage: jobs
      .filter((j) => j.input.missing.length)
      .map((j) => ({
        title:
          j.input.options.title ||
          `${j.input.options.start}–${j.input.options.end} 页`,
        missing: j.input.missing,
      })),
  };
}
function summaryMarkdown(snapshot) {
  const labels = {
    fact: "课件依据",
    explanation: "补充解释",
    extension: "延伸理解",
  };
  const lines = [
    "# " + snapshot.title,
    "",
    `课程：${snapshot.course}  `,
    `来源：${snapshot.document}`,
    "",
  ];
  for (const c of snapshot.coverage)
    lines.push(
      `> ${c.title}未覆盖的页面：${c.missing.join("、")}（未提取到文字）`,
      "",
    );
  snapshot.items.forEach((item, i) => {
    const k = item.payload;
    lines.push(
      `## ${i + 1}. ${k.title}`,
      "",
      `${item.webSources?.length ? "网络延伸" : labels[k.kind]} · 修订 ${item.revision}`,
      "",
      k.body,
      "",
    );
    if (k.conditions) lines.push("### 前提与适用范围", "", k.conditions, "");
    if (k.confusions) lines.push("### 易混点", "", k.confusions, "");
    lines.push(
      "### 本知识点来源",
      "",
      ...item.sources.map(
        (s) => `- [${s.id}] ${snapshot.document} · 第 ${s.anchor.page} 页`,
      ),
      "",
      ...(item.webSources || []).map(
        (s) =>
          `- [${s.id}] 网络补充：${s.title.replace(/[\r\n]/g, " ")} — ${s.url}`,
      ),
      "---",
      "",
    );
  });
  return lines.join("\n");
}
module.exports = { summarySnapshot, summaryMarkdown };
