const { openSettings, closeSettings } = require("./ui-settings.cjs");
const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  http = require("node:http"),
  assert = require("node:assert/strict");
const { PDFDocument } = require("pdf-lib");
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "study-ai-ui-"));
  const profile = path.join(root, "profile"),
    file = path.join(root, "context.pdf"),
    backup = path.join(root, "chat.studybackup");
  const requests = [];
  let failure = false,
    delay = false,
    app;
  const server = http.createServer(async (req, res) => {
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          data: [
            {
              id: "test-model",
              name: "Test reasoning model",
              effort: { supported_levels: ["low", "high"] },
            },
          ],
        }),
      );
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    requests.push(body);
    const last = body.messages.at(-1).content;
    let content;
    if (body.response_format) content = '{"study":"ok"}';
    else if (last === "只回答 STUDY_OK") content = "STUDY_OK";
    else if (Array.isArray(last) && last[0].text.startsWith("What color"))
      content = "red";
    else {
      if (failure) {
        res.writeHead(429);
        res.end("quota");
        return;
      }
      if (delay) {
        req.once("close", () => {});
        return;
      }
      content =
        "课件依据\n图中速度的斜率代表加速度 [S1]，可以结合本页解释 [S2]。\n补充解释\n斜率变大时速度变化更快。";
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const endpoint = "http://127.0.0.1:" + server.address().port + "/v1";
  const pdf = await PDFDocument.create();
  pdf.addPage([600, 400]).drawText("Acceleration is the slope of velocity.", {
    x: 30,
    y: 320,
    size: 18,
  });
  pdf
    .addPage([600, 400])
    .drawText("Negative acceleration means velocity decreases.", {
      x: 30,
      y: 320,
      size: 16,
    });
  pdf.getPage(0).drawText("Compare positive and negative slopes.", {
    x: 30,
    y: 270,
    size: 18,
  });
  await fs.writeFile(file, await pdf.save());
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
    w.on("pageerror", (e) => console.error(e.message));
    await w.getByRole("button", { name: "全部资料", exact: true }).click();
    await w.getByRole("heading", { name: "全部资料" }).waitFor();
    return w;
  }
  async function select(w) {
    await w.getByRole("button", { name: "选字提问", exact: true }).click();
    await w.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        ),
    );
    await expect(w.locator(".paper")).toHaveAttribute("data-ready", "true");
    await w.locator(".textLayer").evaluate((layer) => {
      const range = document.createRange();
      range.selectNodeContents(layer.querySelector("span"));
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      layer.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
    await expect(w.locator(".source-card")).toContainText("Acceleration");
  }
  async function ask(w, text) {
    await w.getByLabel("你的问题").fill(text);
    const count = requests.length;
    await w.getByRole("button", { name: "发送 ↑", exact: true }).click();
    await expect.poll(() => requests.length).toBe(count + 1);
    assert.ok(JSON.stringify(requests.at(-1).messages).includes(text));
  }
  try {
    let w = await launch();
    await openSettings(w, "AI 服务");
    await w.getByLabel("模型厂商").selectOption("custom");
    await w.getByLabel("接口地址", { exact: true }).fill(endpoint);
    await w.getByLabel("API Key", { exact: true }).fill("test-secret-only");
    await w.getByRole("heading", { name: "AI 模型设置" }).click();
    await expect(w.getByLabel("模型", { exact: true })).toHaveValue(
      "test-model",
    );
    await w.getByLabel("推理等级").selectOption("high");
    await w.getByRole("button", { name: "保存模型设置" }).click();
    await expect(w.getByLabel("API Key", { exact: true })).toHaveValue("");
    const settingsFile = await fs.readFile(
      path.join(profile, "model-settings.json"),
      "utf8",
    );
    assert.ok(!settingsFile.includes("test-secret-only"));
    const publicSettings = await w.evaluate(() => window.study.modelGet());
    assert.equal(publicSettings.hasKey, true);
    assert.equal(publicSettings.secret, undefined);
    for (const kind of ["文字", "读图", "JSON"]) {
      await w.getByRole("button", { name: new RegExp("测试" + kind) }).click();
      await expect(w.locator(".model-result")).toContainText("测试通过");
    }
    await w
      .locator(".model-settings")
      .getByRole("button", { name: "关闭", exact: true })
      .click();
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, file);
    await w.getByRole("button", { name: "＋ 导入课件" }).click();
    await w.getByRole("button", { name: "选择文件…" }).click();
    await expect(w.locator(".textLayer")).toContainText("Acceleration");
    await select(w);
    await expect(w.locator(".ai-panel")).toContainText("课件文字已就绪");
    await ask(w, "Explain acceleration");
    assert.equal(requests.at(-1).reasoning_effort, "high");
    await expect(w.locator(".answer")).toContainText("加速度");
    await w.getByRole("button", { name: "[S1] 第 1 页", exact: true }).click();
    await w.getByRole("button", { name: "[S2] 第 1 页", exact: true }).click();
    await expect(w.locator(".paper-scroll")).not.toContainText(
      "文字位置需复核",
    );
    await expect(w.locator(".overlay rect").first()).toBeVisible();
    await w.getByRole("button", { name: "存入笔记" }).click();
    await expect(w.getByRole("button", { name: "已存入笔记" })).toBeVisible();
    await ask(w, "Can you explain more?");
    await expect(w.locator(".chat-turn")).toHaveCount(2);
    assert.equal(requests.at(-1).messages.length, 4);
    failure = true;
    await ask(w, "Rate limit test");
    await expect(w.locator(".ai-panel")).toContainText("额度不足");
    await expect(w.getByLabel("你的问题")).toHaveValue("Rate limit test");
    failure = false;
    delay = true;
    await ask(w, "Cancel test");
    await w.getByRole("button", { name: "停止生成" }).click();
    await expect(w.locator(".ai-panel")).toContainText("已取消请求");
    delay = false;
    delay = true;
    await ask(w, "Leaving document test");
    await w.getByRole("button", { name: "‹ 全部资料" }).click();
    await w.getByRole("button", { name: "继续阅读 →" }).click();
    await w.getByRole("button", { name: "AI 问答", exact: true }).click();
    await w.getByLabel("历史会话").selectOption({ index: 1 });
    await expect(w.locator(".chat-turn").last()).toContainText("已取消请求");
    delay = false;
    await w.getByRole("button", { name: "框图提问", exact: true }).click();
    const box = await w.locator(".overlay").boundingBox();
    await w.mouse.move(box.x + 30, box.y + 40);
    await w.mouse.down();
    await w.mouse.move(box.x + 200, box.y + 120);
    await w.mouse.up();
    const image = w.locator(".source-card img");
    await w.locator(".source-card summary").click();
    await expect(image).toBeVisible();
    const imageUrl = await image.getAttribute("src");
    await ask(w, "Describe this image");
    assert.equal(
      requests.at(-1).messages.at(-1).content[1].image_url.url,
      imageUrl,
    );
    await expect(w.locator(".answer")).toContainText("加速度");
    await w.getByRole("button", { name: "‹ 全部资料" }).click();
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, backup);
    await openSettings(w, "数据与备份");
    await w.getByRole("button", { name: "导出资料库备份" }).click();
    await expect(w.locator(".settings-feedback")).toContainText("备份已导出");
    await closeSettings(w);
    await app.close();
    app = null;
    w = await launch();
    await w.getByRole("button", { name: "继续阅读 →" }).click();
    await w.getByRole("button", { name: "AI 问答", exact: true }).click();
    await w.getByLabel("历史会话").selectOption({ index: 1 });
    await expect(w.locator(".answer")).toContainText("加速度");
    await w.getByRole("button", { name: "‹ 全部资料" }).click();
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, backup);
    await openSettings(w, "数据与备份");
    await w.getByRole("button", { name: "从备份恢复" }).click();
    await w
      .getByRole("alertdialog", { name: "从备份恢复", exact: true })
      .getByRole("button", { name: "选择备份文件", exact: true })
      .click();
    await expect(w.locator(".settings-feedback")).toContainText(
      "已打开恢复的资料库",
    );
    await closeSettings(w);
    await w.getByRole("button", { name: "继续阅读 →" }).click();
    await w.getByRole("button", { name: "AI 问答", exact: true }).click();
    await w.getByLabel("历史会话").selectOption({ index: 1 });
    await expect(w.locator(".answer")).toContainText("加速度");
    await fs.mkdir("test-results", { recursive: true });
    await w.screenshot({ path: "test-results/v0.2-chat.png" });
    console.log(
      "PASS: settings, Windows secret storage, probes, direct question/request, citations, note, follow-up, 429, cancellation, image, restart and backup restore",
    );
  } finally {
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
