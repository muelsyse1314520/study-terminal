const { randomUUID } = require("node:crypto");
const { transaction } = require("./review-data.cjs");
function text(value, max, empty = false) {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (!empty && !value.trim())
  )
    throw Error("文字为空或超出长度限制");
  return value.trim();
}
function tags(value) {
  if (!Array.isArray(value) || value.length > 30)
    throw Error("最多保留 30 个标签");
  return [...new Set(value.map((v) => text(v, 40)))].sort();
}
function filter(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("筛选无效");
  if (
    Object.keys(value).some(
      (k) => !["course", "tag", "favorite", "query", "sort"].includes(k),
    )
  )
    throw Error("筛选字段无效");
  const v = {
    course: "",
    tag: "",
    favorite: false,
    query: "",
    sort: "recent",
    ...value,
  };
  if (
    typeof v.favorite !== "boolean" ||
    !["recent", "name", "created"].includes(v.sort)
  )
    throw Error("筛选无效");
  return {
    ...v,
    course: text(v.course, 120, true),
    tag: text(v.tag, 40, true),
    query: text(v.query, 200, true),
  };
}
class WorkspaceStore {
  constructor(getLibrary) {
    this.getLibrary = getLibrary;
  }
  get db() {
    return this.getLibrary().db;
  }
  list() {
    const meta = new Map(
      this.db
        .prepare("SELECT * FROM document_meta")
        .all()
        .map((r) => [r.doc, r]),
    );
    return this.getLibrary()
      .list()
      .map((d) => ({
        ...d,
        tags: JSON.parse(meta.get(d.id)?.tags || "[]"),
        favorite: !!meta.get(d.id)?.favorite,
      }));
  }
  organize(ids, patch) {
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 1000 ||
      new Set(ids).size !== ids.length
    )
      throw Error("请选择 1–1000 份资料");
    if (
      !patch ||
      typeof patch !== "object" ||
      Object.keys(patch).some(
        (k) => !["course", "favorite", "addTags", "removeTags"].includes(k),
      )
    )
      throw Error("整理设置无效");
    if (patch.favorite !== undefined && typeof patch.favorite !== "boolean")
      throw Error("收藏设置无效");
    const course =
        patch.course === undefined ? undefined : text(patch.course, 120),
      add = tags(patch.addTags || []),
      remove = tags(patch.removeTags || []);
    return transaction(this.db, () => {
      for (const id of ids) {
        this.getLibrary().document(id);
        const old = this.db
          .prepare("SELECT * FROM document_meta WHERE doc=?")
          .get(id);
        const next = tags(
          [...new Set([...JSON.parse(old?.tags || "[]"), ...add])].filter(
            (t) => !remove.includes(t),
          ),
        );
        if (course !== undefined)
          this.db
            .prepare("UPDATE documents SET course=? WHERE id=?")
            .run(course, id);
        this.db
          .prepare(
            "INSERT INTO document_meta VALUES (?,?,?) ON CONFLICT(doc) DO UPDATE SET tags=excluded.tags,favorite=excluded.favorite",
          )
          .run(
            id,
            JSON.stringify(next),
            patch.favorite === undefined
              ? old?.favorite || 0
              : Number(patch.favorite),
          );
      }
      return this.list();
    });
  }
  views() {
    return this.db
      .prepare("SELECT * FROM saved_views ORDER BY name,id")
      .all()
      .map((v) => ({ ...v, filter: JSON.parse(v.filter) }));
  }
  saveView(input) {
    const name = text(input?.name, 60),
      f = filter(input?.filter);
    const id = input.id || randomUUID();
    if (typeof id !== "string" || id.length > 100) throw Error("筛选编号无效");
    if (!input.id && this.views().length >= 100)
      throw Error("最多保存 100 个筛选");
    this.db
      .prepare(
        "INSERT INTO saved_views VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,filter=excluded.filter",
      )
      .run(id, name, JSON.stringify(f));
    return { id, name, filter: f };
  }
  removeView(id) {
    this.db.prepare("DELETE FROM saved_views WHERE id=?").run(id);
  }
  indexStatus() {
    return this.db
      .prepare(
        "SELECT d.id AS doc,coalesce(i.complete,0) AS complete,coalesce(i.error,'') AS error FROM documents d LEFT JOIN document_index i ON d.id=i.doc",
      )
      .all()
      .map((r) => ({ ...r, complete: !!r.complete }));
  }
  indexDone(doc, error) {
    this.getLibrary().document(doc);
    text(error, 500, true);
    this.db
      .prepare(
        "INSERT INTO document_index VALUES (?,?,?) ON CONFLICT(doc) DO UPDATE SET complete=excluded.complete,error=excluded.error",
      )
      .run(doc, Number(!error), error);
  }
  search(query, kind = "all") {
    return require("./workspace-search.cjs").search(
      this.getLibrary(),
      query,
      kind,
    );
  }
}
function validateWorkspace(lib) {
  for (const r of lib.db.prepare("SELECT * FROM document_meta").all()) {
    if (
      ![0, 1].includes(r.favorite) ||
      JSON.stringify(tags(JSON.parse(r.tags))) !== r.tags
    )
      throw Error("备份标签或收藏无效");
  }
  const s = new WorkspaceStore(() => lib);
  for (const v of s.views()) {
    text(v.name, 60);
    filter(v.filter);
  }
  for (const i of s.indexStatus()) text(i.error, 500, true);
}
module.exports = { WorkspaceStore, validateWorkspace, filter };
