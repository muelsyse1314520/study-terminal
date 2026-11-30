const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { DatabaseSync } = require("node:sqlite"),
  { createHash } = require("node:crypto");
const { Library, restoreBackup } = require("../desktop/library.cjs");
for (const version of [1, 2, 3, 4, 5, 6])
  for (const lineEnding of ["LF", "CRLF"]) {
    test(`schema ${version} 资料库升级、快照恢复及损坏校验 [${lineEnding}]`, async (t) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "study-v1-"));
      let lib;
      t.after(() => {
        lib?.close();
        fs.rmSync(root, { recursive: true, force: true });
      });
      const directory = path.join(root, "old");
      fs.mkdirSync(directory);
      const db = new DatabaseSync(path.join(directory, "library.sqlite"));
      db.exec(
        fs
          .readFileSync(
            path.join(__dirname, `fixtures/v${version}-schema.sql`),
            "utf8",
          )
          .replace(/\r\n?/g, "\n")
          .replace(/\n/g, lineEnding === "CRLF" ? "\r\n" : "\n"),
      );
      const bytes = Buffer.from("synthetic old PDF"),
        hash = createHash("sha256").update(bytes).digest("hex");
      db.prepare("INSERT INTO assets VALUES (?,?)").run(hash, bytes);
      db.prepare("INSERT INTO documents VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(
        "old",
        "old.pdf",
        "physics",
        hash,
        hash,
        3,
        "PDF",
        "2026-11-17",
        2,
        1.5,
        90,
        123,
      );
      const anchor = {
        kind: "highlight",
        page: 2,
        points: [
          [1, 2],
          [4, 6],
        ],
        quote: "旧批注",
      };
      db.prepare("INSERT INTO notes VALUES (?,?,?,?,?)").run(
        "n",
        "old",
        JSON.stringify(anchor),
        "保留的笔记",
        "2026-11-17",
      );
      db.close();
      lib = new Library(directory);
      assert.equal(lib.document("old").page, 2);
      assert.equal(lib.document("old").rotation, 90);
      assert.equal(lib.document("old").zoom, 1.5);
      assert.deepEqual(lib.pdf("old"), bytes);
      assert.equal(lib.notes("old")[0].body, "保留的笔记");
      assert.equal(lib.db.prepare("PRAGMA user_version").get().user_version, 7);
      const backups = fs
        .readdirSync(directory)
        .filter((f) => f.endsWith(".studybackup"));
      assert.equal(backups.length, 1);
      const oldBackup = path.join(directory, backups[0]);
      const prior = new DatabaseSync(oldBackup, { readOnly: true });
      assert.equal(
        prior.prepare("PRAGMA user_version").get().user_version,
        version,
      );
      prior.close();
      lib.close();
      lib = new Library(directory);
      assert.equal(
        fs.readdirSync(directory).filter((f) => f.endsWith(".studybackup"))
          .length,
        1,
      );
      const restored = await restoreBackup(
        oldBackup,
        path.join(root, "restored"),
      );
      assert.equal(restored.notes("old")[0].body, "保留的笔记");
      restored.close();
      const corrupt = path.join(root, "corrupt.studybackup");
      fs.copyFileSync(oldBackup, corrupt);
      const damaged = new DatabaseSync(corrupt);
      damaged.prepare("UPDATE assets SET bytes=?").run(Buffer.from("damaged"));
      damaged.close();
      const candidate = path.join(root, "candidate");
      await assert.rejects(restoreBackup(corrupt, candidate), /课件校验失败/);
      assert.equal(fs.existsSync(candidate), false);
      const modified = path.join(root, "modified.studybackup");
      fs.copyFileSync(oldBackup, modified);
      const changed = new DatabaseSync(modified);
      changed.exec("ALTER TABLE notes ADD COLUMN unexpected TEXT");
      changed.close();
      const alteredCandidate = path.join(root, "altered-candidate");
      await assert.rejects(
        restoreBackup(modified, alteredCandidate),
        /备份数据结构不匹配/,
      );
      assert.equal(fs.existsSync(alteredCandidate), false);
    });
  }
