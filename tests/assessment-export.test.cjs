const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Library, restoreBackup } = require("../desktop/library.cjs");
const { LearningStore } = require("../desktop/learning-store.cjs");
const {
  Assessments,
  validAssessment,
  recoverAssessments,
} = require("../desktop/assessment.cjs");
const {
  summarySnapshot,
  summaryMarkdown,
} = require("../desktop/summary-export.cjs");
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "study-assess-")),
    lib = new Library(path.join(root, "db")),
    store = new LearningStore(() => lib);
  t.after(() => {
    lib.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const doc = lib.addDocument({
    name: "中文课程.pdf",
    course: "力学",
    source: Buffer.from("pdf"),
    pdf: Buffer.from("pdf"),
    pages: 1,
    converter: "test",
  });
  lib.indexPage(doc.id, 1, [
    {
      text: "动量 p=mv",
      anchor: {
        kind: "highlight",
        page: 1,
        points: [
          [0, 0],
          [1, 1],
        ],
        quote: "动量",
      },
    },
  ]);
  return { root, lib, store, doc };
}
const config = {
  model: "mock",
  endpoint: "http://localhost/v1/chat/completions",
  key: "PRIVATE-KEY",
};
test("评分状态拒绝损坏的错误对象；重启中断与手动判定不会被迟到响应覆盖", async (t) => {
  const f = fixture(t),
    s = f.store,
    j = s.create(
      f.doc.id,
      "exercise",
      { start: 1, end: 1, count: 1, types: ["short"], extrapolate: false },
      config,
    );
  s.finish(j.id, [
    {
      type: "short",
      prompt: "写出动量",
      options: [],
      answer: "p=mv",
      explanation: "经典力学",
      kind: "fact",
      sources: ["S1"],
      concepts: [],
    },
  ]);
  const q = s.items(f.doc.id, "exercise")[0],
    p = s.startPractice(f.doc.id, [q.id]);
  s.answer(p.id, q.id, "p=mv", true);
  assert.equal(
    validAssessment(
      {
        submitted: true,
        graded: false,
        correct: null,
        assessment: { status: "failed", model: "m", error: { message: "bad" } },
      },
      "short",
    ),
    false,
  );
  let resolve,
    calls = 0;
  const runner = new Assessments(
    () => f.lib,
    { load: () => config },
    () => {
      calls++;
      return new Promise((r) => (resolve = r));
    },
  );
  const work = runner.grade(p.id, q.id);
  const duplicate = runner.grade(p.id, q.id);
  assert.equal(calls, 1);
  const pending = s.practice(p.id).answers[q.id];
  assert.equal(pending.assessment.status, "pending");
  // Replaying a saved answer must not remove the pending grading request.
  s.answer(p.id, q.id, "p=mv", true);
  assert.equal(s.practice(p.id).answers[q.id].assessment.status, "pending");
  s.overrideAssessment(p.id, q.id, false);
  resolve(JSON.stringify({ score: 100, correct: true, feedback: "公式正确" }));
  await Promise.all([work, duplicate]);
  assert.equal(s.practice(p.id).answers[q.id].correct, false);
  const next = s.startPractice(f.doc.id, [q.id]);
  s.answer(next.id, q.id, "mv", true);
  const row = s.practice(next.id);
  row.answers[q.id].assessment = { status: "pending", model: "m" };
  s.savePractice(row);
  recoverAssessments(f.lib.db);
  assert.equal(s.practice(next.id).answers[q.id].assessment.status, "failed");
  assert.equal(s.practice(next.id).answers[q.id].value, "mv");
});
test("简答AI评分持久化，人工改判保留AI依据；失败保留作答并可重试", async (t) => {
  const f = fixture(t),
    s = f.store,
    j = s.create(
      f.doc.id,
      "exercise",
      { start: 1, end: 1, count: 1, types: ["short"], extrapolate: false },
      config,
    );
  s.finish(j.id, [
    {
      type: "short",
      prompt: "写出动量公式",
      options: [],
      answer: "$p=mv$",
      explanation: "经典力学",
      kind: "fact",
      sources: ["S1"],
      concepts: [],
    },
  ]);
  const q = s.items(f.doc.id, "exercise")[0],
    p = s.startPractice(f.doc.id, [q.id]);
  s.answer(p.id, q.id, "p=mv", true);
  let fail = true,
    calls = 0;
  const runner = new Assessments(
    () => f.lib,
    { load: () => config },
    async (c, m) => {
      calls++;
      assert.equal(c.key, "PRIVATE-KEY");
      assert.ok(m[1].content.includes("p=mv"));
      if (fail) throw Error("连接失败");
      return JSON.stringify({
        score: 85,
        correct: true,
        feedback: "公式正确，建议说明变量含义。",
      });
    },
  );
  let result = await runner.grade(p.id, q.id);
  assert.equal(result.answers[q.id].graded, false);
  assert.equal(result.answers[q.id].assessment.status, "failed");
  assert.equal(result.answers[q.id].value, "p=mv");
  fail = false;
  result = await runner.grade(p.id, q.id);
  assert.equal(result.status, "complete");
  assert.equal(result.answers[q.id].correct, true);
  await runner.grade(p.id, q.id);
  assert.equal(calls, 2);
  result = s.overrideAssessment(p.id, q.id, false);
  assert.equal(result.answers[q.id].correct, false);
  assert.equal(result.answers[q.id].assessment.correct, true);
  assert.equal(result.answers[q.id].assessment.override, false);
  const backup = path.join(f.root, "copy.studybackup");
  await f.lib.exportBackup(backup);
  const copy = await restoreBackup(backup, path.join(f.root, "restore"));
  assert.equal(
    new LearningStore(() => copy).practice(p.id).answers[q.id].assessment.score,
    85,
  );
  copy.close();
  assert.ok(!fs.readFileSync(backup).includes(Buffer.from("PRIVATE-KEY")));
});
test("导出来自当前修订，隔离文档并保留中文公式、独立引用和未覆盖页说明", (t) => {
  const f = fixture(t),
    s = f.store,
    j = s.create(
      f.doc.id,
      "summary",
      { start: 1, end: 1, extrapolate: false },
      config,
    );
  s.finish(j.id, [
    {
      title: "动量",
      kind: "fact",
      body: "公式 $p=mv$，参考 [S1]。\n\n```text\n\\(literal\\)\n```",
      conditions: "经典力学",
      confusions: "不要与动能混淆",
      sources: ["S1"],
    },
  ]);
  const item = s.items(f.doc.id, "summary")[0];
  s.edit(item.id, 1, { ...item.payload, body: "已修订 $p=mv$ [S1]" }, false);
  const snapshot = summarySnapshot(f.lib, f.doc.id, [item.id]);
  const md = summaryMarkdown(snapshot);
  assert.match(md, /已修订 \$p=mv\$/);
  assert.match(md, /第 1 页/);
  assert.equal(snapshot.items[0].revision, 2);
  assert.throws(() => summarySnapshot(f.lib, "wrong", [item.id]));
  s.edit(item.id, 2, s.item(item.id).payload, true);
  assert.throws(() => summarySnapshot(f.lib, f.doc.id, [item.id]), /停用/);
});
