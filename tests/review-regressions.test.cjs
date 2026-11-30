const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const { fixture } = require("./review-fixture.cjs");
const { Library } = require("../desktop/library.cjs");
const { validateReviewBackup } = require("../desktop/review-backup.cjs");
test("只停用和恢复来源时保留既有记忆状态和日程", async (t) => {
  const f = fixture(t),
    r = f.review,
    item = f.item("summary"),
    c = r.enroll(item.id),
    p = r.start({});
  r.reveal(p.id, c.id);
  await r.rate(p.id, c.id, 3, "toggle-source", c.version);
  const before = r.card(c.id);
  f.learning.edit(item.id, 1, item.payload, true);
  assert.ok(r.card(c.id).paused.includes("disabled"));
  f.learning.edit(item.id, 2, item.payload, false);
  assert.deepEqual(r.card(c.id).paused, []);
  assert.deepEqual(r.card(c.id).state, before.state);
  assert.equal(r.card(c.id).due, before.due);
});
test("手动改判不使已经保存的主观记忆反馈变成损坏备份", async (t) => {
  const f = fixture(t),
    r = f.review,
    c = r.enroll(f.item("exercise", "short").id),
    p = r.start({});
  r.answer(p.id, c.id, "质量乘速度", true);
  r.override(p.id, c.id, true);
  await r.rate(p.id, c.id, 3, "correct-grade", c.version);
  r.override(p.id, c.id, false);
  await validateReviewBackup(f.get());
});
test("内容相同的修订继续巩固已有卡，改判只撤回对应错误", async (t) => {
  const f = fixture(t);
  f.setTime(new Date(Date.now() - 60000).toISOString());
  const r = f.review,
    s = f.learning,
    q = f.item("exercise", "short"),
    c = r.enroll(q.id),
    p = r.start({});
  r.answer(p.id, c.id, "质量乘速度", true);
  r.override(p.id, c.id, true);
  await r.rate(p.id, c.id, 4, "easy-before-toggle", c.version);
  s.edit(q.id, 1, q.payload, true);
  s.edit(q.id, 2, q.payload, false);
  const practice = s.startPractice(f.doc.id, [q.id]);
  s.answer(practice.id, q.id, "错误回答", true);
  let saved = s.practice(practice.id);
  saved.answers[q.id] = {
    ...saved.answers[q.id],
    graded: true,
    correct: false,
  };
  s.savePractice(saved);
  assert.ok(r.card(c.id).reinforce);
  assert.ok(r.card(c.id).reinforce < r.card(c.id).due);
  saved = s.practice(practice.id);
  saved.answers[q.id].correct = true;
  s.savePractice(saved);
  assert.equal(r.card(c.id).reinforce, null);
  const q2 = f.item("exercise", "short"),
    p2 = s.startPractice(f.doc.id, [q2.id]);
  s.answer(p2.id, q2.id, "错误", true);
  s.overrideAssessment(p2.id, q2.id, false);
  const auto = r.cards().find((c) => c.item === q2.id);
  s.overrideAssessment(p2.id, q2.id, true);
  assert.ok(r.card(auto.id).paused.includes("corrected"));
  s.edit(q2.id, 1, q2.payload, true);
  s.edit(q2.id, 2, q2.payload, false);
  const p3 = s.startPractice(f.doc.id, [q2.id]);
  s.answer(p3.id, q2.id, "错误", true);
  s.overrideAssessment(p3.id, q2.id, false);
  assert.deepEqual(r.card(auto.id).paused, []);
  s.overrideAssessment(p3.id, q2.id, true);
  assert.ok(r.card(auto.id).paused.includes("corrected"));
  await validateReviewBackup(f.get());
});
test("开关切换或历史练习续答不会把旧错误重新作为新错题纳入", (t) => {
  const f = fixture(t),
    s = f.learning,
    r = f.review,
    a = f.item(),
    b = f.item();
  r.settings({ autoWrong: false });
  const p = s.startPractice(f.doc.id, [a.id, b.id]);
  s.answer(p.id, a.id, "1", true);
  r.settings({ autoWrong: true });
  s.answer(p.id, b.id, "0", true);
  assert.equal(r.cards({}).length, 0);
});
test("跨课程共享每日限额，跨日短间隔按不同卡计数", async (t) => {
  const f = fixture(t),
    r = f.review;
  const other = f.get().addDocument({
    name: "math.pdf",
    course: "数学",
    source: Buffer.from("m"),
    pdf: Buffer.from("m"),
    pages: 1,
    converter: "test",
  });
  const one = r.enroll(f.item("summary").id);
  r.enroll(f.item("summary", "single", other).id);
  r.settings({ newLimit: 1, dailyLimit: 1 });
  const p = r.start({ course: "物理" });
  r.reveal(p.id, one.id);
  await r.rate(p.id, one.id, 1, "one", one.version);
  assert.throws(() => r.start({ course: "数学" }), /建议量/);
  const p2 = r.start({ course: "数学", extra: true }),
    two = p2.cards[0];
  r.reveal(p2.id, two.id);
  await r.rate(p2.id, two.id, 1, "two", two.version);
  f.setTime("2026-11-27T02:00:00.000Z");
  assert.equal(r.start({}).cards.length, 1);
});
test("缺失作答索引的备份不能被当作完整资料库接受", async (t) => {
  const f = fixture(t),
    s = f.learning,
    q = f.item(),
    p = s.startPractice(f.doc.id, [q.id]);
  s.answer(p.id, q.id, "1", true);
  f.get().db.exec("DELETE FROM exercise_attempts");
  await assert.rejects(validateReviewBackup(f.get()), /复习/);
});
test("历史索引导入中断时整体迁移回滚，重开可继续且不自动纳入旧错题", async (t) => {
  const f = fixture(t),
    s = f.learning,
    q = f.item(),
    q2 = f.item(),
    p = s.startPractice(f.doc.id, [q.id, q2.id]);
  s.answer(p.id, q.id, "1", true);
  const db = f.get().db;
  for (const table of [
    "review_events",
    "review_sessions",
    "review_cards",
    "exercise_attempts",
    "study_questions",
    "review_settings",
    "document_meta",
    "document_index",
    "saved_views",
  ])
    db.exec("DROP TABLE " + table);
  db.exec("PRAGMA user_version=4");
  const dir = path.join(f.root, "migration");
  fs.mkdirSync(dir);
  await f.get().exportBackup(path.join(dir, "library.sqlite"));
  const attempts = require("../desktop/exercise-attempts.cjs"),
    original = attempts.importHistory;
  attempts.importHistory = () => {
    throw Error("模拟迁移中断");
  };
  try {
    assert.throws(() => new Library(dir), /模拟迁移中断/);
  } finally {
    attempts.importHistory = original;
  }
  const reopened = new Library(dir);
  try {
    assert.equal(
      reopened.db.prepare("SELECT count(*) n FROM exercise_attempts").get().n,
      1,
    );
    const ls = new (require("../desktop/learning-store.cjs").LearningStore)(
      () => reopened,
    );
    ls.answer(p.id, q2.id, "0", true);
    assert.equal(
      reopened.db.prepare("SELECT count(*) n FROM review_cards").get().n,
      0,
    );
  } finally {
    reopened.close();
  }
});
