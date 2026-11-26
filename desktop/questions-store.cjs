const { randomUUID } = require("node:crypto");
const { clock, transaction, json } = require("./review-data.cjs");
const text = (v, max, required = false) => {
  if (typeof v !== "string" || v.length > max || (required && !v.trim()))
    throw Error("疑问文字无效或过长");
  return v.trim();
};
class QuestionsStore {
  constructor(getLibrary, now = clock) {
    this.getLibrary = getLibrary;
    this.clock = now;
  }
  get db() {
    return this.getLibrary().db;
  }
  get(id) {
    const row = this.db
      .prepare("SELECT * FROM study_questions WHERE id=?")
      .get(id);
    if (!row) throw Error("疑问不存在");
    return { ...row, source: JSON.parse(row.source) };
  }
  list(filter = {}) {
    return this.db
      .prepare("SELECT id FROM study_questions ORDER BY updated DESC,id")
      .all()
      .map((x) => this.get(x.id))
      .filter(
        (q) =>
          (!filter.status || q.status === filter.status) &&
          (!filter.doc || q.source.doc === filter.doc) &&
          (!filter.course ||
            (q.source.doc &&
              this.getLibrary().document(q.source.doc).course ===
                filter.course)) &&
          (!filter.query ||
            (q.title + " " + q.body + " " + q.resolution)
              .toLowerCase()
              .includes(String(filter.query).toLowerCase())),
      );
  }
  source(input) {
    if (
      !input ||
      !["free", "note", "turn", "item", "selection"].includes(input.kind)
    )
      throw Error("疑问来源无效");
    const lib = this.getLibrary();
    let doc = null,
      anchor = null,
      excerpt = "",
      id = input.id || null;
    if (input.kind === "note") {
      const n = this.db.prepare("SELECT * FROM notes WHERE id=?").get(id);
      if (!n) throw Error("笔记不存在");
      doc = n.doc;
      anchor = JSON.parse(n.anchor);
      excerpt = n.body || anchor.quote;
    }
    if (input.kind === "turn") {
      const t = this.db
        .prepare(
          "SELECT t.*,h.doc,h.anchor FROM ai_turns t JOIN ai_threads h ON h.id=t.thread WHERE t.id=?",
        )
        .get(id);
      if (!t) throw Error("对话不存在");
      doc = t.doc;
      anchor = JSON.parse(t.citations)[0]?.anchor || JSON.parse(t.anchor);
      excerpt = t.question + "\n\n" + t.answer;
    }
    if (input.kind === "item") {
      const s = new (require("./learning-store.cjs").LearningStore)(
          this.getLibrary,
        ),
        item = s.item(id);
      doc = item.doc;
      const rev =
        input.revision === undefined || input.revision === item.revision
          ? item
          : s.revisions(id).find((r) => r.revision === input.revision);
      if (!rev) throw Error("来源修订不存在");
      anchor = rev.sources[0]?.anchor || null;
      excerpt =
        (rev.payload.title || rev.payload.prompt) +
        "\n\n" +
        (rev.payload.body || rev.payload.explanation);
    }
    if (input.kind === "selection") {
      doc = input.doc;
      anchor = input.anchor;
      excerpt = input.excerpt || anchor?.quote || "";
    }
    if (doc) {
      const pages = lib.document(doc).pages;
      if (anchor && !require("./library.cjs").validAnchor(anchor, pages))
        throw Error("疑问原文定位无效");
    }
    if (input.kind === "selection" && (!doc || !anchor))
      throw Error("疑问原文定位无效");
    return {
      kind: input.kind,
      id,
      doc,
      anchor,
      excerpt: String(excerpt).slice(0, 16000),
    };
  }
  save(input) {
    if (!input || typeof input !== "object") throw Error("疑问无效");
    return transaction(this.db, () => {
      const old = input.id ? this.get(input.id) : null;
      if (old && input.version !== old.version)
        throw Error("疑问已更新，请重新打开");
      const title = text(input.title, 300, true),
        body = text(input.body ?? "", 16000),
        resolution = text(input.resolution ?? "", 16000),
        status = input.status || "open";
      if (!["open", "resolved", "archived"].includes(status))
        throw Error("疑问状态无效");
      const source =
          old?.source || this.source(input.source || { kind: "free" }),
        time = this.clock(),
        id = old?.id || randomUUID();
      this.db
        .prepare(
          `INSERT INTO study_questions VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,body=excluded.body,status=excluded.status,resolution=excluded.resolution,version=excluded.version,updated=excluded.updated`,
        )
        .run(
          id,
          title,
          body,
          json(source),
          status,
          resolution,
          (old?.version || 0) + 1,
          old?.created || time,
          time,
        );
      return this.get(id);
    });
  }
}
module.exports = { QuestionsStore };
