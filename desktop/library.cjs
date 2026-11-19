const { DatabaseSync, backup } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");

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

function validAnchor(anchor, pages) {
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
    try {
      this.db.exec("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON");
      if (fresh) this.db.exec("BEGIN;" + schema + "COMMIT");
      if (
        this.db.prepare("PRAGMA application_id").get().application_id !==
          1398035780 ||
        this.db.prepare("PRAGMA user_version").get().user_version !== 1
      )
        throw Error("资料库格式不受支持");
      this.db.exec("PRAGMA journal_mode=WAL");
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
      reference.exec(schema);
      const signatures =
        "SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name";
      if (
        JSON.stringify(db.prepare(signatures).all()) !==
        JSON.stringify(reference.prepare(signatures).all())
      )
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
    return library;
  } catch (error) {
    library?.close();
    for (const suffix of ["", "-shm", "-wal", "-journal"])
      fs.rmSync(path.join(directory, "library.sqlite" + suffix), {
        force: true,
      });
    fs.rmdirSync(directory);
    throw error;
  }
}
module.exports = { Library, restoreBackup };
