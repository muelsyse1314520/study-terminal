const { openSettings, closeSettings } = require("./ui-settings.cjs");
const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os"),
  http = require("node:http"),
  assert = require("node:assert/strict");
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "study-settings-")),
    profile = path.join(root, "profile");
  const requests = [];
  let failed = false,
    hold = false,
    release,
    app;
  const models = [
    {
      id: "alpha",
      name: "可调推理模型",
      effort: { supported_levels: ["low", "max"] },
      input_modalities: ["text", "image"],
    },
    { id: "beta", name: "普通模型" },
  ];
  const server = http.createServer(async (req, res) => {
    requests.push({
      method: req.method,
      url: req.url,
      auth: req.headers.authorization,
    });
    if (req.method === "GET") {
      if (hold)
        await new Promise((r) => {
          release = r;
        });
      res.writeHead(failed ? 401 : 200, { "Content-Type": "application/json" });
      res.end(failed ? "never-echo-secret" : JSON.stringify({ data: models }));
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.at(-1).body = JSON.parse(Buffer.concat(chunks).toString());
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({ choices: [{ message: { content: "STUDY_OK" } }] }),
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const endpoint = "http://127.0.0.1:" + server.address().port + "/v1";
  async function launch() {
    app = await electron.launch({
      args: [
        ...(process.env.STUDY_TEST_EXE ? [] : ["."]),
        "--user-data-dir=" + profile,
      ],
      executablePath: process.env.STUDY_TEST_EXE || require("electron"),
      timeout: 60000,
    });
    const w = await app.firstWindow();
    await w.getByRole("button", { name: "全部资料", exact: true }).click();
    await w.getByRole("heading", { name: "全部资料" }).waitFor();
    await openSettings(w, "AI 服务");
    return w;
  }
  try {
    let w = await launch();
    await expect(w.getByLabel("模型厂商")).toHaveValue("deepseek");
    await expect(w.getByLabel("接口地址")).toHaveValue(
      "https://api.deepseek.com",
    );
    assert.equal(requests.length, 0);
    await w.getByLabel("模型厂商").selectOption("custom");
    await w.getByLabel("接口地址").fill(endpoint);
    await w.getByLabel("API Key", { exact: true }).fill("test-secret");
    await w.getByRole("heading", { name: "AI 模型设置" }).click();
    await expect(w.getByLabel("模型", { exact: true })).toHaveValue("alpha");
    assert.equal(requests[0].url, "/v1/models");
    assert.equal(requests[0].auth, "Bearer test-secret");
    await expect(w.getByLabel("推理等级").locator("option")).toHaveCount(3);
    await w.getByLabel("模型", { exact: true }).selectOption("beta");
    await expect(w.getByLabel("推理等级")).toBeDisabled();
    await w.getByLabel("模型", { exact: true }).selectOption("alpha");
    await w.getByLabel("推理等级").selectOption("max");
    await w.getByRole("button", { name: "保存模型设置" }).click();
    await expect(w.locator(".model-result")).toContainText("配置已保存");
    await expect(w.getByLabel("API Key", { exact: true })).toHaveValue("");
    await w.getByRole("button", { name: /测试文字/ }).click();
    await expect(w.locator(".model-result")).toContainText("测试通过");
    assert.equal(requests.at(-1).body.model, "alpha");
    assert.equal(requests.at(-1).body.reasoning_effort, "max");
    assert.equal(requests.at(-1).body.thinking, undefined);
    await fs.mkdir("test-results", { recursive: true });
    await w.screenshot({ path: "test-results/v0.2.1-model-settings.png" });
    await app.close();
    app = null;
    models[0].effort.supported_levels.push("ultra");
    w = await launch();
    await expect(w.getByLabel("模型", { exact: true })).toHaveValue("alpha");
    await expect(w.getByLabel("推理等级")).toHaveValue("max");
    assert.equal(requests.at(-1).auth, "Bearer test-secret");
    await expect(w.getByLabel("推理等级").locator("option")).toHaveCount(4);
    await w.getByRole("button", { name: /测试文字/ }).click();
    await expect(w.locator(".model-result")).toContainText("测试通过");
    await expect(w.getByLabel("推理等级").locator("option")).toHaveCount(4);
    hold = true;
    release = undefined;
    await w.getByRole("button", { name: "刷新模型列表" }).click();
    await expect.poll(() => !!release).toBe(true);
    await w.getByLabel("模型", { exact: true }).selectOption("beta");
    release();
    hold = false;
    await expect(w.locator(".model-settings")).toContainText(
      "已保留当前模型选择",
    );
    // Allow the completed IPC response to settle before checking that it did not reset the choice.
    await w.waitForTimeout(150);
    await expect(w.getByLabel("模型", { exact: true })).toHaveValue("beta");
    await w.getByLabel("模型", { exact: true }).selectOption("alpha");
    failed = true;
    await w.getByRole("button", { name: "刷新模型列表" }).click();
    await expect(w.locator(".model-settings")).toContainText("认证失败");
    await expect(w.locator(".model-settings")).not.toContainText(
      "never-echo-secret",
    );
    await expect(w.getByLabel("模型", { exact: true })).toHaveValue("alpha");
    failed = false;
    hold = true;
    release = undefined;
    await w.getByRole("button", { name: "刷新模型列表" }).click();
    await expect.poll(() => !!release).toBe(true);
    await w.getByLabel("模型厂商").selectOption("openai");
    await expect(w.getByLabel("接口地址")).toHaveValue(
      "https://api.openai.com/v1",
    );
    await expect(w.getByLabel("API Key", { exact: true })).toHaveValue("");
    release();
    hold = false;
    await expect(w.getByLabel("模型", { exact: true })).toHaveValue("");
    await expect(w.getByLabel("推理等级")).toBeDisabled();
    // Switch to a different custom endpoint: the previously stored key must not travel with it.
    await w.getByLabel("模型厂商").selectOption("custom");
    await w.getByLabel("接口地址").fill(endpoint + "/other");
    await w.getByRole("button", { name: "刷新模型列表" }).click();
    await expect(w.getByLabel("模型", { exact: true })).toHaveValue("alpha");
    assert.equal(requests.at(-1).auth, undefined);
    assert.equal(requests.at(-1).url, "/v1/other/models");
    await w.getByRole("button", { name: "手动填写模型" }).click();
    await w.getByLabel("模型名称").fill("private-model");
    await w.getByRole("heading", { name: "AI 模型设置" }).click();
    await expect(w.getByLabel("推理等级")).toBeDisabled();
    await w.getByRole("button", { name: "保存模型设置" }).click();
    await expect(w.locator(".model-result")).toContainText("配置已保存");
    const config = await w.evaluate(() => window.study.modelGet());
    assert.equal(config.model, "private-model");
    assert.equal(config.hasKey, false);
    assert.equal(config.reasoning, "default");
    console.log(
      "PASS: auto model discovery, metadata efforts, model switching, saved key reuse, actual reasoning parameters, restart, error recovery, stale response isolation, cross-provider key isolation, manual model fallback",
    );
  } finally {
    release?.();
    if (app) await app.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await fs.rm(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 300,
    });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
