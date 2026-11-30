const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  http = require("node:http"),
  assert = require("node:assert/strict");
const { PDFDocument } = require("pdf-lib");
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "study-v6-ui-")),
    profile = path.join(root, "profile"),
    file = path.join(root, "queue.pdf");
  let app,
    page,
    hold = true,
    release;
  const calls = [],
    errors = [];
  const server = http.createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.method === "GET")
      return res.end(
        JSON.stringify({
          data: [{ id: "deepseek-flash" }, { id: "deepseek-reasoner" }],
        }),
      );
    let raw = "";
    for await (const part of req) raw += part;
    const body = JSON.parse(raw),
      input = JSON.parse(body.messages.at(-1).content);
    calls.push({ body, input });
    if (body.tools)
      return res.end(
        JSON.stringify({
          choices: [{ message: { content: "这次未返回来源" } }],
        }),
      );
    const items = input.requiredTypes.length
      ? input.requiredTypes.map((type, i) => ({
          type,
          prompt: "问题 " + type + i,
          options: type === "single" ? ["动量变化", "质量"] : [],
          answer:
            type === "single" ? "0" : type === "boolean" ? "true" : "动量变化",
          explanation: "依据课件 $p=mv$",
          kind: "fact",
          sources: [input.sources[0].id],
          concepts: input.requiredConcepts,
        }))
      : [
          {
            title: "定向总结",
            body: "**动量** $p=mv$",
            kind: "fact",
            conditions: "经典力学",
            confusions: "区分力与动量",
            sources: [input.sources[0].id],
          },
        ];
    const reply = () =>
      res.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ items }) } }],
        }),
      );
    if (hold && !input.requiredTypes.length) release = reply;
    else reply();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const baseURL = "http://127.0.0.1:" + server.address().port + "/v1";
  const pdf = await PDFDocument.create();
  pdf
    .addPage([600, 500])
    .drawText("Momentum p=mv. Impulse equals momentum change.", {
      x: 30,
      y: 400,
    });
  await fs.writeFile(file, await pdf.save());
  async function launch() {
    app = await electron.launch({
      executablePath: process.env.STUDY_TEST_EXE || require("electron"),
      cwd: process.env.STUDY_TEST_EXE
        ? path.dirname(process.env.STUDY_TEST_EXE)
        : undefined,
      args: [
        ...(process.env.STUDY_TEST_EXE ? [] : ["."]),
        "--force-device-scale-factor=1",
        "--user-data-dir=" + profile,
      ],
      timeout: 60000,
    });
    page = await app.firstWindow();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1008, height: 689 });
    await page.getByRole("button", { name: "全部资料", exact: true }).click();
  }
  try {
    await launch();
    console.log(
      "MEMORY_IDLE_MIB",
      await app.evaluate(({ app }) =>
        Math.round(
          app
            .getAppMetrics()
            .reduce((sum, p) => sum + p.memory.workingSetSize, 0) / 1024,
        ),
      ),
    );
    await page.evaluate(
      (baseURL) =>
        window.study.modelSave({
          baseURL,
          model: "deepseek-flash",
          reasoning: "high",
          adapter: "deepseek",
          key: "synthetic",
        }),
      baseURL,
    );
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, file);
    await page.getByRole("button", { name: "＋ 导入课件" }).click();
    await page.getByRole("button", { name: "选择文件…" }).click();
    await page.locator(".paper").waitFor();
    await page.getByRole("button", { name: "知识点", exact: true }).click();
    await page.getByRole("button", { name: "＋ 生成总结" }).click();
    const form = page.getByRole("dialog", { name: "生成知识点总结" });
    await form
      .getByLabel("生成要求", { exact: true })
      .fill("重点比较动量与冲量，保留公式。");
    await form.getByLabel("联网补充", { exact: true }).check();
    await fs.mkdir("test-results", { recursive: true });
    await page.screenshot({ path: "test-results/v6-generation-form.png" });
    await form.getByRole("button", { name: "生成知识点", exact: true }).click();
    await expect.poll(() => !!release, { timeout: 30000 }).toBe(true);
    await page.getByRole("button", { name: "练习", exact: true }).click();
    await page.getByRole("button", { name: "＋ 生成练习" }).click();
    const exercise = page.getByRole("dialog", { name: "生成练习题" });
    await exercise
      .getByLabel("生成要求", { exact: true })
      .fill("围绕易错点出题，给出详细解析。");
    await exercise.getByLabel("题目数量", { exact: true }).fill("3");
    await exercise
      .getByRole("button", { name: "加入队列", exact: true })
      .click();
    const list = () => page.evaluate(() => window.study.learningQueue());
    await expect
      .poll(async () =>
        (await list()).some(
          (j) => j.kind === "exercise" && j.status === "queued",
        ),
      )
      .toBe(true);
    assert.equal(calls.filter((c) => !c.body.tools).length, 1);
    hold = false;
    release();
    await expect
      .poll(
        async () =>
          (await list()).filter((j) => j.status === "complete").length,
        { timeout: 30000 },
      )
      .toBe(2);
    await page.locator(".learning-tasks > summary").click();
    await expect(
      page.getByText("课件内容已完成，网络补充未完成", { exact: true }),
    ).toBeVisible();
    assert.equal(calls.filter((c) => c.body.tools).length, 2);
    assert.ok(
      calls.some(
        (c) => c.input.instructions === "围绕易错点出题，给出详细解析。",
      ),
    );
    await page.getByRole("button", { name: "知识点", exact: true }).click();
    await expect(page.locator(".learning-card .katex").first()).toBeVisible();
    await expect(page.locator(".katex-error")).toHaveCount(0);
    await page.getByRole("button", { name: "＋ 生成总结" }).click();
    await form.getByLabel("必须取得网络来源", { exact: true }).check();
    await form.getByRole("button", { name: "生成知识点", exact: true }).click();
    await expect
      .poll(async () => (await list()).some((j) => j.status === "paused"), {
        timeout: 30000,
      })
      .toBe(true);
    const before = calls.length;
    await app.close();
    app = null;
    await launch();
    await page.getByRole("button", { name: /queue/ }).first().click();
    await page.getByRole("button", { name: "知识点", exact: true }).click();
    const tasks = await list();
    assert.equal(tasks.length, 3);
    assert.equal(calls.length, before);
    const paused = tasks.find((j) => j.status === "paused");
    assert.equal(
      paused.input.options.instructions,
      "重点比较动量与冲量，保留公式。",
    );
    await page.locator(".learning-tasks > summary").click();
    await page
      .getByRole("button", { name: "仅按课件继续", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await list()).filter((j) => j.status === "complete").length,
        { timeout: 30000 },
      )
      .toBe(3);
    await expect(
      page.locator(".learning-task").filter({ hasText: "已保存" }),
    ).toHaveCount(3);
    await expect(page.locator(".learning-tasks > summary")).not.toContainText(
      /排队|进行中/,
    );
    await page.locator(".learning-tasks > summary").click();
    await expect(page.locator(".learning-card .katex").first()).toBeVisible();
    await fs.mkdir("test-results", { recursive: true });
    console.log(
      "MEMORY_AFTER_STUDY_MIB",
      await app.evaluate(({ app }) =>
        Math.round(
          app
            .getAppMetrics()
            .reduce((sum, p) => sum + p.memory.workingSetSize, 0) / 1024,
        ),
      ),
    );
    await page.screenshot({ path: "test-results/v6-generation.png" });
    assert.deepEqual(errors, []);
    console.log(
      "Generation desktop passed: instructions, bounded search fallback, strict pause, queue, restart and course-only continuation",
    );
  } finally {
    await app?.close();
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    assert.equal(path.dirname(root), os.tmpdir());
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
