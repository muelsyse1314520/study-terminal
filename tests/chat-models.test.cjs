const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Settings } = require("../desktop/provider.cjs");
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-chat-models-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return new Settings(dir, {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s),
    decryptString: (b) => b.toString(),
  });
}
test("问答区只切换已配置服务的模型，保留密钥并校验配置版本", async (t) => {
  const s = setup(t);
  s.save({ baseURL: "https://local.test/v1", model: "alpha", key: "private" });
  const fetcher = async () =>
    Response.json({
      data: [
        { id: "alpha", effort: { supported_levels: ["low", "high"] } },
        { id: "beta", effort: { supported_levels: ["low"] } },
      ],
    });
  const catalog = await s.choices({ fetcher });
  assert.equal(catalog.models.length, 2);
  assert.ok(!JSON.stringify(catalog).includes("private"));
  const changed = s.select({
    model: "beta",
    reasoning: "low",
    revision: catalog.revision,
  });
  assert.equal(changed.settings.model, "beta");
  assert.equal(s.load().key, "private");
  assert.equal(s.load().endpoint, "https://local.test/v1/chat/completions");
  assert.throws(
    () =>
      s.select({
        model: "alpha",
        reasoning: "high",
        revision: catalog.revision,
      }),
    /配置已更新/,
  );
  assert.throws(
    () =>
      s.select({
        model: "unknown",
        reasoning: "default",
        revision: changed.revision,
      }),
    /模型/,
  );
  assert.throws(
    () =>
      s.select({
        model: "beta",
        reasoning: "high",
        revision: changed.revision,
      }),
    /推理/,
  );
});
test("未配置时不发送请求；离线保留当前模型；过期查询不能冒充当前配置", async (t) => {
  const s = setup(t);
  let calls = 0;
  const blank = await s.choices({
    fetcher: async () => {
      calls++;
      throw Error("should not call");
    },
  });
  assert.equal(blank.models.length, 0);
  assert.equal(calls, 0);
  s.save({ baseURL: "https://local.test/v1", model: "manual", key: "secret" });
  const offline = await s.choices({
    fetcher: async () => {
      throw new TypeError("offline");
    },
  });
  assert.equal(offline.models[0].id, "manual");
  assert.match(offline.warning, /连接/);
  let release;
  const pending = s.choices({
    fetcher: async () => {
      await new Promise((r) => (release = r));
      return Response.json({ data: [{ id: "stale" }] });
    },
  });
  s.save({ baseURL: "https://other.test/v1", model: "new", key: "other" });
  release();
  await assert.rejects(pending, /配置已更新/);
});
