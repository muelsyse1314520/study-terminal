// Current business rows are queried directly: edits and deletions never leave a
// stale parallel index of notes, conversations or learning items.
const kinds = [
  "all",
  "document",
  "page",
  "note",
  "chat",
  "summary",
  "exercise",
  "question",
];
function search(lib, query, kind = "all") {
  if (typeof query !== "string" || query.length > 200 || !kinds.includes(kind))
    throw Error("搜索条件无效");
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const db = lib.db,
    result = [],
    limit = 25;
  const add = (r, k, title, body, doc, anchor = null, extra = {}) => {
    const content = String(body || ""),
      position = content.toLowerCase().indexOf(q),
      start = Math.max(0, position - 60);
    result.push({
      id: String(r.id),
      kind: k,
      title: String(title || ""),
      text: content.slice(start, start + 260),
      body: content.slice(0, 60000),
      doc: doc || null,
      anchor,
      ...extra,
    });
  };
  if (kind === "all" || kind === "document")
    for (const r of db
      .prepare(
        "SELECT * FROM documents WHERE instr(study_lower(name||' '||course),?)>0 ORDER BY lastRead DESC LIMIT ?",
      )
      .all(q, limit))
      add(r, "document", r.name, r.course, r.id);
  if (kind === "all" || kind === "page") {
    // Trigram FTS handles long text, instr also supports single Chinese glyphs
    // and literal %, _, quotation marks without wildcard/SQL interpolation.
    const long = Array.from(q).length >= 3;
    const rows = long
      ? db
          .prepare(
            "SELECT rowid AS id,* FROM page_index WHERE page_index MATCH ? ORDER BY rank LIMIT ?",
          )
          .all('"' + q.replaceAll('"', '""') + '"', limit)
      : db
          .prepare(
            "SELECT rowid AS id,* FROM page_index WHERE instr(study_lower(text),?)>0 LIMIT ?",
          )
          .all(q, limit);
    for (const r of rows)
      add(
        r,
        "page",
        "第 " + r.page + " 页",
        r.text,
        r.doc,
        JSON.parse(r.anchor),
      );
  }
  if (kind === "all" || kind === "note")
    for (const r of db
      .prepare(
        "SELECT * FROM notes WHERE instr(study_lower(body||' '||json_extract(anchor,'$.quote')),?)>0 ORDER BY created DESC LIMIT ?",
      )
      .all(q, limit)) {
      const a = JSON.parse(r.anchor);
      add(
        r,
        "note",
        "笔记 · 第 " + a.page + " 页",
        r.body + "\n\n> " + a.quote,
        r.doc,
        a,
      );
    }
  if (kind === "all" || kind === "chat")
    for (const r of db
      .prepare(
        "SELECT t.*,h.doc,h.anchor FROM ai_turns t JOIN ai_threads h ON t.thread=h.id WHERE instr(study_lower(t.question||' '||t.answer),?)>0 ORDER BY t.created DESC LIMIT ?",
      )
      .all(q, limit))
      add(
        r,
        "chat",
        r.question,
        r.answer,
        r.doc,
        JSON.parse(r.citations)[0]?.anchor || JSON.parse(r.anchor),
        { thread: r.thread },
      );
  if (["all", "summary", "exercise"].includes(kind)) {
    const rows = db
      .prepare(
        "SELECT * FROM learning_items WHERE disabled=0 AND (?='all' OR kind=?) AND instr(study_lower(coalesce(json_extract(payload,'$.title'),'')||' '||coalesce(json_extract(payload,'$.body'),'')||' '||coalesce(json_extract(payload,'$.prompt'),'')||' '||coalesce(json_extract(payload,'$.explanation'),'')||' '||coalesce(json_extract(payload,'$.conditions'),'')||' '||coalesce(json_extract(payload,'$.confusions'),'')||' '||coalesce(json_extract(payload,'$.options'),'')||' '||coalesce(json_extract(payload,'$.answer'),'')),?)>0 ORDER BY updated DESC LIMIT ?",
      )
      .all(kind, kind, q, limit);
    const store = new (require("./learning-store.cjs").LearningStore)(
      () => lib,
    );
    for (const r of rows) {
      const p = JSON.parse(r.payload),
        item = store.item(r.id);
      const answer =
        p.type === "single"
          ? String.fromCharCode(65 + Number(p.answer))
          : p.type === "boolean"
            ? p.answer === "true"
              ? "正确"
              : "错误"
            : p.answer;
      add(
        r,
        r.kind,
        p.title || p.prompt,
        [
          p.body,
          (p.options || [])
            .map((v, i) => String.fromCharCode(65 + i) + ". " + v)
            .join("\n\n"),
          answer ? "参考答案：" + answer : "",
          p.explanation,
          p.conditions,
          p.confusions,
        ]
          .filter(Boolean)
          .join("\n\n"),
        r.doc,
        item.sources[0]?.anchor,
        { item: r.id },
      );
    }
  }
  if (kind === "all" || kind === "question")
    for (const r of db
      .prepare(
        "SELECT * FROM study_questions WHERE instr(study_lower(title||' '||body||' '||resolution),?)>0 ORDER BY updated DESC LIMIT ?",
      )
      .all(q, limit)) {
      const s = JSON.parse(r.source);
      add(
        r,
        "question",
        r.title,
        [r.body, r.resolution].filter(Boolean).join("\n\n"),
        s.doc,
        s.anchor,
      );
    }
  const docs = new Map(lib.list().map((d) => [d.id, d]));
  return result.map((r) => ({
    ...r,
    documentName: docs.get(r.doc)?.name || "",
    course: docs.get(r.doc)?.course || "",
  }));
}
module.exports = { search };
