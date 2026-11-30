const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Library, restoreBackup } = require("../desktop/library.cjs");
const { DatabaseSync } = require("node:sqlite");
const { LearningStore } = require("../desktop/learning-store.cjs");
const { LearningJobs } = require("../desktop/learning-jobs.cjs");
const { validateResults } = require("../desktop/learning-validation.cjs");
const config = {
  endpoint: "http://127.0.0.1:7/chat/completions",
  model: "test",
  reasoning: "default",
  key: "NEVER_PERSIST",
};
const summary = {
  title: "冲量",
  kind: "fact",
  body: "冲量等于动量变化。",
  conditions: "适用经典力学",
  confusions: "区分力与冲量",
  sources: ["S1"],
};
const question = {
  type: "single",
  prompt: "冲量等于什么？",
  options: ["动量变化", "质量"],
  answer: "0",
  explanation: "由原文可知。",
  kind: "fact",
  sources: ["S1"],
  concepts: [],
};
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "study-learning-"));
  let lib = new Library(path.join(root, "lib"));
  const doc = lib.addDocument({
    name: "physics.pdf",
    course: "physics",
    source: Buffer.from("pdf"),
    pdf: Buffer.from("pdf"),
    pages: 3,
    converter: "test",
  });
  lib.indexPage(doc.id, 1, [
    {
      text: "冲量等于动量变化。",
      anchor: {
        page: 1,
        kind: "highlight",
        quote: "冲量等于动量变化。",
        points: [
          [0, 0],
          [20, 20],
        ],
      },
    },
  ]);
  const get = () => lib;
  t.after(() => {
    lib.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    doc,
    get,
    reopen() {
      lib.close();
      lib = new Library(path.join(root, "lib"));
    },
    store: new LearningStore(get),
  };
}
test("生成内容校验拒绝伪造引用、重复选项、答案越界与未授权外推", () => {
  const ctx = {
    sources: [{ id: "S1" }],
    concepts: [],
    options: { extrapolate: false, types: ["single"], count: 1 },
  };
  assert.equal(validateResults("summary", { items: [summary] }, ctx).length, 1);
  for (const change of [{ sources: ["S99"] }, { kind: "extension" }])
    assert.throws(() =>
      validateResults("summary", { items: [{ ...summary, ...change }] }, ctx),
    );
  for (const change of [
    { answer: "7" },
    { options: ["一样", "一样"] },
    { sources: [] },
    { concepts: ["alien"] },
  ])
    assert.throws(() =>
      validateResults("exercise", { items: [{ ...question, ...change }] }, ctx),
    );
});
test("JSON 布尔答案和整数索引兼容，持久化答案仍为字符串", () => {
  const ctx = {
    sources: [{ id: "S1" }],
    concepts: [],
    options: { extrapolate: false, types: ["single", "boolean", "short"] },
  };
  for (const value of [true, false]) {
    const input = { ...question, type: "boolean", options: [], answer: value };
    assert.equal(
      validateResults("exercise", { items: [input] }, ctx, {
        modelOutput: true,
      })[0].answer,
      String(value),
    );
    assert.throws(
      () => validateResults("exercise", { items: [input] }, ctx),
      /参考答案/,
      "stored/backup payloads must remain strict",
    );
    assert.equal(
      input.answer,
      value,
      "normalization must not mutate the draft",
    );
  }
  assert.equal(
    validateResults("exercise", { items: [{ ...question, answer: 0 }] }, ctx, {
      modelOutput: true,
    })[0].answer,
    "0",
  );
  for (const change of [
    { answer: -1 },
    { answer: 2 },
    { answer: 0.5 },
    { answer: "A" },
    { answer: true },
    { type: "boolean", options: [], answer: 0 },
    { type: "short", options: [], answer: false },
    { answer: 0, sources: ["S99"] },
  ])
    assert.throws(() =>
      validateResults(
        "exercise",
        { items: [{ ...question, ...change }] },
        ctx,
        { modelOutput: true },
      ),
    );
});

test("旧失败草稿在本机重新校验后恢复，false 正确判分且不会重发已取得的批次", async (t) => {
  const f = setup(t),
    s = f.store;
  const j = s.create(
    f.doc.id,
    "exercise",
    {
      start: 1,
      end: 1,
      count: 3,
      types: ["single", "boolean", "short"],
      extrapolate: false,
    },
    config,
  );
  const items = [
    question,
    {
      ...question,
      type: "boolean",
      prompt: "判断冲量是否等于质量？",
      options: [],
      answer: false,
    },
    {
      ...question,
      type: "short",
      prompt: "解释冲量",
      options: [],
      answer: "动量变化",
    },
  ];
  s.checkpoint(
    j.id,
    { ...j.state, step: "validate", raw: JSON.stringify({ items }) },
    "failed",
    "参考答案无效",
  );
  f.reopen();
  let calls = 0,
    settingsReads = 0;
  const runner = new LearningJobs(
    f.get,
    {
      load: () => {
        settingsReads++;
        throw Error("不应读取模型设置");
      },
    },
    async () => {
      calls++;
      throw Error("不应重新请求模型");
    },
  );
  await runner.run(j.id);
  assert.equal(s.job(j.id).status, "complete", s.job(j.id).error);
  assert.equal(calls, 0);
  assert.equal(settingsReads, 0);
  const q = s
    .items(f.doc.id, "exercise")
    .find((i) => i.payload.type === "boolean");
  assert.equal(q.payload.answer, "false");
  const p = s.startPractice(f.doc.id, [q.id]);
  assert.equal(s.answer(p.id, q.id, "false", true).answers[q.id].correct, true);
  await runner.run(j.id);
  assert.equal(s.items(f.doc.id, "exercise").length, 3);
});

test("任务完成幂等、修订与作答快照、备份及重启继续", async (t) => {
  const f = setup(t),
    s = f.store;
  const job = s.create(
    f.doc.id,
    "exercise",
    {
      start: 1,
      end: 3,
      title: "第一章",
      count: 1,
      types: ["single"],
      extrapolate: false,
    },
    config,
  );
  assert.deepEqual(job.input.missing, [2, 3]);
  s.finish(job.id, [question]);
  let item = s.items(f.doc.id, "exercise")[0];
  const practice = s.startPractice(f.doc.id, [item.id]);
  s.answer(practice.id, item.id, "1", false);
  s.edit(
    item.id,
    item.revision,
    { ...question, prompt: "修订后的题干" },
    false,
  );
  s.finish(job.id, [question]);
  assert.equal(s.items(f.doc.id, "exercise").length, 1);
  assert.equal(s.items(f.doc.id, "exercise")[0].revision, 2);
  assert.equal(s.revisions(item.id).length, 2);
  assert.throws(() => s.edit(item.id, 1, question, false), /更新|版本/);
  f.reopen();
  let p = s.practice(practice.id);
  assert.equal(p.answers[item.id].value, "1");
  assert.equal(p.questions[0].payload.prompt, question.prompt);
  p = s.answer(practice.id, item.id, "1", true);
  assert.equal(p.status, "complete");
  assert.equal(p.answers[item.id].correct, false);
  assert.equal(
    s.retryPractice(p.id).questions[0].payload.prompt,
    question.prompt,
  );
  const backup = path.join(f.root, "copy.studybackup");
  await f.get().exportBackup(backup);
  const restored = await restoreBackup(backup, path.join(f.root, "restored"));
  try {
    const rs = new LearningStore(() => restored);
    assert.equal(rs.practice(p.id).answers[item.id].correct, false);
    assert.equal(rs.revisions(item.id).length, 2);
  } finally {
    restored.close();
  }
  assert.ok(!fs.readFileSync(backup).includes(Buffer.from(config.key)));
});
test("LangGraph 按批检查点继续，非法 JSON 保留草稿，完成重放不重复请求", async (t) => {
  const f = setup(t),
    s = f.store;
  let calls = 0;
  const runner = new LearningJobs(f.get, { load: () => config }, async () => {
    calls++;
    return calls === 1 ? "bad JSON" : JSON.stringify({ items: [summary] });
  });
  const j = s.create(
    f.doc.id,
    "summary",
    { start: 1, end: 3, title: "测试", extrapolate: false },
    config,
  );
  await runner.run(j.id);
  assert.equal(s.job(j.id).status, "failed");
  assert.equal(s.job(j.id).state.raw, "bad JSON");
  await runner.run(j.id);
  assert.equal(s.job(j.id).status, "complete");
  assert.equal(s.items(f.doc.id, "summary").length, 1);
  await runner.run(j.id);
  assert.equal(calls, 2);
  const j2 = s.create(
    f.doc.id,
    "summary",
    { start: 1, end: 1, extrapolate: false },
    config,
  );
  s.checkpoint(
    j2.id,
    { ...j2.state, step: "merge", results: [summary] },
    "running",
  );
  f.reopen();
  assert.equal(s.job(j2.id).status, "paused");
  await runner.run(j2.id);
  assert.equal(s.job(j2.id).status, "complete");
  assert.equal(calls, 2);
});
test("跨批重复只重试当前批，同名不同性质总结可保存", async (t) => {
  const f = setup(t),
    s = f.store;
  let calls = 0;
  const runner = new LearningJobs(f.get, { load: () => config }, async () => {
    calls++;
    return JSON.stringify({
      items: Array.from({ length: 3 }, (_, i) => ({
        ...question,
        prompt: "题目" + (calls === 2 ? i : (calls - 1) * 3 + i),
      })),
    });
  });
  const j = s.create(
    f.doc.id,
    "exercise",
    { start: 1, end: 1, count: 9, types: ["single"], extrapolate: false },
    config,
  );
  await runner.run(j.id);
  assert.equal(calls, 2);
  assert.equal(s.job(j.id).state.batch, 1);
  await runner.run(j.id);
  assert.equal(s.job(j.id).status, "complete");
  assert.equal(calls, 4);
  const j2 = s.create(
    f.doc.id,
    "summary",
    { start: 1, end: 1, extrapolate: false },
    config,
  );
  s.checkpoint(j2.id, {
    ...j2.state,
    step: "merge",
    results: [
      summary,
      { ...summary, kind: "explanation" },
      { ...summary, body: "长".repeat(12000) },
    ],
  });
  await runner.run(j2.id);
  assert.equal(s.job(j2.id).status, "complete");
  assert.equal(s.items(f.doc.id, "summary").length, 3);
});
test("后页所选知识点必须进入出题上下文，暂停时未完成请求可以恢复", async (t) => {
  const f = setup(t),
    s = f.store;
  for (let p = 1; p <= 3; p++)
    f.get().indexPage(f.doc.id, p, [
      {
        text: (p === 3 ? "后页知识点" : "前页") + "字".repeat(5900),
        anchor: {
          kind: "highlight",
          page: p,
          points: [
            [0, 0],
            [1, 1],
          ],
          quote: "原文",
        },
      },
    ]);
  const sj = s.create(
    f.doc.id,
    "summary",
    { start: 3, end: 3, extrapolate: false },
    config,
  );
  s.finish(sj.id, [summary]);
  const concept = s.items(f.doc.id, "summary")[0];
  const ej = s.create(
    f.doc.id,
    "exercise",
    {
      start: 1,
      end: 3,
      count: 1,
      types: ["single"],
      conceptIds: [concept.id],
      extrapolate: false,
    },
    config,
  );
  const { batchContext } = require("../desktop/learning-jobs.cjs");
  const ctx = batchContext(ej);
  assert.equal(ctx.concepts[0].id, concept.id);
  assert.ok(ctx.sources.some((s) => s.anchor.page === 3));
  let entered;
  const ready = new Promise((r) => (entered = r));
  const runner = new LearningJobs(
    f.get,
    { load: () => config },
    async (_c, _m, { signal }) => {
      entered();
      return new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(Error("取消")), {
          once: true,
        }),
      );
    },
  );
  const pending = runner.run(ej.id);
  await ready;
  runner.cancel(ej.id);
  await pending;
  assert.equal(s.job(ej.id).status, "paused");
});
test("成果事务失败可重放；简答需先提交再自评；损坏成绩备份被拒绝", async (t) => {
  const f = setup(t),
    s = f.store;
  const j = s.create(
    f.doc.id,
    "exercise",
    { start: 1, end: 1, count: 1, types: ["short"], extrapolate: false },
    config,
  );
  const short = { ...question, type: "short", options: [], answer: "动量变化" };
  f.get().db.exec(
    "CREATE TRIGGER fail_revision BEFORE INSERT ON learning_revisions BEGIN SELECT RAISE(ABORT,'模拟写入失败'); END",
  );
  assert.throws(() => s.finish(j.id, [short]), /模拟写入失败/);
  assert.equal(s.items(f.doc.id, "exercise").length, 0);
  assert.notEqual(s.job(j.id).status, "complete");
  f.get().db.exec("DROP TRIGGER fail_revision");
  s.finish(j.id, [short]);
  const item = s.items(f.doc.id, "exercise")[0],
    p = s.startPractice(f.doc.id, [item.id]);
  assert.throws(() => s.answer(p.id, item.id, "动量变化", true, true), /提交/);
  assert.equal(s.answer(p.id, item.id, "动量变化", true).status, "active");
  assert.equal(
    s.answer(p.id, item.id, "动量变化", true, true).status,
    "complete",
  );
  assert.equal(
    s.answer(p.id, item.id, "改答案", true, false).answers[item.id].value,
    "动量变化",
  );
  const file = path.join(f.root, "broken.studybackup");
  await f.get().exportBackup(file);
  const db = new DatabaseSync(file);
  db.prepare("UPDATE practice_sessions SET answers=?").run(
    JSON.stringify({
      [item.id]: {
        value: "动量变化",
        submitted: false,
        graded: true,
        correct: true,
      },
    }),
  );
  db.close();
  const candidate = path.join(f.root, "broken-copy");
  await assert.rejects(restoreBackup(file, candidate), /学习进度|引用/);
  assert.equal(fs.existsSync(candidate), false);
});
