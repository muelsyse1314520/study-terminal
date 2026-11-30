const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { PDFDocument } = require("pdf-lib"),
  { Library } = require("../desktop/library.cjs");
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "study-navigation-"));
  let app;
  try {
    const pdf = await PDFDocument.create();
    pdf.addPage().drawText("Motion");
    const bytes = Buffer.from(await pdf.save());
    const lib = new Library(path.join(root, "libraries", "initial"));
    for (const course of ["物理", "数学"])
      lib.addDocument({
        name: course + "讲义.pdf",
        course,
        source: bytes,
        pdf: bytes,
        pages: 1,
        converter: "test",
      });
    lib.close();
    app = await electron.launch({
      executablePath: process.env.STUDY_TEST_EXE || require("electron"),
      args: [
        ...(process.env.STUDY_TEST_EXE ? [] : ["."]),
        "--user-data-dir=" + root,
      ],
      timeout: 60000,
    });
    const w = await app.firstWindow(),
      errors = [],
      native = [];
    w.on("pageerror", (e) => errors.push(e.message));
    w.on("dialog", (d) => {
      native.push(d.type());
      void d.dismiss();
    });
    const nav = w.getByRole("navigation", { name: "主导航" });
    await nav.getByRole("button", { name: /^物理/ }).click();
    await expect(nav.locator(".chosen")).toHaveCount(1);
    await expect(
      nav.getByRole("button", { name: "资料库", exact: true }),
    ).toHaveCount(0);
    await expect(
      w.getByRole("heading", { name: "物理", exact: true }),
    ).toBeVisible();
    await expect(w.locator(".document-row")).toHaveCount(1);
    await nav.getByRole("button", { name: "今日学习", exact: true }).click();
    await expect(nav.locator(".chosen")).toHaveCount(1);
    await nav.getByRole("button", { name: /^数学/ }).click();
    await expect(
      w.getByRole("heading", { name: "数学", exact: true }),
    ).toBeVisible();
    await w.getByLabel("搜索课件").fill("没有匹配");
    await nav.getByRole("button", { name: "全部资料", exact: true }).click();
    await expect(w.locator(".document-row")).toHaveCount(2);
    await nav.getByRole("button", { name: /^物理/ }).click();
    await w.getByRole("button", { name: /PDF 物理讲义/ }).click();
    await w.getByRole("button", { name: "‹ 物理", exact: true }).click();
    await expect(
      w.getByRole("heading", { name: "物理", exact: true }),
    ).toBeVisible();
    const remove = w.getByRole("button", {
      name: "删除 物理讲义.pdf",
      exact: true,
    });
    await remove.click();
    const confirm = w.getByRole("alertdialog", {
      name: "删除资料",
      exact: true,
    });
    await expect(confirm).toBeVisible();
    await expect(
      confirm.getByRole("button", { name: "取消", exact: true }),
    ).toBeFocused();
    await expect(confirm).toContainText("物理讲义.pdf");
    await w.keyboard.press("Enter");
    await expect(confirm).toHaveCount(0);
    await expect(remove).toBeFocused();
    assert.equal((await w.evaluate(() => window.study.list())).length, 2);
    await remove.click();
    await fs.mkdir("test-results", { recursive: true });
    await w.screenshot({ path: "test-results/v5-confirm-light.png" });
    await w.keyboard.press("Escape");
    await expect(remove).toBeFocused();
    await w.getByRole("button", { name: "设置", exact: true }).click();
    await w.getByLabel("主题").selectOption("dark");
    await w.getByRole("button", { name: "数据与备份", exact: true }).click();
    await w.getByRole("button", { name: "从备份恢复", exact: true }).click();
    await expect(
      w.getByRole("alertdialog", { name: "从备份恢复", exact: true }),
    ).toBeVisible();
    await w.keyboard.press("Escape");
    await expect(w.locator(".settings-dialog")).toBeVisible();
    await expect(
      w.getByRole("button", { name: "从备份恢复", exact: true }),
    ).toBeFocused();
    await w.getByRole("button", { name: "关闭设置", exact: true }).click();
    await remove.click();
    await w.screenshot({ path: "test-results/v5-confirm-dark.png" });
    const bounds = await confirm.boundingBox();
    assert.ok(bounds.width < 650);
    await confirm
      .getByRole("button", { name: "删除资料", exact: true })
      .click();
    await expect(w.locator(".document-row")).toHaveCount(0);
    await nav.getByRole("button", { name: "全部资料", exact: true }).click();
    await expect(w.locator(".document-row")).toHaveCount(1);
    await expect(nav.locator("[aria-current=page]")).toHaveCount(1);
    await w.setViewportSize({ width: 880, height: 620 });
    await w.screenshot({ path: "test-results/v5-navigation.png" });
    assert.equal(
      await w.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    assert.deepEqual(native, []);
    assert.deepEqual(errors, []);
    console.log("Navigation and themed confirmations passed");
  } finally {
    await app?.close();
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
