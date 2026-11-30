const test = require("node:test"),
  assert = require("node:assert/strict"),
  path = require("node:path");
const { fixture } = require("./review-fixture.cjs");
const { deleteContent } = require("../desktop/delete-content.cjs");
const { restoreBackup } = require("../desktop/library.cjs");
const { QuestionsStore } = require("../desktop/questions-store.cjs");
async function restored(f) {
  const file = path.join(f.root, "after.studybackup");
  await f.get().exportBackup(file);
  const lib = await restoreBackup(file, path.join(f.root, "restored"));
  lib.close();
}
test("删除题目保留同次练习和复习中其他题目的作答，删除后可重开及恢复", async (t) => {
  const f = fixture(t),
    a = f.item(),
    b = f.item();
  const p = f.learning.startPractice(f.doc.id, [a.id, b.id]);
  f.learning.answer(p.id, b.id, "0", true);
  const ca = f.review.enroll(a.id),
    cb = f.review.enroll(b.id),
    run = f.review.start({});
  f.review.answer(run.id, cb.id, "0", true);
  f.review.reveal(run.id, cb.id);
  await f.review.rate(run.id, cb.id, 3, "keep-b", cb.version);
  f.review.reveal(run.id, ca.id);
  await f.review.rate(run.id, ca.id, 1, "delete-a", ca.version);
  deleteContent(f.get(), "items", [a.id]);
  assert.deepEqual(
    f.learning.practice(p.id).questions.map((q) => q.id),
    [b.id],
  );
  assert.equal(f.learning.practice(p.id).answers[b.id].correct, true);
  assert.equal(f.review.session(run.id).cards.length, 1);
  assert.equal(f.review.session(run.id).answers[cb.id].rating, 3);
  assert.equal(f.review.history({}).length, 1);
  assert.equal(f.get().db.prepare("PRAGMA foreign_key_check").all().length, 0);
  f.reopen();
  await restored(f);
});
test("删除知识点解除题目关联，保留题目、已作答快照和修订一致性", async (t) => {
  const f = fixture(t),
    k = f.item("summary");
  const j = f.learning.create(
    f.doc.id,
    "exercise",
    {
      start: 1,
      end: 1,
      count: 1,
      types: ["single"],
      extrapolate: false,
      conceptIds: [k.id],
    },
    { endpoint: "http://localhost", model: "test", reasoning: "default" },
  );
  f.learning.finish(j.id, [
    {
      type: "single",
      prompt: "关联题",
      options: ["A", "B"],
      answer: "0",
      explanation: "解释",
      kind: "fact",
      sources: ["S1"],
      concepts: [k.id],
    },
  ]);
  const q = f.learning.items(f.doc.id, "exercise")[0],
    p = f.learning.startPractice(f.doc.id, [q.id]);
  f.learning.answer(p.id, q.id, "0", true);
  f.review.enroll(q.id);
  const run = f.review.start({});
  new QuestionsStore(f.get).save({
    title: "关联疑问",
    source: { kind: "item", id: k.id },
  });
  deleteContent(f.get(), "items", [k.id]);
  assert.deepEqual(f.learning.item(q.id).payload.concepts, []);
  assert.equal(f.learning.practice(p.id).answers[q.id].correct, true);
  assert.deepEqual(
    f.review.session(run.id).cards[0].snapshot.payload.concepts,
    [],
  );
  assert.equal(new QuestionsStore(f.get).list({}).length, 0);
  await restored(f);
});
test("整份资料删除关联内容，保留共享文件的其他课件和独立疑问，批量操作原子性", async (t) => {
  const f = fixture(t),
    lib = f.get(),
    keep = lib.addDocument({
      name: "keep.pdf",
      course: "另一课",
      source: Buffer.from("test"),
      pdf: Buffer.from("test"),
      pages: 2,
      converter: "test",
    });
  const a = f.item(),
    b = f.item("summary", "single", keep);
  f.review.enroll(a.id);
  f.review.enroll(b.id);
  f.review.start({});
  lib.annotate(f.doc.id, f.anchor, "删除笔记");
  new QuestionsStore(f.get).save({
    title: "独立疑问",
    source: { kind: "free" },
  });
  assert.throws(() => deleteContent(lib, "documents", [f.doc.id, "missing"]));
  assert.equal(lib.list().length, 2);
  deleteContent(lib, "documents", [f.doc.id]);
  assert.equal(lib.list().length, 1);
  assert.equal(lib.document(keep.id).name, "keep.pdf");
  assert.ok(lib.pdf(keep.id));
  assert.equal(f.review.cards({}).length, 1);
  assert.equal(new QuestionsStore(f.get).list({}).length, 1);
  assert.equal(lib.db.prepare("SELECT count(*) n FROM notes").get().n, 0);
  assert.equal(lib.db.prepare("PRAGMA foreign_key_check").all().length, 0);
  await restored(f);
});
