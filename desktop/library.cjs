const { DatabaseSync, backup } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");

const { learningSchema } = require("./learning-schema.cjs");
const { reviewSchema } = require("./review-schema.cjs");
const { workspaceSchema } = require("./workspace-schema.cjs");
const runSchema = `ALTER TABLE ai_turns ADD COLUMN run TEXT NOT NULL DEFAULT '{}'; PRAGMA user_version=4;`;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const schema = `
 CREATE TABLE assets(hash TEXT PRIMARY KEY, bytes BLOB NOT NULL);
 CREATE TABLE documents(id TEXT PRIMARY KEY, name TEXT NOT NULL, course TEXT NOT NULL,
   sourceHash TEXT NOT NULL REFERENCES assets(hash), pdfHash TEXT NOT NULL REFERENCES assets(hash),
   pages INTEGER NOT NULL CHECK(pages>0), converter TEXT NOT NULL, created TEXT NOT NULL,
   page INTEGER NOT NULL DEFAULT 1, zoom REAL NOT NULL DEFAULT 1, rotation INTEGER NOT NULL DEFAULT 0,
   lastRead INTEGER NOT NULL DEFAULT 0, UNIQUE(course,name,sourceHash,pdfHash));
 CREATE TABLE notes(id TEXT PRIMARY KEY, doc TEXT NOT NULL REFERENCES documents(id), anchor TEXT NOT NULL,
   body TEXT NOT NULL, created TEXT NOT NULL);
 PRAGMA application_id=1398035780;
 PRAGMA user_version=1;`;

const aiSchema = `
 CREATE TABLE ai_threads(id TEXT PRIMARY KEY, doc TEXT NOT NULL REFERENCES documents(id), anchor TEXT NOT NULL, image TEXT NOT NULL, created TEXT NOT NULL);
 CREATE TABLE ai_turns(id TEXT PRIMARY KEY, thread TEXT NOT NULL REFERENCES ai_threads(id), question TEXT NOT NULL,
  sources TEXT NOT NULL, answer TEXT NOT NULL DEFAULT '', citations TEXT NOT NULL DEFAULT '[]',
  invalidCitations INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, error TEXT NOT NULL DEFAULT '', created TEXT NOT NULL,
  noteId TEXT REFERENCES notes(id) ON DELETE SET NULL);
 CREATE VIRTUAL TABLE page_index USING fts5(doc UNINDEXED, page UNINDEXED, text, anchor UNINDEXED, tokenize='trigram');
 PRAGMA user_version=2;`;

function validAnchor(anchor, pages) {
  if (!anchor || typeof anchor !== "object") return false;
  const { page, kind, points, quote } = anchor;
  return (
    Number.isInteger(page) &&
    page >= 1 &&
    page <= pages &&
    ["highlight", "underline", "box", "ink"].includes(kind) &&
    typeof quote === "string" &&
    Array.isArray(points) &&
    points.length >= 2 &&
    points.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every((v) => Number.isFinite(v)),
    ) &&
    (kind === "ink" || points.length % 2 === 0)
  );
}
function validProgress(page, pages, zoom, rotation) {
  return (
    Number.isInteger(page) &&
    page >= 1 &&
    page <= pages &&
    Number.isFinite(zoom) &&
    zoom >= 0.5 &&
    zoom <= 3 &&
    [0, 90, 180, 270].includes(rotation)
  );
}

class Library {
  constructor(directory) {
    fs.mkdirSync(directory, { recursive: true });
    this.directory = directory;
    this.file = path.join(directory, "library.sqlite");
    const fresh = !fs.existsSync(this.file);
    this.db = new DatabaseSync(this.file);
    this.db.function("study_lower", { deterministic: true }, (value) =>
      String(value ?? "").toLowerCase(),
    );
    try {
      this.db.exec("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON");
      if (fresh)
        this.db.exec(
          "BEGIN;" +
            schema +
            aiSchema +
            learningSchema +
            runSchema +
            reviewSchema +
            workspaceSchema +
            "PRAGMA user_version=7;" +
            "COMMIT",
        );
      if (
        this.db.prepare("PRAGMA application_id").get().application_id !==
          1398035780 ||
        ![1, 2, 3, 4, 5, 6, 7].includes(
          this.db.prepare("PRAGMA user_version").get().user_version,
        )
      )
        throw Error("资料库格式不受支持");
      const version = this.db.prepare("PRAGMA user_version").get().user_version;
      if (version < 7) {
        this.db
          .prepare("VACUUM INTO ?")
          .run(
            this.file + ".v" + version + "-" + randomUUID() + ".studybackup",
          );
        try {
          this.db.exec(
            "BEGIN IMMEDIATE;" +
              (version === 1 ? aiSchema : "") +
              (version < 3 ? learningSchema : "") +
              (version < 4 ? runSchema : "") +
              (version < 5 ? reviewSchema : "") +
              (version < 6 ? workspaceSchema : "") +
              "PRAGMA user_version=7;",
          );
          if (version < 5)
            require("./exercise-attempts.cjs").importHistory(this.db);
          this.db.exec("COMMIT");
        } catch (error) {
          this.db.exec("ROLLBACK");
          throw error;
        }
      }
      this.db.exec(
        "UPDATE learning_jobs SET status='paused',error='上次任务已暂停，手动继续后恢复队列' WHERE status IN ('running','queued','waiting')",
      );
      require("./assessment.cjs").recoverAssessments(this.db);
      require("./review-session.cjs").recoverReview(this.db);
      this.db.exec("PRAGMA journal_mode=WAL");
      this.db.exec(
        "UPDATE ai_turns SET status='interrupted', error='上次请求中断，可重新提问' WHERE status='pending'",
      );
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  close() {
    this.db.close();
  }
  list() {
    return this.db
      .prepare("SELECT * FROM documents ORDER BY lastRead DESC,created DESC")
      .all();
  }
  document(id) {
    const row = this.db.prepare("SELECT * FROM documents WHERE id=?").get(id);
    if (!row) throw Error("资料不存在");
    return row;
  }
  bytes(digest) {
    return Buffer.from(
      this.db.prepare("SELECT bytes FROM assets WHERE hash=?").get(digest)
        .bytes,
    );
  }
  pdf(id) {
    return this.bytes(this.document(id).pdfHash);
  }
  addDocument({ name, course, source, pdf, pages, converter }) {
    const sourceHash = hash(source),
      pdfHash = hash(pdf);
    const existing = this.db
      .prepare(
        "SELECT * FROM documents WHERE course=? AND name=? AND sourceHash=? AND pdfHash=?",
      )
      .get(course, name, sourceHash, pdfHash);
    if (existing) return existing;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const insert = this.db.prepare(
        "INSERT OR IGNORE INTO assets VALUES (?,?)",
      );
      insert.run(sourceHash, source);
      if (pdfHash !== sourceHash) insert.run(pdfHash, pdf);
      const id = randomUUID();
      this.db
        .prepare(
          "INSERT INTO documents(id,name,course,sourceHash,pdfHash,pages,converter,created) VALUES (?,?,?,?,?,?,?,?)",
        )
        .run(
          id,
          name,
          course,
          sourceHash,
          pdfHash,
          pages,
          converter,
          new Date().toISOString(),
        );
      this.db.exec("COMMIT");
      return this.document(id);
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  progress(id, page, zoom, rotation) {
    const doc = this.document(id);
    if (!validProgress(page, doc.pages, zoom, rotation))
      throw Error("阅读位置无效");
    this.db
      .prepare(
        "UPDATE documents SET page=?,zoom=?,rotation=?,lastRead=? WHERE id=?",
      )
      .run(page, zoom, rotation, Date.now(), id);
  }
  notes(id) {
    return this.db
      .prepare("SELECT * FROM notes WHERE doc=? ORDER BY created,id")
      .all(id)
      .map((row) => ({ ...row, anchor: JSON.parse(row.anchor) }));
  }
  annotate(id, anchor, body) {
    if (
      !validAnchor(anchor, this.document(id).pages) ||
      typeof body !== "string"
    )
      throw Error("批注位置无效");
    const note = {
      id: randomUUID(),
      doc: id,
      anchor,
      body,
      created: new Date().toISOString(),
    };
    this.db
      .prepare("INSERT INTO notes VALUES (?,?,?,?,?)")
      .run(note.id, id, JSON.stringify(anchor), body, note.created);
    return note;
  }
  editNote(id, body) {
    this.db.prepare("UPDATE notes SET body=? WHERE id=?").run(body, id);
  }
  removeNote(id) {
    this.db.prepare("DELETE FROM notes WHERE id=?").run(id);
  }

  indexPage(doc, page, blocks) {
    const record = this.document(doc);
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      page > record.pages ||
      !Array.isArray(blocks) ||
      blocks.length > 2000
    )
      throw Error("页面索引无效");
    for (const b of blocks)
      if (
        typeof b.text !== "string" ||
        b.text.length > 6000 ||
        !validAnchor(b.anchor, record.pages) ||
        b.anchor.page !== page
      )
        throw Error("页面内容无效");
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare("DELETE FROM page_index WHERE doc=? AND page=?")
        .run(doc, page);
      const stmt = this.db.prepare(
        "INSERT INTO page_index(doc,page,text,anchor) VALUES (?,?,?,?)",
      );
      for (const b of blocks)
        stmt.run(doc, page, b.text, JSON.stringify(b.anchor));
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  context(doc, page, question, scope) {
    const nearby = this.db
      .prepare(
        "SELECT * FROM page_index WHERE doc=? AND page BETWEEN ? AND ? ORDER BY abs(page-?),rowid LIMIT 6",
      )
      .all(
        doc,
        scope === "page" ? page : Math.max(1, page - 1),
        scope === "page" ? page : page + 1,
        page,
      );
    let matches = [];
    if (scope === "document") {
      const words = question.match(/[\p{L}\p{N}]+/gu) || [];
      const grams = [...(question.match(/\p{Script=Han}+/gu) || [])].flatMap(
        (word) =>
          Array.from({ length: Math.max(0, word.length - 1) }, (_, i) =>
            word.slice(i, i + 2),
          ),
      );
      const terms = [...new Set([...words, ...grams])].slice(0, 64);
      const long = terms.filter((t) => t.length >= 3);
      if (long.length)
        matches = this.db
          .prepare(
            "SELECT * FROM page_index WHERE page_index MATCH ? AND doc=? ORDER BY rank LIMIT 5",
          )
          .all(
            long.map((t) => '"' + t.replaceAll('"', '""') + '"').join(" OR "),
            doc,
          );
      const short = terms.filter((t) => t.length < 3);
      for (const word of short)
        matches.push(
          ...this.db
            .prepare(
              "SELECT * FROM page_index WHERE doc=? AND instr(text,?)>0 LIMIT 3",
            )
            .all(doc, word),
        );
    }
    const found = new Set(),
      result = [];
    for (const row of [...nearby.slice(0, 2), ...matches, ...nearby.slice(2)]) {
      const key = row.page + ":" + row.text;
      if (found.has(key)) continue;
      found.add(key);
      result.push({ text: row.text, anchor: JSON.parse(row.anchor) });
      if (result.length >= 8) break;
    }
    return result;
  }
  createThread(doc, anchor, image) {
    const pages = this.document(doc).pages;
    if (anchor !== null && !validAnchor(anchor, pages))
      throw Error("请选择有效的课件内容");
    if (
      typeof image !== "string" ||
      image.length > 6000000 ||
      (image && !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image))
    )
      throw Error("截图格式无效");
    if (!anchor && image) throw Error("截图需要关联课件选区");
    if (anchor?.quote.length > 12000) throw Error("选中文字过长，请缩小选区");
    const id = randomUUID(),
      created = new Date().toISOString();
    this.db
      .prepare("INSERT INTO ai_threads VALUES (?,?,?,?,?)")
      .run(id, doc, JSON.stringify(anchor), image, created);
    return this.thread(id);
  }
  thread(id) {
    const row = this.db.prepare("SELECT * FROM ai_threads WHERE id=?").get(id);
    if (!row) throw Error("会话不存在");
    return { ...row, anchor: JSON.parse(row.anchor) };
  }
  threads(doc) {
    return this.db
      .prepare(
        "SELECT id,doc,anchor,created FROM ai_threads WHERE doc=? ORDER BY created DESC,rowid DESC",
      )
      .all(doc)
      .map((r) => ({ ...r, anchor: JSON.parse(r.anchor) }));
  }
  turn(id) {
    const row = this.db.prepare("SELECT * FROM ai_turns WHERE id=?").get(id);
    return row
      ? {
          ...row,
          sources: JSON.parse(row.sources),
          citations: JSON.parse(row.citations),
          run: JSON.parse(row.run),
          invalidCitations: !!row.invalidCitations,
        }
      : null;
  }
  turns(thread) {
    return this.db
      .prepare("SELECT id FROM ai_turns WHERE thread=? ORDER BY created,rowid")
      .all(thread)
      .map((r) => this.turn(r.id));
  }
  beginTurn(p) {
    this.thread(p.threadId);
    this.db
      .prepare(
        "INSERT INTO ai_turns(id,thread,question,sources,status,created) VALUES (?,?,?,?,'pending',?)",
      )
      .run(
        p.id,
        p.threadId,
        p.question,
        JSON.stringify(p.sources),
        new Date().toISOString(),
      );
  }
  finishTurn(id, result) {
    this.db
      .prepare(
        "UPDATE ai_turns SET answer=?,citations=?,invalidCitations=?,status=?,error=?,run=? WHERE id=?",
      )
      .run(
        result.answer,
        JSON.stringify(result.citations),
        Number(result.invalidCitations),
        result.status,
        result.error,
        JSON.stringify(result.run || {}),
        id,
      );
  }
  noteFromTurn(id) {
    const turn = this.turn(id);
    if (!turn || turn.status !== "complete")
      throw Error("回答完成后才能保存为笔记");
    const thread = this.thread(turn.thread);
    if (turn.noteId)
      return this.notes(thread.doc).find((n) => n.id === turn.noteId);
    this.db.exec("BEGIN");
    try {
      const reference = turn.citations[0]?.anchor || thread.anchor;
      if (!reference)
        throw Error("这条自由问答没有课件位置，已保存在会话记录中");
      const note = this.annotate(
        thread.doc,
        reference,
        "问题：" + turn.question + "\n\n" + turn.answer,
      );
      this.db
        .prepare("UPDATE ai_turns SET noteId=? WHERE id=?")
        .run(note.id, id);
      this.db.exec("COMMIT");
      return note;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  async exportBackup(destination) {
    const temporary = destination + "." + randomUUID() + ".tmp";
    try {
      await backup(this.db, temporary);
      fs.renameSync(temporary, destination);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }
}

async function restoreBackup(source, directory) {
  // The caller supplies a fresh destination. No existing library is overwritten.
  fs.mkdirSync(directory);
  let library;
  try {
    fs.copyFileSync(
      source,
      path.join(directory, "library.sqlite"),
      fs.constants.COPYFILE_EXCL,
    );
    library = new Library(directory);
    const db = library.db;
    const reference = new DatabaseSync(":memory:");
    try {
      reference.exec(
        schema +
          aiSchema +
          learningSchema +
          runSchema +
          reviewSchema +
          workspaceSchema,
      );
      const signatures =
        "SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name";
      // SQLite preserves SQL line endings from file-based migration fixtures;
      // JavaScript template literals normalize CRLF to LF. Keep every other
      // character and schema object intact when comparing the two sources.
      const signature = (database) =>
        JSON.stringify(
          database
            .prepare(signatures)
            .all()
            .map((row) => ({
              ...row,
              sql: row.sql?.replace(/\r\n/g, "\n") ?? null,
            })),
        );
      if (signature(db) !== signature(reference))
        throw Error("备份数据结构不匹配");
    } finally {
      reference.close();
    }
    if (
      db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok" ||
      db.prepare("PRAGMA foreign_key_check").all().length
    )
      throw Error("备份完整性校验失败");
    for (const { hash: digest, bytes } of db
      .prepare("SELECT hash,bytes FROM assets")
      .iterate()) {
      if (hash(bytes) !== digest) throw Error("备份中的课件校验失败");
    }
    for (const doc of library.list()) {
      if (
        ![".pdf", ".pptx"].includes(path.extname(doc.name).toLowerCase()) ||
        !Number.isInteger(doc.pages) ||
        !validProgress(doc.page, doc.pages, doc.zoom, doc.rotation)
      )
        throw Error("备份中的文档记录异常");
      for (const note of library.notes(doc.id))
        if (!validAnchor(note.anchor, doc.pages))
          throw Error("备份中的原文定位无效");
    }
    for (const { id } of db.prepare("SELECT id FROM ai_threads").all()) {
      const thread = library.thread(id);
      if (
        (thread.anchor !== null &&
          !validAnchor(thread.anchor, library.document(thread.doc).pages)) ||
        (!thread.anchor && thread.image)
      )
        throw Error("会话来源无效");
      for (const turn of library.turns(id)) {
        if (!require("./agent-record.cjs").validRun(turn.run))
          throw Error("问答调用记录无效");
        for (const source of [...turn.sources, ...turn.citations])
          if (!validAnchor(source.anchor, library.document(thread.doc).pages))
            throw Error("问答引用无效");
      }
    }
    require("./learning-backup.cjs").validateLearningBackup(library);
    await require("./review-backup.cjs").validateReviewBackup(library);
    require("./workspace-store.cjs").validateWorkspace(library);
    return library;
  } catch (error) {
    library?.close();
    for (const suffix of ["", "-shm", "-wal", "-journal"])
      fs.rmSync(path.join(directory, "library.sqlite" + suffix), {
        force: true,
      });
    for (const name of fs.readdirSync(directory))
      if (/^library\.sqlite\.v[123456]-[\da-f-]+\.studybackup$/.test(name))
        fs.rmSync(path.join(directory, name));
    fs.rmdirSync(directory);
    throw error;
  }
}
module.exports = { Library, restoreBackup, validAnchor };
