const test = require("node:test"),
  assert = require("node:assert/strict");
const { fixture } = require("./review-fixture.cjs");
const { Assessments } = require("../desktop/assessment.cjs");
test("复习简答复用评分，迟到响应不覆盖人工结果，重启保留待记忆反馈状态", async (t) => {
  const f = fixture(t),
    r = f.review,
    c = r.enroll(f.item("exercise", "short").id),
    p = r.start({});
  r.answer(p.id, c.id, "质量乘速度", true);
  let resolve;
  const grades = new Assessments(
    f.get,
    { load: () => ({ model: "test" }) },
    () => new Promise((done) => (resolve = done)),
    r.assessmentStore(),
  );
  const waiting = grades.grade(p.id, c.id);
  r.override(p.id, c.id, true);
  resolve(JSON.stringify({ score: 0, correct: false, feedback: "迟到错误" }));
  await waiting;
  assert.equal(r.session(p.id).answers[c.id].correct, true);
  f.reopen();
  assert.equal(r.session(p.id).status, "active");
  await r.rate(p.id, c.id, 3, "short-rate", c.version);
  r.override(p.id, c.id, false);
  assert.equal(r.wrong({})[0].correct, false);
  assert.equal(r.card(c.id).state.reps, 1);
});
