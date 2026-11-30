const { openSettings, closeSettings } = require("./ui-settings.cjs");
const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  http = require("node:http"),
  assert = require("node:assert/strict");
const { PDFDocument } = require("pdf-lib");
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "study-v3-ui-")),
    profile = path.join(root, "profile"),
    file = path.join(root, "lesson.pdf"),
    backup = path.join(root, "v3.studybackup");
  let app,
    w,
    panel,
    delay = false;
  const requests = [],
    errors = [];
  const server = http.createServer(async (req, res) => {
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "test-model" }] }));
      return;
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = JSON.parse(Buffer.concat(chunks));
    requests.push(request);
    if (delay) return;
    const input = JSON.parse(request.messages.at(-1).content);
    if ("studentAnswer" in input) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  score: 90,
                  correct: true,
                  feedback: "动量变化解释正确，补充公式 $p=mv$ 的变量含义。",
                }),
              },
            },
          ],
        }),
      );
      return;
    }
    const source = input.sources[0].id;
    const items = input.requiredTypes.length
      ? input.requiredTypes.map((type, i) => ({
          type,
          prompt: "Question " + type + " " + (input.avoid.length + i),
          options: type === "single" ? ["Momentum change", "Mass"] : [],
          answer:
            type === "single"
              ? 0
              : type === "boolean"
                ? true
                : "Momentum change $p=mv$",
          explanation: "依据 $F=ma$。 [" + source + "]",
          kind: "fact",
          sources: [source],
          concepts: input.requiredConcepts,
        }))
      : [
          {
            title: "动量 Momentum",
            kind: "fact",
            body:
              "**动量 Momentum** $p=mv$ [" +
              source +
              "]\n\n|量|公式|\n|--|--|\n|力|$F=ma$|\n\n```text\n\\(literal\\)\n```",
            conditions: "Classical mechanics",
            confusions: "Force is not momentum",
            sources: [source],
          },
        ];
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ items }) } }],
      }),
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const endpoint = "http://127.0.0.1:" + server.address().port + "/v1";
  const pdf = await PDFDocument.create();
  pdf.addPage([600, 500]).drawText("Impulse equals momentum change. F = ma.", {
    x: 40,
    y: 400,
    size: 18,
  });
  pdf.addPage([600, 500]);
  await fs.writeFile(file, await pdf.save());
  async function launch() {
    app = await electron.launch({
      cwd: process.env.STUDY_TEST_EXE
        ? path.dirname(process.env.STUDY_TEST_EXE)
        : undefined,
      args: [
        ...(process.env.STUDY_TEST_EXE ? [] : ["."]),
        "--user-data-dir=" + profile,
      ],
      executablePath: process.env.STUDY_TEST_EXE || require("electron"),
      timeout: 60000,
    });
    w = await app.firstWindow();
    panel = w.locator(".learning-panel");
    w.on("pageerror", (e) => errors.push(e.message));
    await w.getByRole("button", { name: "全部资料", exact: true }).click();
    await w.getByRole("heading", { name: "全部资料" }).waitFor();
  }
  async function enter() {
    await w
      .getByRole("button", { name: /lesson/ })
      .first()
      .click();
  }
  async function screenshot(options) {
    // Windows may minimize the test window while background checks run.
    // CDP bringToFront alone does not restore a native minimized window.
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(
        (w) => !w.webContents.getURL().includes("#export/"),
      );
      if (win.isMinimized()) win.restore();
      if (!win.isVisible()) win.show();
    });
    await w.bringToFront();
    return w.screenshot(options);
  }
  try {
    await launch();
    await w.evaluate(
      async (endpoint) =>
        window.study.modelSave({
          baseURL: endpoint,
          model: "test-model",
          key: "synthetic-test-key",
          clearKey: false,
          reasoning: "default",
        }),
      endpoint,
    );
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, file);
    await w.getByRole("button", { name: "＋ 导入课件" }).click();
    await w.getByRole("button", { name: "选择文件…" }).click();
    await w.getByRole("button", { name: "知识点", exact: true }).click();
    await expect(w.locator(".reader-body")).toBeHidden();
    await panel.getByRole("button", { name: "＋ 生成总结" }).click();
    await panel.getByRole("button", { name: "整份课件" }).click();
    await panel
      .getByRole("button", { name: "生成知识点", exact: true })
      .click();
    await expect(panel.locator(".learning-card h3")).toHaveText(
      "动量 Momentum",
      {
        timeout: 30000,
      },
    );
    await expect(panel.locator(".katex").first()).toBeVisible();
    await expect(
      panel.locator(".coverage").getByText(/未覆盖的页面：2/),
    ).toBeVisible();
    await panel
      .locator(".learning-card")
      .getByRole("button", { name: "编辑", exact: true })
      .click();
    await panel.getByLabel("知识点正文").fill("个人修订 $p=mv$ [S1]");
    await w.getByRole("button", { name: "练习", exact: true }).click();
    await w.getByRole("button", { name: "知识点", exact: true }).click();
    await expect(panel.getByLabel("知识点正文")).toHaveValue(
      "个人修订 $p=mv$ [S1]",
    );
    await panel
      .getByLabel("知识点正文")
      .fill(
        "个人修订 **动量** \\(p=mv\\) [S1]\n\n$$F=\\frac{dp}{dt}$$\n\n|量|公式|\n|--|--|\n|力|$F=ma$|\n\n```text\n\\(literal\\)\n```",
      );
    await panel.getByRole("button", { name: "保存修订" }).click();
    await expect(panel.getByText(/修订 2/)).toBeVisible();
    await expect(panel.locator(".knowledge-document table")).toHaveCount(1);
    await expect(panel.locator(".knowledge-document pre")).toHaveText(
      "\\(literal\\)\n",
    );
    await expect(panel.locator(".katex-error")).toHaveCount(0);
    await fs.mkdir("test-results", { recursive: true });
    await panel
      .locator(".knowledge-scroll")
      .evaluate((el) => (el.scrollTop = 0));
    await screenshot({ path: "test-results/v031-knowledge.png" });
    for (const format of ["md", "pdf"]) {
      const output = path.join(root, "summary." + format);
      await app.evaluate(({ dialog }, file) => {
        dialog.showSaveDialog = async () => ({
          canceled: false,
          filePath: file,
        });
      }, output);
      await panel
        .getByRole("button", {
          name: format === "pdf" ? "导出 PDF" : "导出 Markdown",
          exact: true,
        })
        .click();
      await expect(
        panel.getByRole("status").filter({ hasText: "导出完成" }),
      ).toBeVisible({ timeout: 60000 });
      const bytes = await fs.readFile(output);
      if (format === "md") assert.match(bytes.toString("utf8"), /个人修订/);
      else {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        const loading = pdfjs.getDocument({
          data: new Uint8Array(bytes),
          useSystemFonts: true,
        });
        const exported = await loading.promise;
        let text = "";
        for (let n = 1; n <= exported.numPages; n++) {
          const page = await exported.getPage(n);
          text += (await page.getTextContent()).items
            .map((i) => i.str || "")
            .join("");
        }
        assert.match(text, /个人修订/);
        assert.match(text, /动量/);
        assert.match(text, /literal/);
        assert.ok(exported.numPages >= 1);
        await loading.destroy();
        await fs.copyFile(output, "test-results/v031-summary.pdf");
      }
    }
    // Real paginated PDF: math in headings, wide equations, and the final paragraph.
    const longFile = path.join(root, "long-summary.pdf");
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, longFile);
    await w.evaluate(async () => {
      const doc = (await window.study.list())[0].id,
        item = (await window.study.learningItems(doc, "summary"))[0];
      const body =
        Array.from(
          { length: 24 },
          (_, i) =>
            `### 第 ${i + 1} 节\n\n中文知识点的跨页阅读与导出。动量与速度关系为 $p=mv$，参考 [S1]。\n\n$$F=\\frac{dp}{dt}$$`,
        ).join("\n\n") +
        "\n\n$$" +
        Array.from({ length: 30 }, (_, i) => `x_{${i + 1}}`).join("+") +
        "$$\n\n分页结束标记";
      await window.study.learningEdit(
        item.id,
        item.revision,
        { ...item.payload, title: "动量 $p=mv$", body },
        false,
      );
      try {
        await window.study.learningExport(doc, [item.id], "pdf");
      } finally {
        await window.study.learningEdit(
          item.id,
          item.revision + 1,
          item.payload,
          false,
        );
      }
    });
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs"),
      task = pdfjs.getDocument({
        data: new Uint8Array(await fs.readFile(longFile)),
        useSystemFonts: true,
      }),
      longPdf = await task.promise;
    assert.ok(longPdf.numPages > 1);
    const tail = await longPdf.getPage(longPdf.numPages);
    assert.match(
      (await tail.getTextContent()).items.map((i) => i.str || "").join(""),
      /分页结束标记/,
    );
    const first = await longPdf.getPage(1);
    assert.ok(
      !(await first.getTextContent()).items
        .map((i) => i.str || "")
        .join("")
        .includes("$p=mv$"),
    );
    await task.destroy();
    await fs.copyFile(longFile, "test-results/v031-long-summary.pdf");
    await w.getByRole("button", { name: "阅读", exact: true }).click();
    await w.getByRole("button", { name: "框选", exact: true }).click();
    const rect = await w.locator(".paper").boundingBox();
    await w.mouse.move(rect.x + 45, rect.y + 55);
    await w.mouse.down();
    await w.mouse.move(rect.x + 100, rect.y + 90);
    await w.mouse.up();
    await w.getByLabel("笔记正文").fill("保留批注");
    const data = await w.evaluate(async () => ({
      doc: (await window.study.list())[0].id,
    }));
    await w.getByRole("button", { name: "AI 问答", exact: true }).click();
    await w.getByRole("button", { name: "阅读工具", exact: true }).click();
    await w.locator(".textLayer").evaluate((el) => {
      const node = Array.from(el.querySelectorAll("span")).find((s) =>
        s.textContent.trim(),
      );
      const range = document.createRange();
      range.selectNodeContents(node);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
    await expect(w.locator(".source-card")).toBeVisible();
    await w.getByLabel("你的问题").fill("取消定位要保留草稿");
    await w.getByRole("button", { name: "知识点", exact: true }).click();
    await panel.locator(".learning-sources .citation").first().click();
    await expect(w.getByRole("button", { name: "‹ 返回知识点" })).toBeVisible();
    await expect(w.locator(".paper svg g")).toHaveCount(2);
    await w.getByRole("button", { name: "取消定位", exact: true }).click();
    await expect(w.locator(".paper svg g")).toHaveCount(1);
    await w.getByRole("button", { name: "AI 问答", exact: true }).click();
    await expect(w.getByLabel("你的问题")).toHaveValue("取消定位要保留草稿");
    assert.equal(
      (await w.evaluate((doc) => window.study.notes(doc), data.doc))[0].body,
      "保留批注",
    );
    await w.getByRole("button", { name: "知识点", exact: true }).click();
    await panel.locator(".learning-sources .citation").first().click();
    await w.locator(".textLayer").evaluate((el) => {
      const node = el.querySelector("span");
      const range = document.createRange();
      range.selectNodeContents(node);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    await w.keyboard.press("Escape");
    assert.equal(await w.evaluate(() => getSelection().toString()), "");
    await expect(w.locator(".paper svg g")).toHaveCount(1);
    await w.getByRole("button", { name: "练习", exact: true }).click();
    await panel.getByRole("button", { name: "＋ 生成练习" }).click();
    await panel.getByLabel("题目数量").fill("3");
    await panel.getByText("参考已保存知识点").click();
    await panel.getByLabel("动量 Momentum", { exact: true }).check();
    await panel
      .getByRole("dialog")
      .getByRole("button", { name: "生成练习题", exact: true })
      .click();
    await expect(
      panel.getByRole("button", { name: "开始练习", exact: true }),
    ).toBeEnabled({ timeout: 30000 });
    await expect(panel.locator(".question-sheet")).toHaveCount(0);
    await screenshot({ path: "test-results/v031-exercise.png" });
    await panel.getByRole("button", { name: "开始练习", exact: true }).click();
    await expect(panel.locator(".practice-feedback")).toHaveCount(0);
    await screenshot({ path: "test-results/v031-practice.png" });
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setSize(900, 650),
    );
    await expect
      .poll(() =>
        w.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
    await screenshot({ path: "test-results/v031-small-practice.png" });
    await w.getByRole("button", { name: "知识点", exact: true }).click();
    await expect
      .poll(() =>
        w.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
    await screenshot({ path: "test-results/v031-small-knowledge.png" });
    await w.getByRole("button", { name: "练习", exact: true }).click();
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setSize(1340, 820),
    );
    await app.evaluate(({ app }) => {
      const requireModule = process
        .getBuiltinModule("module")
        .createRequire(app.getAppPath() + "/package.json");
      const { LearningStore } = requireModule("./desktop/learning-store.cjs");
      const original = LearningStore.prototype.answer;
      LearningStore.prototype.answer = function (...args) {
        const result = original.apply(this, args);
        return new Promise((resolve) => setTimeout(() => resolve(result), 800));
      };
    });
    await panel.getByLabel("B. Mass").check();
    await expect(
      panel.getByRole("button", { name: "‹ 题库与记录" }),
    ).toBeDisabled();
    await w.getByRole("button", { name: "知识点", exact: true }).click();
    await w.getByRole("button", { name: "练习", exact: true }).click();
    await expect(panel.getByLabel("B. Mass")).toBeChecked();
    await expect(panel.getByText("答案自动保存")).toBeVisible();
    await w.getByRole("button", { name: "阅读", exact: true }).click();
    await w.getByRole("button", { name: "练习", exact: true }).click();
    await expect(panel.getByLabel("B. Mass")).toBeChecked();
    await app.close();
    app = null;
    await launch();
    await enter();
    await w.getByRole("button", { name: "练习", exact: true }).click();
    await panel.getByRole("button", { name: /继续练习/ }).click();
    await expect(panel.getByLabel("B. Mass")).toBeChecked();
    await panel.getByRole("button", { name: "提交答案" }).click();
    await expect(panel.getByText("回答错误", { exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "下一题", exact: true }).click();
    await panel.getByLabel("正确", { exact: true }).check();
    await panel.getByRole("button", { name: "提交答案" }).click();
    await panel.getByRole("button", { name: "下一题", exact: true }).click();
    await panel.getByLabel("简答作答").fill("Momentum change");
    await panel.getByRole("button", { name: "提交并 AI 判分" }).click();
    await expect(panel.locator(".ai-assessment")).toContainText("90 / 100");
    await expect(panel.locator(".practice-feedback .katex")).toHaveCount(3);
    await panel.getByText("手动修正判定", { exact: true }).click();
    await panel.getByRole("button", { name: "判为错误", exact: true }).click();
    await expect(panel.getByText(/正确 1 \/ 3/)).toBeVisible();
    await panel.getByRole("button", { name: "判为正确", exact: true }).click();
    await expect(panel.getByText(/正确 2 \/ 3/)).toBeVisible();
    await panel.getByRole("button", { name: "重做本次错题" }).click();
    await expect(panel.getByText(/第 1 \/ 1 题/)).toBeVisible();
    await panel.getByRole("button", { name: "‹ 题库与记录" }).click();
    delay = true;
    await panel.getByRole("button", { name: "＋ 生成练习" }).click();
    await panel
      .getByRole("dialog")
      .getByRole("button", { name: "生成练习题", exact: true })
      .click();
    const tasks = panel.locator(".learning-tasks");
    await expect(tasks).not.toHaveAttribute("open", "");
    await tasks.locator(":scope > summary").click();
    // A periodic job refresh should respect a manually closed task list.
    await tasks.locator(":scope > summary").click();
    await w.waitForTimeout(2100);
    await expect(tasks).not.toHaveAttribute("open", "");
    await tasks.locator(":scope > summary").click();
    await expect(panel.getByRole("button", { name: "暂停生成" })).toBeVisible();
    await panel.getByRole("button", { name: "暂停生成" }).click();
    if ((await tasks.getAttribute("open")) === null)
      await tasks.locator(":scope > summary").click();
    await expect(
      panel.getByRole("button", { name: "继续 / 重试" }),
    ).toBeVisible();
    delay = false;
    await panel.getByRole("button", { name: "继续 / 重试" }).click();
    await expect(
      panel.getByRole("button", { name: "开始练习", exact: true }),
    ).toHaveCount(2, { timeout: 30000 });
    await panel.getByRole("button", { name: "管理题目", exact: true }).click();
    const management = panel.locator(".question-management");
    await management
      .getByRole("button", { name: "编辑", exact: true })
      .first()
      .click();
    await management
      .locator('textarea[aria-label="题干"]:visible')
      .fill("待保存的题干草稿");
    const currentBatch = await management.getByLabel("生成批次").inputValue();
    const otherBatch = await management
      .getByLabel("生成批次")
      .evaluate(
        (el) =>
          Array.from(el.options).find((o) => o.value && o.value !== el.value)
            .value,
      );
    await management.getByLabel("生成批次").selectOption(otherBatch);
    await management.getByLabel("生成批次").selectOption(currentBatch);
    await expect(
      management.locator('textarea[aria-label="题干"]:visible'),
    ).toHaveValue("待保存的题干草稿");
    await panel.getByRole("button", { name: "练习集", exact: true }).click();
    await panel.getByRole("button", { name: "管理题目", exact: true }).click();
    await expect(
      management.locator('textarea[aria-label="题干"]:visible'),
    ).toHaveValue("待保存的题干草稿");
    await management
      .getByRole("button", { name: "取消编辑", exact: true })
      .click();
    await w.getByRole("button", { name: "‹ 全部资料" }).click();
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, backup);
    await openSettings(w, "数据与备份");
    await w.getByRole("button", { name: "导出资料库备份" }).click();
    await expect(w.locator(".settings-feedback")).toContainText("备份已导出");
    await closeSettings(w);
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
    await enter();
    await w.getByRole("button", { name: "知识点", exact: true }).click();
    await expect(panel.getByText(/个人修订/)).toBeVisible();
    assert.deepEqual(errors, []);
    assert.ok(requests.every((r) => !r.response_format));
    await fs.mkdir("test-results", { recursive: true });
    await screenshot({ path: "test-results/v3-learning.png" });
    console.log(
      "V0.3.1 desktop PASS: independent pages, PDF/Markdown, Chinese/math/code, draft retention, 3 question types, AI/manual grading, small window, restart, pause/resume and backup",
    );
  } finally {
    if (app) await app.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
