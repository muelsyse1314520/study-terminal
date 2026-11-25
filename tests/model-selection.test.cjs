const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Settings, completion } = require("../desktop/provider.cjs");
const secure = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from("cipher:" + s),
  decryptString: (b) => b.toString().slice(7),
};
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "study-models-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return new Settings(dir, secure);
}
test("读取选定端点的模型和推理能力，复用密钥只限原端点", async (t) => {
  const s = setup(t);
  s.save({
    baseURL: "https://api.deepseek.com",
    model: "deepseek-flash",
    key: "private-key",
  });
  const calls = [];
  const fetcher = async (url, opts) => {
    calls.push({ url, ...opts });
    return Response.json({
      data: [
        {
          id: "deepseek-flash",
          name: "DeepSeek Flash",
          effort: { supported_levels: ["low", "high", "max"] },
          input_modalities: ["text", "image"],
        },
        { id: "deepseek-flash" },
        { id: 45 },
      ],
    });
  };
  const found = await s.discover(
    { baseURL: "https://api.deepseek.com", key: "" },
    { fetcher },
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.deepseek.com/models");
  assert.equal(calls[0].headers.Authorization, "Bearer private-key");
  assert.equal(calls[0].redirect, "error");
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].levels, ["default", "none", "low", "high", "max"]);
  assert.ok(!JSON.stringify(found).includes("private-key"));
  await s.discover(
    { baseURL: "https://other.test/v1/chat/completions", key: "" },
    { fetcher },
  );
  assert.equal(calls[1].url, "https://other.test/v1/models");
  assert.equal(calls[1].headers.Authorization, undefined);
});
test("推理选择保存并使能力测试失效，旧设置仍可读取", async (t) => {
  const s = setup(t);
  s.save({
    baseURL: "https://api.deepseek.com",
    model: "deepseek-flash",
    key: "key",
  });
  assert.equal(s.public().reasoning, "default");
  s.capability("text", "passed", s.load().revision);
  s.save({
    baseURL: "https://api.deepseek.com",
    model: "deepseek-flash",
    key: "",
    reasoning: "max",
  });
  assert.equal(s.public().reasoning, "max");
  assert.equal(s.load().key, "key");
  assert.deepEqual(s.public().capabilities, {});
  assert.throws(
    () =>
      s.save({
        baseURL: "https://api.deepseek.com",
        model: "deepseek-flash",
        reasoning: "medium",
      }),
    /推理/,
  );
  const raw = s.raw();
  delete raw.reasoning;
  delete raw.modelInfo;
  s.write(raw);
  assert.equal(s.public().reasoning, "default");
  assert.equal(s.load().key, "key");
});
test("DeepSeek、OpenAI 与默认强度发送正确参数，不支持的模型不会携带推理参数", async () => {
  async function body(endpoint, model, reasoning) {
    let result;
    await completion({ endpoint, model, reasoning }, [], {}, async (_u, o) => {
      result = JSON.parse(o.body);
      return Response.json({ choices: [{ message: { content: "ok" } }] });
    });
    return result;
  }
  const deep = await body(
    "https://api.deepseek.com/chat/completions",
    "deepseek-flash",
    "max",
  );
  assert.equal(deep.reasoning_effort, "max");
  assert.deepEqual(deep.thinking, { type: "enabled" });
  const off = await body(
    "https://api.deepseek.com/chat/completions",
    "deepseek-flash",
    "none",
  );
  assert.deepEqual(off.thinking, { type: "disabled" });
  assert.equal(off.reasoning_effort, undefined);
  const open = await body(
    "https://api.openai.com/v1/chat/completions",
    "gpt-6.2-astra",
    "high",
  );
  assert.equal(open.reasoning_effort, "high");
  assert.equal(open.thinking, undefined);
  const plain = await body(
    "https://x.test/v1/chat/completions",
    "ordinary",
    "default",
  );
  assert.equal(plain.reasoning_effort, undefined);
  await assert.rejects(
    body("https://api.openai.com/v1/chat/completions", "gpt-4o", "high"),
    /推理/,
  );
  await assert.rejects(
    body("https://api.openai.com/v1/chat/completions", "gpt-6.2-astra", "none"),
    /推理/,
  );
});
test("模型列表错误不泄漏密钥，超时后仍可手动填写模型", async (t) => {
  const s = setup(t);
  let count = 0;
  await assert.rejects(
    s.discover(
      { baseURL: "https://x.test/v1", key: "secret" },
      {
        fetcher: async () => {
          count++;
          return new Response("secret", { status: 401 });
        },
      },
    ),
    (e) => /认证/.test(e.message) && !e.message.includes("secret"),
  );
  assert.equal(count, 1);
  await assert.rejects(
    s.discover(
      { baseURL: "https://x.test/v1" },
      {
        timeout: 10,
        fetcher: async (_u, { signal }) =>
          new Promise((_, reject) =>
            signal.addEventListener("abort", () => reject(Error("aborted"))),
          ),
      },
    ),
    /超时/,
  );
  s.save({ baseURL: "https://x.test/v1", model: "manual", key: "secret" });
  assert.equal(s.public().model, "manual");
});
test("旧地址规范化保持凭据，旧密钥损坏时可保存新密钥", (t) => {
  const s = setup(t);
  s.save({
    baseURL: "https://api.deepseek.com",
    model: "deepseek-flash",
    key: "old",
  });
  const stored = s.raw();
  stored.endpoint = "https://api.deepseek.com//chat/completions";
  s.write(stored);
  assert.equal(s.load().endpoint, "https://api.deepseek.com/chat/completions");
  s.secure = {
    ...secure,
    decryptString: () => {
      throw Error("invalid DPAPI blob");
    },
  };
  assert.doesNotThrow(() =>
    s.save({
      baseURL: "https://api.deepseek.com",
      model: "deepseek-flash",
      key: "replacement",
    }),
  );
  s.secure = secure;
  assert.equal(s.load().key, "replacement");
});
test("后发的模型查询结果优先，旧响应不覆盖可保存的推理能力", async (t) => {
  const s = setup(t),
    draft = { baseURL: "https://x.test/v1", key: "secret", model: "model" };
  let release;
  const older = s.discover(draft, {
    fetcher: async () => {
      await new Promise((r) => (release = r));
      return Response.json({
        data: [{ id: "model", effort: { supported_levels: ["low"] } }],
      });
    },
  });
  await s.discover(draft, {
    fetcher: async () =>
      Response.json({
        data: [{ id: "model", effort: { supported_levels: ["max"] } }],
      }),
  });
  release();
  await older;
  assert.deepEqual(s.describe(draft).levels, ["default", "max"]);
  assert.doesNotThrow(() => s.save({ ...draft, reasoning: "max" }));
});
