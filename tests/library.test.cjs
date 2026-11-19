const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Library, restoreBackup } = require("../desktop/library.cjs");

test("版本、圈画、笔记和阅读位置可以脱离源路径恢复，损坏的文件不能恢复", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "study-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = Buffer.from("original demo fixture");
  const pdf = Buffer.from("rendered demo fixture");
  let lib = new Library(path.join(root, "one"));
  const doc = lib.addDocument({
    name: "统计学.pptx",
    course: "统计学",
    source,
    pdf,
    pages: 2,
    converter: "fixture",
  });
  assert.equal(
    lib.addDocument({
      name: "统计学.pptx",
      course: "统计学",
      source,
      pdf,
      pages: 2,
      converter: "fixture",
    }).id,
    doc.id,
  );
  const second = lib.addDocument({
    name: "统计学.pptx",
    course: "统计学",
    source: Buffer.from("updated"),
    pdf,
    pages: 2,
    converter: "fixture",
  });
  assert.notEqual(doc.id, second.id);
  lib.progress(doc.id, 2, 1.5, 90);
  const anchor = {
    kind: "box",
    page: 2,
    points: [
      [42, 50],
      [120, 100],
    ],
    quote: "",
  };
  const note = lib.annotate(doc.id, anchor, "图表拐点");
  lib.editNote(note.id, "检查斜率");
  assert.throws(() => lib.annotate(doc.id, { ...anchor, page: 3 }, ""));
  const backup = path.join(root, "copy.studybackup");
  await lib.exportBackup(backup);
  lib.close();
  lib = new Library(path.join(root, "one"));
  assert.equal(lib.list().find((d) => d.id === doc.id).page, 2);
  lib.close();
  const recovered = await restoreBackup(backup, path.join(root, "two"));
  try {
    assert.equal(recovered.list().length, 2);
    assert.deepEqual(recovered.pdf(doc.id), pdf);
    assert.equal(recovered.notes(doc.id)[0].body, "检查斜率");
    assert.deepEqual(recovered.notes(doc.id)[0].anchor, anchor);
    assert.equal(recovered.list().find((d) => d.id === doc.id).rotation, 90);
  } finally {
    recovered.close();
  }
  const { DatabaseSync } = require("node:sqlite");
  let damaged = new DatabaseSync(backup);
  damaged.exec("UPDATE documents SET rotation=47");
  damaged.close();
  await assert.rejects(restoreBackup(backup, path.join(root, "bad-state")));
  assert.equal(fs.existsSync(path.join(root, "bad-state")), false);
  damaged = new DatabaseSync(backup);
  damaged.exec("UPDATE documents SET rotation=90");
  damaged.exec("UPDATE assets SET bytes=x'01'");
  damaged.close();
  await assert.rejects(restoreBackup(backup, path.join(root, "three")));
});
