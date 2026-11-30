const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { PDFDocument } = require("pdf-lib"),
  { Library } = require("../desktop/library.cjs"),
  { LearningStore } = require("../desktop/learning-store.cjs");
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "study-delete-ui-"));
  let app;
  try {
    const pdf = await PDFDocument.create();
    pdf.addPage().drawText("Momentum");
    const bytes = Buffer.from(await pdf.save());
    const lib = new Library(path.join(root, "libraries", "initial")),
      store = new LearningStore(() => lib);
    const doc = lib.addDocument({
      name: "待整理.pdf",
      course: "物理",
      source: bytes,
      pdf: bytes,
      pages: 1,
      converter: "test",
    });
    lib.addDocument({
      name: "保留资料.pdf",
      course: "物理",
      source: bytes,
      pdf: bytes,
      pages: 1,
      converter: "test",
    });
    const anchor = {
      page: 1,
      kind: "highlight",
      quote: "Momentum",
      points: [
        [20, 20],
        [100, 40],
      ],
    };
    lib.indexPage(doc.id, 1, [{ text: "Momentum", anchor }]);
    for (const kind of ["summary", "exercise"]) {
      const j = store.create(
        doc.id,
        kind,
        { start: 1, end: 1, count: 2, types: ["single"], extrapolate: false },
        { endpoint: "http://localhost", model: "test", reasoning: "default" },
      );
      store.finish(
        j.id,
        [0, 1].map((n) =>
          kind === "summary"
            ? {
                title: "知识点" + n,
                body: "**动量** $p=mv$",
                conditions: "经典",
                confusions: "",
                kind: "fact",
                sources: ["S1"],
              }
            : {
                type: "single",
                prompt: "测试题" + n,
                options: ["A", "B"],
                answer: "0",
                explanation: "解析",
                kind: "fact",
                sources: ["S1"],
                concepts: [],
              },
        ),
      );
    }
    lib.close();
    app = await electron.launch({
      executablePath: process.env.STUDY_TEST_EXE || require("electron"),
      args: [
        ...(process.env.STUDY_TEST_EXE ? [] : ["."]),
        "--user-data-dir=" + root,
      ],
      timeout: 60000,
    });
    const page = await app.firstWindow(),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.getByRole("button", { name: "全部资料", exact: true }).click();
    await page.getByRole("button", { name: /PDF 待整理/ }).click();
    await page.getByRole("button", { name: "知识点", exact: true }).click();
    await expect(
      page.locator(".knowledge-document .learning-card"),
    ).toHaveCount(2);
    await page
      .locator(".knowledge-document .learning-card")
      .first()
      .getByRole("button", { name: "删除", exact: true })
      .click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "取消", exact: true })
      .click();
    await expect(
      page.locator(".knowledge-document .learning-card"),
    ).toHaveCount(2);
    await page
      .locator(".knowledge-document .learning-card")
      .first()
      .getByRole("button", { name: "删除", exact: true })
      .click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "删除内容", exact: true })
      .click();
    await expect(
      page.locator(".knowledge-document .learning-card"),
    ).toHaveCount(1);
    await page.getByRole("button", { name: "练习", exact: true }).click();
    await page.getByRole("button", { name: "管理题目", exact: true }).click();
    await page
      .locator(".question-management")
      .getByLabel("选择当前列表全部条目")
      .check();
    await page
      .locator(".question-management")
      .getByRole("button", { name: "删除所选条目", exact: true })
      .click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "删除内容", exact: true })
      .click();
    await expect(
      page.locator(".question-management .learning-card"),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "‹ 全部资料", exact: true }).click();
    await page.getByLabel("选择 待整理.pdf").check();
    await page
      .getByRole("button", { name: "删除所选资料", exact: true })
      .click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "删除资料", exact: true })
      .click();
    await expect(page.locator(".document-row")).toHaveCount(1);
    await expect(
      page.getByRole("button", { name: /PDF 保留资料/ }),
    ).toBeVisible();
    assert.equal((await page.evaluate(() => window.study.list())).length, 1);
    assert.deepEqual(errors, []);
    console.log("Deletion desktop passed (synthetic documents only)");
  } finally {
    await app?.close();
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
