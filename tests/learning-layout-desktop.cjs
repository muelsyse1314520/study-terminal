const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { PDFDocument } = require("pdf-lib");
const { Library } = require("../desktop/library.cjs");
const { LearningStore } = require("../desktop/learning-store.cjs");
(async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "study-learning-layout-"),
  );
  let app, w, doc;
  const errors = [];
  async function launch() {
    app = await electron.launch({
      cwd: process.env.STUDY_TEST_EXE
        ? path.dirname(process.env.STUDY_TEST_EXE)
        : undefined,
      executablePath: process.env.STUDY_TEST_EXE || require("electron"),
      args: [
        ...(process.env.STUDY_TEST_EXE ? [] : ["."]),
        "--user-data-dir=" + root,
      ],
      timeout: 60000,
    });
    w = await app.firstWindow();
    w.on("pageerror", (e) => errors.push(e.message));
    await w.getByRole("button", { name: "全部资料", exact: true }).click();
    await w.getByRole("button", { name: /PDF Layout/ }).click();
    await expect(w.locator(".paper")).toHaveAttribute("data-ready", "true");
  }
  try {
    const pdf = await PDFDocument.create();
    pdf
      .addPage([960, 540])
      .drawText("Practice layout and reading", { x: 40, y: 440 });
    const bytes = Buffer.from(await pdf.save());
    const lib = new Library(path.join(root, "libraries", "initial")),
      store = new LearningStore(() => lib);
    doc = lib.addDocument({
      name: "Layout.pdf",
      course: "测试课程",
      source: bytes,
      pdf: bytes,
      pages: 1,
      converter: "test",
    });
    lib.indexPage(doc.id, 1, [
      {
        text: "冲量等于动量变化",
        anchor: {
          kind: "highlight",
          page: 1,
          quote: "冲量",
          points: [
            [0, 0],
            [20, 20],
          ],
        },
      },
    ]);
    const config = {
      endpoint: "http://127.0.0.1:7/chat/completions",
      model: "deepseek-flash",
      reasoning: "default",
    };
    const sj = store.create(
      doc.id,
      "summary",
      { start: 1, end: 1, extrapolate: false },
      config,
    );
    store.finish(sj.id, [
      {
        title: "知识点一",
        body: "动量 $p=mv$",
        kind: "fact",
        conditions: "经典力学",
        confusions: "冲量与力",
        sources: ["S1"],
      },
    ]);
    for (let n = 0; n < 3; n++) {
      const other = store.create(
        doc.id,
        "exercise",
        { start: 1, end: 1, count: 1, types: ["boolean"], extrapolate: false },
        config,
      );
      store.checkpoint(
        other.id,
        { ...other.state, step: "validate", raw: "invalid" },
        "failed",
        "模型返回格式无法解析",
      );
    }
    const ej = store.create(
      doc.id,
      "exercise",
      { start: 1, end: 1, count: 1, types: ["boolean"], extrapolate: false },
      config,
    );
    const raw = JSON.stringify({
      items: [
        {
          type: "boolean",
          prompt: "冲量等于质量？",
          options: [],
          answer: false,
          explanation: "根据课件内容给出判断。".repeat(300),
          kind: "fact",
          sources: ["S1"],
          webSources: [],
          concepts: [],
        },
      ],
    });
    store.checkpoint(
      ej.id,
      { ...ej.state, step: "validate", raw },
      "failed",
      "参考答案无效",
    );
    lib.close();
    await launch();
    await w
      .getByRole("navigation", { name: "学习模式" })
      .getByRole("button", { name: "练习", exact: true })
      .click();
    let tasks = w.locator(".learning-tasks");
    await tasks.locator(":scope > summary").click();
    await tasks.getByText("未通过校验的草稿", { exact: true }).first().click();
    for (const size of [
      { width: 1600, height: 900 },
      { width: 880, height: 620 },
    ]) {
      await w.setViewportSize(size);
      const cards = w.locator(".learning-task");
      // The unified task list now includes the saved summary and four exercises.
      await expect(cards).toHaveCount(5);
      await expect(cards.filter({ hasText: "Layout.pdf · 知识点" })).toHaveCount(1);
      for (const card of await cards.all()) {
        const info = await card.locator(":scope > div").first().boundingBox();
        assert.ok(
          info.width > 200,
          "Task information squeezed into a vertical strip: " + info.width,
        );
      }
      const card = cards.first();
      assert.equal(
        await w.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
      const pre = await card.locator("pre").boundingBox(),
        bounds = await card.boundingBox();
      assert.ok(
        pre.x >= bounds.x && pre.x + pre.width <= bounds.x + bounds.width + 1,
        "Raw draft escapes card",
      );
    }
    if (process.argv.includes("--layout-only")) return;
    await w.setViewportSize({ width: 1400, height: 900 });
    await fs.mkdir("test-results", { recursive: true });
    await w.screenshot({ path: "test-results/v5-task-draft.png" });
    await tasks.locator(":scope > summary").click();
    await w.getByRole("button", { name: "收起页面标题", exact: true }).click();
    await expect(
      w.getByRole("button", { name: "展开页面标题", exact: true }),
    ).toBeVisible();
    await expect(
      w.getByRole("button", { name: "＋ 生成练习", exact: true }),
    ).toBeVisible();
    await w
      .getByRole("navigation", { name: "学习模式" })
      .getByRole("button", { name: "知识点", exact: true })
      .click();
    await w.getByRole("button", { name: "收起目录", exact: true }).click();
    await expect(
      w.getByRole("navigation", { name: "知识点目录" }),
    ).toBeHidden();
    await expect(
      w.getByRole("button", { name: "展开目录", exact: true }),
    ).toBeVisible();
    await w.getByRole("button", { name: "收起页面标题", exact: true }).click();
    await expect(
      w.getByRole("button", { name: "导出 PDF", exact: true }),
    ).toBeVisible();
    await w
      .getByRole("navigation", { name: "学习模式" })
      .getByRole("button", { name: "阅读", exact: true })
      .click();
    const before = (await w.locator(".paper-scroll").boundingBox()).height;
    await w.getByRole("button", { name: "收起阅读工具", exact: true }).click();
    await expect(
      w.getByRole("button", { name: "高亮", exact: true }),
    ).toBeHidden();
    assert.ok(
      (await w.locator(".paper-scroll").boundingBox()).height > before + 20,
    );
    await expect(w.getByRole("button", { name: /^笔记 0$/ })).toBeVisible();
    await w.getByRole("button", { name: /^笔记 0$/ }).click();
    await w.getByRole("button", { name: /^笔记 0$/ }).click();
    await app.close();
    app = null;
    await launch();
    tasks = w.locator(".learning-tasks");
    await expect(
      w.getByRole("button", { name: "展开阅读工具", exact: true }),
    ).toBeVisible();
    await w.getByRole("button", { name: "展开阅读工具", exact: true }).click();
    await expect(
      w.getByRole("button", { name: "高亮", exact: true }),
    ).toBeVisible();
    await w
      .getByRole("navigation", { name: "学习模式" })
      .getByRole("button", { name: "知识点", exact: true })
      .click();
    await expect(
      w.getByRole("button", { name: "展开目录", exact: true }),
    ).toBeVisible();
    await expect(
      w.getByRole("button", { name: "展开页面标题", exact: true }),
    ).toBeVisible();
    await w.screenshot({ path: "test-results/v5-collapsed-learning.png" });
    await w.getByRole("button", { name: "展开目录", exact: true }).click();
    await expect(
      w.getByRole("navigation", { name: "知识点目录" }),
    ).toBeVisible();
    await w
      .getByRole("navigation", { name: "学习模式" })
      .getByRole("button", { name: "练习", exact: true })
      .click();
    await expect(
      w.getByRole("button", { name: "展开页面标题", exact: true }),
    ).toBeVisible();
    await tasks.locator(":scope > summary").click();
    await tasks
      .getByRole("button", { name: "继续 / 重试", exact: true })
      .first()
      .click();
    await expect
      .poll(() =>
        w.evaluate(
          (id) =>
            window.study.learningJobs(id).then((j) => {
              const job = j.find((x) => x.kind === "exercise");
              return { status: job.status, error: job.error };
            }),
          doc.id,
        ),
      )
      .toEqual({ status: "complete", error: "" });
    await expect(tasks.locator(".learning-task").first()).toContainText(
      "已保存",
    );
    await expect(
      w.getByRole("button", { name: "开始练习", exact: true }),
    ).toBeVisible();
    // Completed-task refreshes must also respect a manually closed list.
    await tasks.locator(":scope > summary").click();
    await w.waitForTimeout(2000);
    await expect(tasks).not.toHaveAttribute("open", "");
    assert.deepEqual(errors, []);
    console.log(
      "Task layout, saved-draft recovery and persistent collapsible panels passed",
    );
  } finally {
    await app?.close();
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
