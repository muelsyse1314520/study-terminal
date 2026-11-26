const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { fixture } = require("./review-fixture.cjs");
const { restoreBackup } = require("../desktop/library.cjs");
const { QuestionsStore } = require("../desktop/questions-store.cjs");
test("纳入幂等，内容修订暂停旧卡，采用新版保留历史周期", (t) => {
  const f = fixture(t),
    r = f.review,
    item = f.item("summary");
  const c = r.enroll(item.id);
  assert.equal(r.enroll(item.id).id, c.id);
  assert.equal(r.cards({}).length, 1);
  r.change(c.id, "pause", c.version);
  assert.ok(r.card(c.id).paused.includes("user"));
  f.learning.edit(item.id, 1, { ...item.payload, body: "修订正文" }, false);
  assert.ok(r.card(c.id).paused.includes("revision"));
  assert.throws(() => r.change(c.id, "resume", r.card(c.id).version), /更新/);
  const fresh = r.change(c.id, "adopt", r.card(c.id).version);
  assert.equal(fresh.revision, 2);
  assert.equal(fresh.state, null);
  assert.ok(fresh.paused.includes("user"));
  r.change(c.id, "resume", fresh.version);
  assert.equal(r.cards({ available: true }).length, 1);
});
test("疑问保存原始摘要、支持独立问题和解决后重开，拒绝无效锚点与过期写入", (t) => {
  const f = fixture(t),
    q = new QuestionsStore(f.get, f.clock);
  const note = f.get().annotate(f.doc.id, f.anchor, "还不理解冲量");
  const saved = q.save({
    title: "冲量和动量的区别",
    body: "如何理解？",
    source: { kind: "note", id: note.id },
  });
  f.get().removeNote(note.id);
  assert.equal(q.get(saved.id).source.excerpt, "还不理解冲量");
  const resolved = q.save({
    ...saved,
    status: "resolved",
    resolution: "动量是状态，冲量描述变化。",
  });
  assert.throws(() => q.save({ ...saved, status: "archived" }), /更新|版本/);
  assert.equal(q.save({ ...resolved, status: "open" }).status, "open");
  const free = q.save({
    title: "独立疑问",
    body: "无来源",
    source: { kind: "free" },
  });
  assert.equal(free.source.doc, null);
  assert.equal(free.source.anchor, null);
  assert.throws(
    () =>
      q.save({
        title: "非法",
        source: {
          kind: "selection",
          doc: f.doc.id,
          anchor: { ...f.anchor, page: 999 },
        },
      }),
    /定位/,
  );
});
test("schema 5 备份保留复习和疑问，损坏算法状态拒绝并清理候选库", async (t) => {
  const f = fixture(t),
    c = f.review.enroll(f.item("summary").id);
  const run = f.review.start({});
  f.review.reveal(run.id, c.id);
  await f.review.rate(run.id, c.id, 3, "rate-backup", c.version);
  new QuestionsStore(f.get).save({
    title: "备份疑问",
    source: { kind: "free" },
  });
  const file = path.join(f.root, "copy.studybackup");
  await f.get().exportBackup(file);
  const restored = await restoreBackup(file, path.join(f.root, "restored"));
  assert.equal(
    restored.db.prepare("PRAGMA user_version").get().user_version,
    5,
  );
  assert.equal(
    restored.db.prepare("SELECT count(*) n FROM review_events").get().n,
    1,
  );
  assert.equal(new QuestionsStore(() => restored).list({}).length, 1);
  restored.close();
  const corrupt = new DatabaseSync(file);
  corrupt
    .prepare("UPDATE review_cards SET state=?")
    .run(JSON.stringify({ stability: -1 }));
  corrupt.close();
  const target = path.join(f.root, "bad");
  await assert.rejects(restoreBackup(file, target), /复习/);
  assert.equal(fs.existsSync(target), false);
});
