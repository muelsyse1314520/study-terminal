const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { Library, restoreBackup } = require("../desktop/library.cjs");
const { LearningJobs } = require("../desktop/learning-jobs.cjs");
const { attachLearning } = require("../desktop/learning-ipc.cjs");
const { Settings } = require("../desktop/provider.cjs");
const item = {
  title: "冲量",
  kind: "fact",
  body: "冲量等于动量变化。",
  conditions: "经典力学",
  confusions: "",
  sources: ["S1"],
};
const q = {
  type: "short",
  prompt: "冲量的含义？",
  options: [],
  answer: "动量变化",
  explanation: "由原文可知",
  kind: "fact",
  sources: ["S1"],
  concepts: [],
};
const options = {
  start: 1,
  end: 1,
  extrapolate: false,
  instructions: "比较力与冲量",
  count: 1,
  types: ["short"],
};
async function until(fn) {
  for (let n = 0; n < 200; n++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail("condition did not become true");
}
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-queue-"));
  let library = new Library(path.join(dir, "library"));
  const handlers = {};
  let config = {
    endpoint: "https://api.deepseek.com/chat/completions",
    model: "deepseek-flash",
    reasoning: "high",
    adapter: "auto",
    key: "NEVER_SAVE",
    credentialId: "credential-one",
  };
  const runner = attachLearning(
    (name, fn) => (handlers[name] = fn),
    () => library,
    { load: () => config },
    () => true,
  );
  t.after(() => {
    runner.cancelAll();
    library.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const doc = library.addDocument({
    name: "test.pdf",
    course: "test",
    source: Buffer.from("pdf"),
    pdf: Buffer.from("pdf"),
    pages: 1,
    converter: "test",
  });
  library.indexPage(doc.id, 1, [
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
  return {
    dir,
    doc,
    runner,
    handlers,
    config,
    get: () => library,
    setConfig(value) {
      config = value;
    },
    reopen() {
      runner.cancelAll();
      library.close();
      library = new Library(path.join(dir, "library"));
    },
  };
}

test("生成中可排队另一类型，使用提交时模型并去重提交", async (t) => {
  const f = setup(t);
  let release,
    calls = 0;
  f.runner.call = async (c, m) => {
    calls++;
    assert.equal(c.model, "deepseek-flash");
    assert.equal(c.reasoning, "high");
    if (calls === 1) await new Promise((r) => (release = r));
    return JSON.stringify({ items: [calls === 1 ? item : q] });
  };
  const a = f.handlers.learningCreate(f.doc.id, "summary", {
    ...options,
    requestId: "queue-request-1",
  });
  await until(() => !!release);
  const b = f.handlers.learningCreate(f.doc.id, "exercise", {
    ...options,
    requestId: "queue-request-2",
  });
  assert.equal(b.status, "queued");
  const dup = f.handlers.learningCreate(f.doc.id, "exercise", {
    ...options,
    requestId: "queue-request-2",
  });
  assert.equal(dup.id, b.id);
  assert.equal(calls, 1);
  f.setConfig({
    ...f.config,
    model: "deepseek-reasoner",
    reasoning: "default",
  });
  release();
  await until(() => f.runner.store.job(b.id).status === "complete");
  assert.equal(f.runner.store.job(a.id).status, "complete");
  assert.equal(calls, 2);
});

test("失败不阻塞队列，取消排队不发送，凭据变更暂停旧任务", async (t) => {
  const f = setup(t);
  let release,
    calls = 0;
  f.runner.call = async () => {
    calls++;
    if (calls === 1) {
      await new Promise((r) => (release = r));
      throw Error("模拟错误");
    }
    return JSON.stringify({ items: [q] });
  };
  const a = f.handlers.learningCreate(f.doc.id, "summary", options);
  await until(() => !!release);
  const cancelled = f.handlers.learningCreate(f.doc.id, "exercise", options);
  f.handlers.learningCancel(cancelled.id);
  const b = f.handlers.learningCreate(f.doc.id, "exercise", options);
  release();
  await until(() => f.runner.store.job(b.id).status === "complete");
  assert.equal(f.runner.store.job(a.id).status, "failed");
  assert.equal(f.runner.store.job(cancelled.id).status, "cancelled");
  assert.equal(calls, 2);
  const old = f.runner.store.create(f.doc.id, "summary", options, f.config);
  f.setConfig({ ...f.config, credentialId: "another-key" });
  f.handlers.learningResume(old.id);
  await until(() => f.runner.store.job(old.id).status === "paused");
  assert.equal(calls, 2);
});

test("依赖总结完成后冻结知识点，重启的队列保留并等待手动恢复", async (t) => {
  const f = setup(t);
  let release,
    calls = 0;
  f.runner.call = async (c, m) => {
    calls++;
    if (calls === 1) await new Promise((r) => (release = r));
    const input = JSON.parse(m.at(-1).content);
    return JSON.stringify({
      items: [calls === 1 ? item : { ...q, concepts: input.requiredConcepts }],
    });
  };
  const a = f.handlers.learningCreate(f.doc.id, "summary", options);
  await until(() => !!release);
  const b = f.handlers.learningCreate(f.doc.id, "exercise", {
    ...options,
    dependencyJob: a.id,
  });
  release();
  await until(() => f.runner.store.job(b.id).status === "complete");
  assert.equal(f.runner.store.job(b.id).input.concepts.length, 1);
  const ready = f.runner.store.create(f.doc.id, "summary", options, f.config);
  f.runner.store.checkpoint(
    ready.id,
    { ...ready.state, queuedAt: 123 },
    "queued",
  );
  f.reopen();
  assert.equal(f.runner.store.job(ready.id).status, "paused");
  assert.equal(f.runner.store.job(ready.id).state.queuedAt, 123);
  const backup = path.join(f.dir, "saved.studybackup");
  await f.get().exportBackup(backup);
  const restored = await restoreBackup(backup, path.join(f.dir, "restored"));
  restored.close();
});

test("设置中的凭据标识跨模型切换不变，换密钥改变", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-credential-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const settings = new Settings(dir, {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s),
    decryptString: (b) => b.toString(),
  });
  settings.save({
    baseURL: "https://api.deepseek.com",
    model: "deepseek-chat",
    key: "test-1",
  });
  const first = settings.load().credentialId;
  assert.ok(first);
  settings.save({
    baseURL: "https://api.deepseek.com",
    model: "deepseek-reasoner",
    key: "",
  });
  assert.equal(settings.load().credentialId, first);
  settings.save({
    baseURL: "https://api.deepseek.com",
    model: "deepseek-reasoner",
    key: "test-2",
  });
  assert.notEqual(settings.load().credentialId, first);
});

test("删除已解析的依赖知识点后练习暂停，不能静默改为纯课件生成", async (t) => {
  const f = setup(t);
  const parent = f.runner.store.create(f.doc.id, "summary", options, f.config);
  f.runner.store.finish(parent.id, [item]);
  const child = f.runner.store.create(
    f.doc.id,
    "exercise",
    { ...options, dependencyJob: parent.id },
    f.config,
  );
  f.runner.store.resolveDependency(child.id);
  f.handlers.learningPause(child.id);
  const source = f.runner.store.items(f.doc.id, "summary")[0];
  require("../desktop/delete-content.cjs").deleteContent(f.get(), "items", [
    source.id,
  ]);
  let calls = 0;
  f.runner.call = async () => {
    calls++;
    return JSON.stringify({ items: [q] });
  };
  f.handlers.learningResume(child.id);
  await until(() => f.runner.store.job(child.id).status === "paused");
  assert.equal(calls, 0);
  assert.match(f.runner.store.job(child.id).error, /删除|依赖/);
});

test("显式使用当前凭据可恢复任务，但不允许跨端点复用密钥", async (t) => {
  const f = setup(t);
  const job = f.runner.store.create(f.doc.id, "summary", options, f.config);
  f.runner.call = async (c) => {
    assert.equal(c.model, f.config.model);
    return JSON.stringify({ items: [item] });
  };
  f.setConfig({
    ...f.config,
    endpoint: "https://other.example/chat/completions",
    credentialId: "new",
  });
  assert.throws(() => f.handlers.learningReauthorize(job.id), /服务|地址/);
  f.setConfig({ ...f.config, credentialId: "new" });
  f.handlers.learningReauthorize(job.id);
  await until(() => f.runner.store.job(job.id).status === "complete");
  assert.equal(f.runner.store.job(job.id).config.credentialId, "new");
});

test("暂停当前任务后独立任务继续，等待失败依赖不阻塞其他任务", async (t) => {
  const f = setup(t);
  let entered = false;
  f.runner.call = async (c, m, o) => {
    if (!entered) {
      entered = true;
      return new Promise((resolve, reject) =>
        o.signal.addEventListener("abort", () => reject(Error("取消")), {
          once: true,
        }),
      );
    }
    return JSON.stringify({ items: [q] });
  };
  const first = f.handlers.learningCreate(f.doc.id, "summary", options);
  await until(() => entered);
  const waiting = f.handlers.learningCreate(f.doc.id, "exercise", {
    ...options,
    dependencyJob: first.id,
  });
  const independent = f.handlers.learningCreate(f.doc.id, "exercise", options);
  f.handlers.learningPause(first.id);
  await until(() => f.runner.store.job(independent.id).status === "complete");
  assert.equal(f.runner.store.job(first.id).status, "paused");
  assert.equal(f.runner.store.job(waiting.id).status, "waiting");
});
