const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Settings, completion } = require("../desktop/provider.cjs");
const { Library, restoreBackup } = require("../desktop/library.cjs");
const { StudyAI } = require("../desktop/study-ai.cjs");
test("模型设置隔离密钥，切换端点清空凭据，失败响应不泄漏密钥", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-ai-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const secure = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from("cipher:" + s),
    decryptString: (b) => b.toString().slice(7),
  };
  const settings = new Settings(dir, secure);
  settings.save({
    baseURL: "https://example.test/v1/",
    model: "demo",
    key: "private-demo",
  });
  assert.equal(settings.public().hasKey, true);
  assert.equal(settings.public().key, undefined);
  assert.equal(
    settings.load().endpoint,
    "https://example.test/v1/chat/completions",
  );
  settings.save({ baseURL: "https://other.test/v1", model: "demo", key: "" });
  assert.equal(settings.public().hasKey, false);
  const bad = async () => new Response("private-demo", { status: 401 });
  await assert.rejects(
    completion(
      {
        endpoint: "https://example.test/v1/chat/completions",
        model: "m",
        key: "private-demo",
      },
      [],
      {},
      bad,
    ),
    (e) => e.message.includes("认证") && !e.message.includes("private-demo"),
  );
  const ok = async (_, opts) => {
    const body = JSON.parse(opts.body);
    assert.equal(body.stream, false);
    return Response.json({ choices: [{ message: { content: "回答" } }] });
  };
  assert.equal(
    await completion(
      { endpoint: "https://x.test/v1", model: "m", key: "" },
      [{ role: "user", content: "问题" }],
      {},
      ok,
    ),
    "回答",
  );
});
test("预览与请求一致，引用受限，重试幂等，问答转笔记与备份恢复", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-chat-"));
  const lib = new Library(path.join(dir, "library"));
  t.after(() => {
    lib.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const doc = lib.addDocument({
    name: "lesson.pdf",
    course: "physics",
    source: Buffer.from("a"),
    pdf: Buffer.from("a"),
    pages: 2,
    converter: "PDF",
  });
  const anchor = {
    kind: "highlight",
    page: 1,
    points: [
      [0, 0],
      [50, 40],
    ],
    quote: "斜率代表加速度",
  };
  lib.indexPage(doc.id, 1, [{ text: anchor.quote, anchor }]);
  lib.indexPage(doc.id, 2, [
    {
      text: "速度曲线斜率为负时加速度为负",
      anchor: { ...anchor, page: 2, quote: "速度曲线斜率为负时加速度为负" },
    },
  ]);
  const config = {
    endpoint: "https://example.test/v1/chat/completions",
    model: "demo",
    key: "",
    revision: "r1",
    capabilities: {},
  };
  let calls = 0,
    received;
  const ai = new StudyAI(
    () => lib,
    { load: () => config },
    async (c, m) => {
      calls++;
      received = m;
      return "课件依据 [S1]。补充解释 [S99]";
    },
  );
  const thread = lib.createThread(doc.id, anchor, "");
  const preview = ai.prepare(thread.id, "斜率是什么意思？", "document");
  const turn = await ai.send(preview.id);
  assert.deepEqual(received, preview.messages);
  assert.equal(turn.status, "complete");
  assert.equal(turn.citations.length, 1);
  assert.equal(turn.invalidCitations, true);
  assert.equal((await ai.send(preview.id)).id, turn.id);
  assert.equal(calls, 1);
  const note = lib.noteFromTurn(turn.id);
  assert.equal(lib.noteFromTurn(turn.id).id, note.id);
  const backup = path.join(dir, "saved.studybackup");
  await lib.exportBackup(backup);
  const restored = await restoreBackup(backup, path.join(dir, "restored"));
  try {
    assert.equal(restored.turns(thread.id).length, 1);
    assert.equal(restored.notes(doc.id).length, 1);
  } finally {
    restored.close();
  }
  const outdated = ai.prepare(thread.id, "继续", "selection");
  config.revision = "r2";
  await assert.rejects(ai.send(outdated.id), /配置已更新/);
  await assert.rejects(ai.send("invalid"), /请求已过期/);
});
test("追问中的历史引用不会绑定到本轮同名来源，支持单字和中文长问句检索", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-cite-")),
    lib = new Library(dir);
  t.after(() => {
    lib.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const doc = lib.addDocument({
    name: "lesson.pdf",
    course: "",
    source: Buffer.from("a"),
    pdf: Buffer.from("a"),
    pages: 8,
    converter: "PDF",
  });
  const anchor = {
    kind: "highlight",
    page: 1,
    points: [
      [0, 0],
      [20, 20],
    ],
    quote: "选区",
  };
  const old = { ...anchor, page: 8, quote: "熵与能量守恒" };
  lib.indexPage(doc.id, 8, [{ text: old.quote, anchor: old }]);
  assert.ok(
    lib.context(doc.id, 1, "熵", "document").some((s) => s.anchor.page === 8),
  );
  assert.ok(
    lib
      .context(doc.id, 1, "请解释能量守恒是什么意思", "document")
      .some((s) => s.anchor.page === 8),
  );
  const thread = lib.createThread(doc.id, anchor, "");
  const ai = new StudyAI(
    () => lib,
    { load: () => ({ revision: "r", capabilities: {} }) },
    async (_c, m) => (m.length === 2 ? "旧依据 [S2]" : m[2].content),
  );
  const first = ai.prepare(thread.id, "熵", "document");
  await ai.send(first.id);
  lib.context = () => [
    { text: "新来源", anchor: { ...anchor, page: 2, quote: "新来源" } },
  ];
  const second = ai.prepare(thread.id, "继续解释上一条", "document");
  const result = await ai.send(second.id);
  assert.equal(result.citations[0].anchor.page, 8);
  assert.equal(result.invalidCitations, false);
  assert.notEqual(
    result.citations[0].id,
    second.sources.find((s) => s.anchor.page === 2).id,
  );
});
test("超时、离线和取消时给出可恢复的错误", async () => {
  const config = {
    endpoint: "http://127.0.0.1/v1/chat/completions",
    model: "demo",
  };
  const hung = async (_url, { signal }) =>
    new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(Error("aborted")), {
        once: true,
      });
    });
  await assert.rejects(completion(config, [], { timeout: 10 }, hung), /超时/);
  await assert.rejects(
    completion(config, [], {}, async () => {
      throw new TypeError("network");
    }),
    /连接失败/,
  );
  const controller = new AbortController();
  const request = completion(config, [], { signal: controller.signal }, hung);
  controller.abort();
  await assert.rejects(request, /已取消/);
});
