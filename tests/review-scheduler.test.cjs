const test = require("node:test");
const assert = require("node:assert/strict");
const s = require("../desktop/review-scheduler.cjs");
test("FSRS 四级反馈可序列化、确定重放，忘记使用短间隔", async () => {
  const now = "2026-11-26T02:00:00.000Z";
  const c = await s.newCard(now, "stable-card");
  const results = await Promise.all(
    [1, 2, 3, 4].map((r) => s.review(c, r, now)),
  );
  assert.equal(results[0].card.dueAt, "2026-11-26T02:01:00.000Z");
  assert.ok(
    Date.parse(results[3].card.dueAt) > Date.parse(results[2].card.dueAt),
  );
  assert.deepEqual(
    await s.review(JSON.parse(JSON.stringify(c)), 3, now),
    results[2],
  );
  assert.equal(results[2].card.reps, 1);
  assert.equal(results[2].algorithm.model, "FSRS-7");
  assert.equal(s.validState(results[2].card), true);
  await assert.rejects(
    s.review(results[2].card, 3, "2026-11-25T00:00:00.000Z"),
    /时间/,
  );
  await assert.rejects(s.review(c, 5, now), /反馈/);
  assert.equal(s.validState({ ...results[2].card, stability: -1 }), false);
});
test("学习日按固定时区，夏令时与跨年不按固定 24 小时假设计算", () => {
  assert.equal(
    s.dayKey("2026-11-26T16:01:00.000Z", "Asia/Shanghai"),
    "2026-11-27",
  );
  assert.equal(
    s.nextDay("2026-12-31T20:00:00.000Z", "Asia/Shanghai"),
    "2027-01-01T16:00:00.000Z",
  );
  assert.equal(
    s.nextDay("2026-03-08T05:00:00.000Z", "America/New_York"),
    "2026-03-09T04:00:00.000Z",
  );
  assert.throws(
    () => s.dayKey("2026-01-01T00:00:00.000Z", "invalid-zone"),
    /时区/,
  );
});
