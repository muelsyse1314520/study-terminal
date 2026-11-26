const test = require("node:test"),
  assert = require("node:assert/strict");
const { fixture } = require("./review-fixture.cjs");
test("复习提交幂等、重启续答、错误反馈限制与撤销", async (t) => {
  const f = fixture(t),
    r = f.review,
    c = r.enroll(f.item().id),
    run = r.start({});
  r.answer(run.id, c.id, "1", false);
  f.reopen();
  assert.equal(r.session(run.id).answers[c.id].value, "1");
  r.answer(run.id, c.id, "1", true);
  await assert.rejects(
    r.rate(run.id, c.id, 4, "bad-rating", c.version),
    /忘记/,
  );
  const after = await r.rate(run.id, c.id, 1, "rate-once", c.version);
  assert.deepEqual(
    await r.rate(run.id, c.id, 1, "rate-once", c.version),
    after,
  );
  assert.equal(r.card(c.id).state.reps, 1);
  assert.equal(r.history({}).length, 1);
  r.undo(run.id);
  assert.equal(r.card(c.id).state, null);
  assert.equal(r.session(run.id).answers[c.id].rating, undefined);
  await assert.rejects(
    r.rate(run.id, c.id, 1, "stale", c.version),
    /更新|版本/,
  );
  await r.rate(run.id, c.id, 1, "new-rating", r.card(c.id).version);
  assert.equal(r.card(c.id).state.reps, 1);
});
test("跨课件队列保存快照；停用来源拒绝继续提交", (t) => {
  const f = fixture(t),
    r = f.review,
    one = f.item("summary");
  const d = f.get().addDocument({
    name: "other.pdf",
    course: "数学",
    source: Buffer.from("other"),
    pdf: Buffer.from("other"),
    pages: 1,
    converter: "test",
  });
  r.enroll(one.id);
  r.enroll(f.item("exercise", "boolean", d).id);
  const run = r.start({});
  assert.equal(new Set(run.cards.map((c) => c.doc)).size, 2);
  assert.equal(r.start({}).id, run.id);
  f.learning.edit(one.id, one.revision, one.payload, true);
  const card = run.cards.find((c) => c.item === one.id);
  assert.throws(() => r.reveal(run.id, card.id), /停用|更新/);
});
test("普通练习只对有效错误自动纳入，改判撤回；历史错题不自动建卡", (t) => {
  const f = fixture(t),
    r = f.review,
    s = f.learning,
    item = f.item("exercise", "short");
  let p = s.startPractice(f.doc.id, [item.id]);
  s.answer(p.id, item.id, "质量乘速度", true);
  assert.equal(r.cards({}).length, 0);
  s.overrideAssessment(p.id, item.id, false);
  assert.equal(r.cards({}).length, 1);
  assert.equal(r.wrong({})[0].wrongCount, 1);
  s.overrideAssessment(p.id, item.id, true);
  assert.equal(r.wrong({})[0].wrongCount, 0);
  assert.ok(r.cards({})[0].paused.includes("corrected"));
  r.settings({ autoWrong: false });
  const next = f.item();
  p = s.startPractice(f.doc.id, [next.id]);
  s.answer(p.id, next.id, "1", true);
  assert.equal(r.cards({}).length, 1);
});
test("每日限额显示积压，跨日到期保留；提前看答案不能选记得", async (t) => {
  const f = fixture(t),
    r = f.review;
  r.settings({ newLimit: 1, dailyLimit: 1 });
  const c = r.enroll(f.item().id);
  r.enroll(f.item("summary").id);
  assert.equal(r.overview().newCount, 2);
  const run = r.start({});
  assert.equal(run.cards.length, 1);
  const selected = run.cards[0];
  r.reveal(run.id, selected.id);
  if (selected.kind === "exercise")
    await assert.rejects(
      r.rate(run.id, selected.id, 3, "a", selected.version),
      /忘记/,
    );
  await r.rate(run.id, selected.id, 1, "b", selected.version);
  assert.equal(r.overview().completed, 1);
  assert.equal(r.overview().newCount, 1);
  f.setTime("2026-11-27T02:00:00.000Z");
  assert.ok(r.overview().dueCount >= 1);
  assert.ok(r.card(c.id).due <= "2026-11-27T02:00:00.000Z");
});
