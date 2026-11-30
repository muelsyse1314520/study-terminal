const { openSettings, closeSettings } = require("./ui-settings.cjs");
const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { PDFDocument } = require("pdf-lib");
const { Library } = require("../desktop/library.cjs"),
  { LearningStore } = require("../desktop/learning-store.cjs"),
  { ReviewStore } = require("../desktop/review-store.cjs");
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "study-v4-ui-")),
    profile = path.join(root, "profile"),
    backup = path.join(root, "v4.studybackup");
  let app, w;
  const errors = [];
  const pdf = await PDFDocument.create();
  pdf
    .addPage([600, 500])
    .drawText("Momentum p=mv. Impulse equals momentum change.", {
      x: 30,
      y: 400,
      size: 16,
    });
  const bytes = await pdf.save();
  const lib = new Library(path.join(profile, "libraries", "initial"));
  const doc = lib.addDocument({
    name: "v4-lesson.pdf",
    course: "物理",
    source: Buffer.from(bytes),
    pdf: Buffer.from(bytes),
    pages: 1,
    converter: "test",
  });
  lib.addDocument({
    name: "second-lesson.pdf",
    course: "数学",
    source: Buffer.from(bytes),
    pdf: Buffer.from(bytes),
    pages: 1,
    converter: "test",
  });
  const anchor = {
    page: 1,
    kind: "highlight",
    quote: "Momentum p=mv.",
    points: [
      [30, 80],
      [250, 100],
    ],
  };
  lib.indexPage(doc.id, 1, [{ text: "动量 p=mv，冲量等于动量变化。", anchor }]);
  const learn = new LearningStore(() => lib),
    r = new ReviewStore(() => lib);
  for (const type of ["summary", "single", "short"]) {
    const kind = type === "summary" ? "summary" : "exercise";
    const j = learn.create(
      doc.id,
      kind,
      {
        start: 1,
        end: 1,
        count: 1,
        types: type === "summary" ? [] : [type],
        extrapolate: false,
      },
      {
        endpoint: "http://127.0.0.1:7/chat/completions",
        model: "test",
        reasoning: "default",
      },
    );
    learn.finish(j.id, [
      type === "summary"
        ? {
            title: "动量回忆",
            body: "**动量** $p=mv$\n\n$$\\Delta p=\\int F\\,dt$$",
            conditions: "经典力学",
            confusions: "区分动量和冲量",
            kind: "fact",
            sources: ["S1"],
          }
        : {
            type,
            prompt: type === "single" ? "动量选择题" : "动量简答题",
            options: type === "single" ? ["质量乘速度", "质量"] : [],
            answer: type === "single" ? "0" : "质量乘速度",
            explanation: "动量公式 $p=mv$ [S1]",
            kind: "fact",
            sources: ["S1"],
            concepts: [],
          },
    ]);
    r.enroll(learn.items(doc.id, kind).find((i) => i.job === j.id).id);
  }
  lib.close();
  await fs.writeFile(
    path.join(profile, "appearance.json"),
    JSON.stringify({ value: { background: "gradient" }, image: "" }),
  );
  async function launch() {
    app = await electron.launch({
      args: [
        ...(process.env.STUDY_TEST_EXE ? [] : ["."]),
        "--user-data-dir=" + profile,
      ],
      executablePath: process.env.STUDY_TEST_EXE || require("electron"),
      timeout: 60000,
    });
    w = await app.firstWindow();
    w.on("pageerror", (e) => errors.push(e.message));
    await expect(
      w.getByRole("heading", { name: "今日学习", exact: true }),
    ).toBeVisible();
  }
  async function shot(name) {
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      if (w.isMinimized()) w.restore();
    });
    await w.bringToFront();
    await fs.mkdir("test-results", { recursive: true });
    await w.screenshot({ path: "test-results/" + name });
  }
  try {
    await launch();
    await shot("v4-today.png");
    await w.getByRole("button", { name: "复习中心", exact: true }).click();
    await w.getByRole("button", { name: "疑问", exact: true }).click();
    await w.getByRole("button", { name: "新增疑问", exact: true }).click();
    await w.getByLabel("疑问标题").fill("如何理解动量？");
    await w.getByLabel("问题正文").fill("解释 $p=mv$，无课件来源也可以保存。");
    await w.getByRole("button", { name: "保存疑问", exact: true }).click();
    await expect(w.getByText("如何理解动量？", { exact: true })).toBeVisible();
    await w.getByRole("button", { name: "今日学习", exact: true }).click();
    await expect(
      w.locator(".library-section:visible > .workspace-cover"),
    ).toBeVisible();
    await w.getByRole("button", { name: "开始复习", exact: true }).click();
    await expect(w.locator(".workspace-cover:visible")).toHaveCount(0);
    await expect(w.locator(".review-run")).toBeVisible();
    await w
      .locator(".review-queue")
      .getByRole("button", { name: /动量回忆/ })
      .click();
    await w
      .getByRole("button", { name: "已尝试回忆，查看答案", exact: true })
      .click();
    await expect(w.locator(".review-answer .katex").first()).toBeVisible();
    await shot("v4-review.png");
    await w.locator(".review-answer .citation").first().click();
    await expect(w.locator(".paper canvas")).toBeVisible();
    await w.getByRole("button", { name: "‹ 返回复习", exact: true }).click();
    await expect(w.locator(".review-answer .katex").first()).toBeVisible();
    await w.getByRole("button", { name: "解释这张卡", exact: true }).click();
    const composer = w.locator(".chat-composer textarea");
    await expect(composer).toHaveValue(/请解释这张学习卡/);
    await composer.fill("保留我的提问草稿");
    await w.getByRole("button", { name: "‹ 返回复习", exact: true }).click();
    await w.locator(".review-answer .citation").first().click();
    await expect(composer).toHaveValue("保留我的提问草稿");
    await w.getByRole("button", { name: "‹ 返回复习", exact: true }).click();
    await w.getByRole("button", { name: "全部资料", exact: true }).click();
    await w.locator(".doc").filter({ hasText: "second-lesson" }).click();
    await w.getByRole("button", { name: "AI 问答", exact: true }).click();
    await expect(composer).toHaveValue("");
    await composer.fill("第二份课件的草稿");
    await w.getByRole("button", { name: "‹ 全部资料", exact: true }).click();
    await w.getByRole("button", { name: "复习中心", exact: true }).click();
    await w.locator(".review-answer .citation").first().click();
    await expect(composer).toHaveValue("保留我的提问草稿");
    await w.getByRole("button", { name: "‹ 返回复习", exact: true }).click();
    await expect(
      w.locator(".rating-actions").getByRole("button", { name: /^记得/ }),
    ).toBeEnabled();
    await w
      .locator(".rating-actions")
      .getByRole("button", { name: /^记得/ })
      .click();
    await w
      .locator(".review-queue")
      .getByRole("button", { name: /动量选择题/ })
      .click();
    await w.getByRole("radio").nth(1).check();
    await w.getByRole("button", { name: "提交答案", exact: true }).click();
    await expect(w.getByText("回答错误", { exact: true })).toBeVisible();
    await expect(
      w.locator(".rating-actions").getByRole("button", { name: /^轻松/ }),
    ).toBeDisabled();
    await w
      .locator(".rating-actions")
      .getByRole("button", { name: /^忘记/ })
      .click();
    await w
      .locator(".review-queue")
      .getByRole("button", { name: /动量简答题/ })
      .click();
    await app.evaluate(({ app }) => {
      const require = process
        .getBuiltinModule("module")
        .createRequire(app.getAppPath() + "/package.json");
      const { ReviewStore } = require(
        require("node:path").join(app.getAppPath(), "desktop/review-store.cjs"),
      );
      const answer = ReviewStore.prototype.answer;
      ReviewStore.prototype.answer = function (...args) {
        const result = answer.apply(this, args);
        return args[3]
          ? result
          : new Promise((resolve) => setTimeout(() => resolve(result), 150));
      };
    });
    await w
      .getByLabel("简答作答")
      .pressSequentially("质量乘速度", { delay: 30 });
    await expect(w.getByLabel("简答作答")).toHaveValue("质量乘速度");
    await expect
      .poll(() =>
        w.evaluate(async () => {
          const o = await window.study.reviewOverview();
          const p = await window.study.reviewGet(o.activeSession);
          return Object.values(p.answers).some((a) => a.value === "质量乘速度");
        }),
      )
      .toBe(true);
    await w.getByRole("button", { name: "今日学习", exact: true }).click();
    await w.getByRole("button", { name: "复习中心", exact: true }).click();
    await w.getByRole("button", { name: "继续本轮", exact: true }).click();
    await expect(w.getByLabel("简答作答")).toHaveValue("质量乘速度");
    await expect(w.locator(".review-run-head")).toContainText("本轮 2 / 3");
    await app.close();
    app = null;
    await launch();
    await w.getByRole("button", { name: "继续本轮复习", exact: true }).click();
    await expect(w.getByLabel("简答作答")).toHaveValue("质量乘速度");
    await w
      .getByRole("button", { name: "提交并 AI 判分", exact: true })
      .click();
    await expect(
      w.getByRole("button", { name: "手动判为正确", exact: true }),
    ).toBeVisible();
    await w.getByRole("button", { name: "手动判为正确", exact: true }).click();
    await expect(w.getByText("回答正确", { exact: true })).toBeVisible();
    await w
      .locator(".rating-actions")
      .getByRole("button", { name: /^轻松/ })
      .click();
    await expect(
      w.getByText("本轮已完成。后续到期时间已保存，可以返回查看今日剩余内容。"),
    ).toBeVisible();
    await w.getByRole("button", { name: "手动判为错误", exact: true }).click();
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setSize(880, 620),
    );
    await shot("v4-review-narrow.png");
    assert.equal(
      await w.evaluate(() => document.body.scrollWidth <= innerWidth),
      true,
    );
    await w
      .getByRole("button", { name: "‹ 返回复习中心", exact: true })
      .click();
    await w.getByRole("button", { name: "错题", exact: true }).click();
    await expect(
      w.locator(".review-main").getByText("动量选择题", { exact: true }),
    ).toBeVisible();
    const wrongRow = w
      .locator(".learning-card")
      .filter({ has: w.getByText("动量选择题", { exact: true }) });
    await expect(
      w.locator(".library-section:visible > .workspace-cover"),
    ).toBeVisible();
    await wrongRow
      .getByRole("button", { name: "练习当前版本", exact: true })
      .click();
    await expect(w.locator(".practice-layout")).toBeVisible();
    await expect(w.locator(".workspace-cover:visible")).toHaveCount(0);
    await w.getByRole("button", { name: "‹ 题库与记录", exact: true }).click();
    await expect(
      w.locator(".library-section:visible > .workspace-cover"),
    ).toBeVisible();
    await wrongRow
      .getByRole("button", { name: "暂停复习", exact: true })
      .click();
    await wrongRow
      .getByRole("button", { name: "恢复复习", exact: true })
      .click();
    await expect(
      wrongRow.getByRole("button", { name: "已加入复习", exact: true }),
    ).toBeDisabled();
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, backup);
    await openSettings(w, "数据与备份");
    await w
      .getByRole("button", { name: "导出资料库备份", exact: true })
      .click();
    await expect(w.locator(".settings-feedback")).toContainText("备份已导出");
    await closeSettings(w);
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, backup);
    await openSettings(w, "数据与备份");
    await w.getByRole("button", { name: "从备份恢复", exact: true }).click();
    await w
      .getByRole("alertdialog", { name: "从备份恢复", exact: true })
      .getByRole("button", { name: "选择备份文件", exact: true })
      .click();
    await expect(w.locator(".settings-feedback")).toContainText(
      "已打开恢复的资料库",
    );
    await closeSettings(w);
    const state = await w.evaluate(async () => ({
      overview: await window.study.reviewOverview(),
      questions: await window.study.questionList({}),
      history: await window.study.reviewHistory({}),
    }));
    assert.equal(state.overview.completed, 3);
    assert.equal(state.questions.length, 1);
    assert.equal(state.history.filter((e) => e.kind === "rate").length, 3);
    assert.deepEqual(errors, []);
    console.log(
      "V4 桌面：今日任务、知识点/客观题/简答复习、原文往返、草稿/重启、改判备份恢复、窄窗口通过",
    );
  } finally {
    await app?.close();
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
