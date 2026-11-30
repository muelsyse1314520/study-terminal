const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { Library, restoreBackup } = require("../desktop/library.cjs");
const { LearningJobs } = require("../desktop/learning-jobs.cjs");
const { validateResults } = require("../desktop/learning-validation.cjs");
const config = {
  endpoint: "https://api.deepseek.com/chat/completions",
  model: "deepseek-flash",
  reasoning: "high",
  adapter: "auto",
  key: "DO_NOT_STORE",
};
const item = {
  title: "冲量",
  kind: "fact",
  body: "冲量等于动量变化。",
  conditions: "经典力学",
  confusions: "区分力与冲量",
  sources: ["S1"],
};
const options = {
  start: 1,
  end: 1,
  extrapolate: true,
  search: true,
  searchMode: "optional",
  instructions: "比较冲量与力，保留公式。",
};
function fixture(t, call) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-generation-"));
  let lib = new Library(path.join(dir, "library"));
  t.after(() => {
    lib.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const doc = lib.addDocument({
    name: "test.pdf",
    course: "test",
    source: Buffer.from("pdf"),
    pdf: Buffer.from("pdf"),
    pages: 1,
    converter: "test",
  });
  lib.indexPage(doc.id, 1, [
    {
      text: item.body,
      anchor: {
        page: 1,
        kind: "highlight",
        quote: item.body,
        points: [
          [0, 0],
          [20, 20],
        ],
      },
    },
  ]);
  const runner = new LearningJobs(() => lib, { load: () => config }, call, {
    retryDelay: 0,
  });
  return {
    dir,
    doc,
    runner,
    get: () => lib,
    reopen() {
      lib.close();
      lib = new Library(path.join(dir, "library"));
    },
  };
}
const noSources = () => ({
  answer: "解释",
  run: { search: { requested: true, status: "not_reported" }, webSources: [] },
});
const evidence = () => ({
  answer: "教学资料",
  run: {
    search: { requested: true, status: "used" },
    webSources: [
      {
        url: "https://example.com/physics",
        title: "冲量",
        snippet: item.body,
        cited: true,
      },
    ],
  },
});

test("用户要求保存并进入检索与生成，缺少来源补试一次后完成课件结果", async (t) => {
  let searches = 0,
    generations = 0;
  const f = fixture(t, async (c, messages, o) => {
    assert.equal(
      JSON.parse(messages.at(-1).content).instructions,
      options.instructions,
    );
    if (o.search) {
      searches++;
      return noSources();
    }
    generations++;
    return JSON.stringify({ items: [item] });
  });
  const j = f.runner.store.create(f.doc.id, "summary", options, config);
  await f.runner.run(j.id);
  const done = f.runner.store.job(j.id);
  assert.equal(done.status, "complete", done.error);
  assert.equal(done.input.options.instructions, options.instructions);
  assert.equal(done.input.options.searchMode, "optional");
  assert.equal(searches, 2);
  assert.equal(generations, 1);
  assert.equal(done.state.searchReports[0].status, "unavailable");
  assert.match(done.state.searchReports[0].message, /来源|搜索/);
  const backup = path.join(f.dir, "saved.studybackup");
  await f.get().exportBackup(backup);
  const restored = await restoreBackup(backup, path.join(f.dir, "restored"));
  assert.equal(
    restored.db.prepare("SELECT status FROM learning_jobs WHERE id=?").get(j.id)
      .status,
    "complete",
  );
  restored.close();
  assert.ok(!JSON.stringify(done).includes(config.key));
});

test("首轮无来源后补试成功，课件结论与有来源的网络延伸可同批保存", async (t) => {
  let searches = 0;
  const f = fixture(t, async (c, m, o) =>
    o.search
      ? ++searches === 1
        ? noSources()
        : evidence()
      : JSON.stringify({
          items: [
            item,
            {
              ...item,
              title: "网络应用",
              kind: "extension",
              webSources: ["W1"],
            },
          ],
        }),
  );
  const j = f.runner.store.create(f.doc.id, "summary", options, config);
  await f.runner.run(j.id);
  assert.equal(
    f.runner.store.job(j.id).status,
    "complete",
    f.runner.store.job(j.id).error,
  );
  assert.equal(searches, 2);
  assert.equal(f.runner.store.items(f.doc.id, "summary").length, 2);
});

test("必须联网缺少来源时暂停，不能伪装联网成功或无限重试", async (t) => {
  let calls = 0;
  const f = fixture(t, async (c, m, o) => {
    assert.equal(o.search, true);
    calls++;
    return noSources();
  });
  const j = f.runner.store.create(
    f.doc.id,
    "summary",
    { ...options, searchMode: "required" },
    config,
  );
  await f.runner.run(j.id);
  const stopped = f.runner.store.job(j.id);
  assert.equal(stopped.status, "paused");
  assert.equal(calls, 2);
  assert.equal(f.runner.store.items(f.doc.id, "summary").length, 0);
});

test("来源与要求校验保持严格，旧联网任务保持必须联网语义", (t) => {
  const f = fixture(t, async () => "");
  const old = f.runner.store.create(
    f.doc.id,
    "summary",
    { start: 1, end: 1, extrapolate: true, search: true },
    config,
  );
  assert.equal(old.input.options.searchMode, "required");
  for (const change of [
    { instructions: 3 },
    { instructions: "x".repeat(4001) },
    { searchMode: "unknown" },
  ])
    assert.throws(() =>
      f.runner.store.create(
        f.doc.id,
        "summary",
        { ...options, ...change },
        config,
      ),
    );
  const ctx = {
    options,
    sources: [{ id: "S1" }],
    concepts: [],
    webSources: [],
  };
  assert.throws(
    () =>
      validateResults(
        "summary",
        { items: [{ ...item, kind: "extension", webSources: ["W999"] }] },
        ctx,
      ),
    /来源|引用/,
  );
});

test("暂停检索不会补试或误判为可离线继续", async (t) => {
  let entered;
  const started = new Promise((r) => (entered = r));
  let calls = 0;
  const f = fixture(t, async (c, m, o) => {
    calls++;
    entered();
    return new Promise((resolve, reject) =>
      o.signal.addEventListener("abort", () => reject(Error("已取消请求")), {
        once: true,
      }),
    );
  });
  const j = f.runner.store.create(f.doc.id, "summary", options, config);
  const run = f.runner.run(j.id);
  await started;
  f.runner.cancel(j.id);
  await run;
  assert.equal(f.runner.store.job(j.id).status, "paused");
  assert.equal(calls, 1);
});

module.exports = { fixture, config, item, options };

test("按主题生成可跳过无关批次，不强迫编造知识点", async (t) => {
  const f = fixture(t, async () => JSON.stringify({ items: [] }));
  const j = f.runner.store.create(
    f.doc.id,
    "summary",
    {
      ...options,
      search: false,
      searchMode: "off",
      instructions: "只整理材料中出现的量子力学",
    },
    config,
  );
  await f.runner.run(j.id);
  const stopped = f.runner.store.job(j.id);
  assert.equal(stopped.status, "paused");
  assert.match(stopped.error, /覆盖|相关/);
  assert.deepEqual(stopped.state.skippedBatches, [0]);
  assert.equal(f.runner.store.items(f.doc.id, "summary").length, 0);
});

test("搜索未报告与已执行但无来源保留不同诊断", async (t) => {
  const f = fixture(t, async (c, m, o) =>
    o.search
      ? { ...noSources(), run: { search: { status: "used" }, webSources: [] } }
      : JSON.stringify({ items: [item] }),
  );
  const j = f.runner.store.create(f.doc.id, "summary", options, config);
  await f.runner.run(j.id);
  assert.equal(
    f.runner.store.job(j.id).state.searchReports[0].code,
    "no_sources",
  );
});

test("多批任务只保留相关批次，严格模式已保存的搜索不会在恢复时重复调用", async (t) => {
  let mode = "strict",
    searches = 0,
    failed = false;
  const f = fixture(t, async (c, m, o) => {
    const input = JSON.parse(m.at(-1).content);
    if (o.search) {
      searches++;
      return evidence();
    }
    if (mode === "strict" && input.sources[0].id === "S3" && !failed) {
      failed = true;
      throw Error("模拟生成中断");
    }
    return JSON.stringify({
      items:
        mode === "topic" && input.sources[0].id === "S1"
          ? []
          : [
              {
                ...item,
                title: input.sources[0].id,
                sources: [input.sources[0].id],
                ...(mode === "strict"
                  ? { kind: "extension", webSources: ["W1"] }
                  : {}),
              },
            ],
    });
  });
  f.get().indexPage(
    f.doc.id,
    1,
    ["甲".repeat(5000), "乙".repeat(5000), "丙".repeat(5000)].map((text) => ({
      text,
      anchor: {
        page: 1,
        kind: "highlight",
        quote: text.slice(0, 20),
        points: [
          [0, 0],
          [20, 20],
        ],
      },
    })),
  );
  const j = f.runner.store.create(
    f.doc.id,
    "summary",
    { ...options, searchMode: "required" },
    config,
  );
  await f.runner.run(j.id);
  assert.equal(f.runner.store.job(j.id).status, "failed");
  assert.equal(f.runner.store.job(j.id).state.batch, 1);
  await f.runner.run(j.id);
  assert.equal(f.runner.store.job(j.id).status, "complete");
  assert.equal(searches, 2);
  assert.equal(f.runner.store.items(f.doc.id, "summary").length, 2);
  mode = "topic";
  const topic = f.runner.store.create(
    f.doc.id,
    "summary",
    { ...options, search: false, searchMode: "off" },
    config,
  );
  await f.runner.run(topic.id);
  assert.equal(f.runner.store.job(topic.id).status, "complete");
  assert.deepEqual(f.runner.store.job(topic.id).state.skippedBatches, [0]);
  assert.equal(
    f.runner.store.items(f.doc.id, "summary").filter((i) => i.job === topic.id)
      .length,
    1,
  );
});

test("损坏的新任务状态不能进入恢复后的任务界面", async (t) => {
  const f = fixture(t, async () => "");
  const j = f.runner.store.create(f.doc.id, "summary", options, config);
  let index = 0;
  for (const change of [
    { searchReports: { 0: null } },
    { searchReports: { 0: { status: "unknown", message: "", attempts: 1 } } },
    { searchReports: { 99: { status: "complete", message: "", attempts: 1 } } },
    { searchReports: { 0: { status: "complete", message: "", attempts: 9 } } },
    { dependencyResolved: "yes" }, { dependencyConcepts: [3] }, { skippedBatches: [99] },
  ]) {
    f.get().db.prepare("UPDATE learning_jobs SET state=? WHERE id=?").run(JSON.stringify({ ...j.state, ...change }), j.id);
    const backup = path.join(f.dir, "bad-" + index + ".studybackup"), dest = path.join(f.dir, "candidate-" + index++);
    await f.get().exportBackup(backup);
    await assert.rejects(() => restoreBackup(backup, dest), /学习进度|引用/);
    assert.equal(fs.existsSync(dest), false);
  }
});
