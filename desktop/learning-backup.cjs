const { LearningStore } = require("./learning-store.cjs");
const { validateResults } = require("./learning-validation.cjs");
function validateLearningBackup(library) {
  const { validAnchor } = require("./library.cjs"),
    s = new LearningStore(() => library),
    db = library.db;
  const fail = () => {
    throw Error("备份中的学习进度或引用无效");
  };
  for (const row of db.prepare("SELECT id FROM learning_jobs").all()) {
    const j = s.job(row.id),
      pages = library.document(j.doc).pages,
      o = j.input.options;
    if (
      !["summary", "exercise"].includes(j.kind) ||
      !["ready", "paused", "failed", "complete", "cancelled"].includes(
        j.status,
      ) ||
      !["generate", "validate", "merge", "persist", "done"].includes(
        j.state.step,
      )
    )
      fail();
    if (
      !Number.isInteger(o.start) ||
      !Number.isInteger(o.end) ||
      o.start < 1 ||
      o.end > pages ||
      o.start > o.end ||
      typeof o.extrapolate !== "boolean"
    )
      fail();
    if (
      !Object.keys(j.config).every((k) =>
        [
          "endpoint",
          "model",
          "reasoning",
          "adapter",
          "controls",
          "modelInfo",
          "credentialId",
        ].includes(k),
      ) ||
      Object.values(j.config).some((v) => typeof v !== "string")
    )
      fail();
    if (
      !Array.isArray(j.input.sources) ||
      !j.input.sources.length ||
      new Set(j.input.sources.map((x) => x.id)).size !== j.input.sources.length
    )
      fail();
    for (const source of j.input.sources)
      if (
        !/^S\d+$/.test(source.id) ||
        typeof source.text !== "string" ||
        !validAnchor(source.anchor, pages) ||
        source.anchor.page < o.start ||
        source.anchor.page > o.end
      )
        fail();
    if (o.search !== undefined && typeof o.search !== "boolean") fail();
    const total = j.kind === "summary" ? j.input.batches.length : Math.ceil(o.count / 3);
    if (j.state.searchReports !== undefined) {
      if (!j.state.searchReports || typeof j.state.searchReports !== "object" || Array.isArray(j.state.searchReports)) fail();
      for (const [key, report] of Object.entries(j.state.searchReports)) {
        if (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= total || !report || typeof report !== "object" || Array.isArray(report) ||
          !["searching", "complete", "unavailable"].includes(report.status) ||
          typeof report.message !== "string" || report.message.length > 500 ||
          !Number.isInteger(report.attempts) || report.attempts < 1 || report.attempts > 2 ||
          (report.code !== undefined && !["configuration", "rate_limit", "no_sources", "not_reported", "search_failed", "request_failed"].includes(report.code))) fail();
      }
    }
    if (j.state.dependencyResolved !== undefined && typeof j.state.dependencyResolved !== "boolean") fail();
    if (j.state.dependencyConcepts !== undefined && (!Array.isArray(j.state.dependencyConcepts) || j.state.dependencyConcepts.length > 40 ||
      j.state.dependencyConcepts.some(id => typeof id !== "string" || !id || id.length > 200) || new Set(j.state.dependencyConcepts).size !== j.state.dependencyConcepts.length)) fail();
    if (j.state.skippedBatches !== undefined && (!Array.isArray(j.state.skippedBatches) || j.state.skippedBatches.some(n => !Number.isInteger(n) || n < 0 || n >= total) || new Set(j.state.skippedBatches).size !== j.state.skippedBatches.length)) fail();
    if (o.dependencyJob !== undefined && (typeof o.dependencyJob !== "string" || o.dependencyJob.length > 100)) fail();
    if (o.requestId !== undefined && (typeof o.requestId !== "string" || !/^[a-zA-Z0-9-]{8,100}$/.test(o.requestId))) fail();
    if (
      o.instructions !== undefined &&
      (typeof o.instructions !== "string" || o.instructions.length > 4000)
    )
      fail();
    if (
      o.searchMode !== undefined &&
      (!["off", "optional", "required"].includes(o.searchMode) ||
        (o.searchMode === "off") !== !o.search)
    )
      fail();
    if (
      j.state.queuedAt !== undefined &&
      (!Number.isSafeInteger(j.state.queuedAt) || j.state.queuedAt < 0)
    )
      fail();
    if (j.config.modelInfo) {
      try {
        const info = JSON.parse(j.config.modelInfo);
        if (info.id !== j.config.model || !Array.isArray(info.levels)) fail();
      } catch {
        fail();
      }
    }
    if (
      !require("./agent-record.cjs").validWebSources(
        j.input.webSources || [],
        true,
      )
    )
      fail();
    for (const w of j.input.webSources || [])
      if (
        !/^W[1-9]\d*$/.test(w.id) ||
        !require("./agent-response.cjs").safeURL(w.url) ||
        typeof w.title !== "string" ||
        typeof w.snippet !== "string"
      )
        fail();
    for (const r of Object.values(j.state.research || {}))
      if (
        typeof r.answer !== "string" ||
        !Array.isArray(r.refs) ||
        r.refs.some(
          (id) => !(j.input.webSources || []).some((s) => s.id === id),
        )
      )
        fail();
    const ids = j.input.batches.flat();
    if (
      ids.length !== j.input.sources.length ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !j.input.sources.some((s) => s.id === id))
    )
      fail();
    if (
      !Number.isInteger(j.state.batch) ||
      j.state.batch < 0 ||
      typeof j.state.raw !== "string" ||
      !Array.isArray(j.state.results)
    )
      fail();
    for (const item of j.state.results)
      validateResults(j.kind, { items: [item] }, j.input);
    if (
      j.kind === "exercise" &&
      (!Number.isInteger(o.count) ||
        o.count < 1 ||
        o.count > 30 ||
        !o.types.length ||
        o.types.some((t) => !["single", "boolean", "short"].includes(t)))
    )
      fail();
    if ((j.status === "complete") !== (j.state.step === "done")) fail();
    for (const n of j.input.notes)
      if (typeof n.body !== "string" || !validAnchor(n.anchor, pages)) fail();
    for (const c of j.input.concepts) {
      const original = s.item(c.id);
      if (original.doc !== j.doc || original.kind !== "summary") fail();
      const rev = s.revisions(c.id).find((r) => r.revision === c.revision);
      if (!rev || JSON.stringify(rev.payload) !== JSON.stringify(c.payload))
        fail();
    }
  }
  for (const row of db.prepare("SELECT id FROM learning_items").all()) {
    const item = s.item(row.id),
      j = s.job(item.job);
    if (
      item.doc !== j.doc ||
      item.kind !== j.kind ||
      j.status !== "complete" ||
      !Number.isInteger(item.revision) ||
      item.revision < 1
    )
      fail();
    validateResults(item.kind, { items: [item.payload] }, j.input);
    const revisions = s.revisions(item.id);
    if (
      revisions.length !== item.revision ||
      JSON.stringify(revisions[0].payload) !== JSON.stringify(item.payload) ||
      revisions[0].disabled !== item.disabled
    )
      fail();
    for (const [i, r] of revisions.entries()) {
      if (r.revision !== item.revision - i) fail();
      validateResults(item.kind, { items: [r.payload] }, j.input);
    }
  }
  for (const row of db.prepare("SELECT id FROM practice_sessions").all()) {
    const p = s.practice(row.id);
    if (
      !Array.isArray(p.questions) ||
      !p.questions.length ||
      p.questions.length > 100 ||
      new Set(p.questions.map((q) => q.id)).size !== p.questions.length ||
      !["active", "complete"].includes(p.status)
    )
      fail();
    for (const q of p.questions) {
      if (
        !require("./agent-record.cjs").validWebSources(q.webSources || [], true)
      )
        fail();
      const item = s.item(q.id),
        rev = s.revisions(q.id).find((r) => r.revision === q.revision);
      if (
        item.doc !== p.doc ||
        item.kind !== "exercise" ||
        !rev ||
        JSON.stringify(q.webSources || []) !==
          JSON.stringify(rev.webSources || []) ||
        JSON.stringify(q.payload) !== JSON.stringify(rev.payload) ||
        JSON.stringify(q.sources) !==
          JSON.stringify(
            s
              .job(item.job)
              .input.sources.filter((s) => q.payload.sources.includes(s.id)),
          )
      )
        fail();
    }
    for (const [id, a] of Object.entries(p.answers)) {
      const q = p.questions.find((q) => q.id === id);
      if (
        !q ||
        typeof a.value !== "string" ||
        a.value.length > 12000 ||
        typeof a.graded !== "boolean" ||
        typeof a.submitted !== "boolean"
      )
        fail();
      if (
        a.graded &&
        (!a.submitted || typeof a.correct !== "boolean" || !a.value.trim())
      )
        fail();
      if (!require("./assessment.cjs").validAssessment(a, q.payload.type))
        fail();
      if (!a.graded && a.correct !== null) fail();
      if (
        q.payload.type === "single" &&
        a.value !== "" &&
        (!/^\d$/.test(a.value) || Number(a.value) >= q.payload.options.length)
      )
        fail();
      if (
        q.payload.type === "boolean" &&
        !["", "true", "false"].includes(a.value)
      )
        fail();
      if (
        a.graded &&
        q.payload.type !== "short" &&
        a.correct !== (a.value === q.payload.answer)
      )
        fail();
    }
    if (
      (p.status === "complete") !==
      p.questions.every((q) => p.answers[q.id]?.graded)
    )
      fail();
  }
}
module.exports = { validateLearningBackup };
