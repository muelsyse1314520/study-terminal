const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { PDFDocument } = require("pdf-lib"),
  { Library } = require("../desktop/library.cjs");
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "study-v5-ui-")),
    profile = path.join(root, "profile");
  const pdf = await PDFDocument.create();
  pdf.addPage([500, 400]).drawText("Momentum and force", { x: 30, y: 300 });
  const bytes = Buffer.from(await pdf.save());
  const lib = new Library(path.join(profile, "libraries", "initial"));
  const doc = lib.addDocument({
    name: "力学讲义.pdf",
    course: "物理",
    source: bytes,
    pdf: bytes,
    pages: 1,
    converter: "test",
  });
  lib.annotate(
    doc.id,
    {
      page: 1,
      kind: "highlight",
      quote: "Momentum",
      points: [
        [30, 280],
        [200, 320],
      ],
    },
    "**动量笔记** $p=mv$",
  );
  lib.close();
  let app, w;
  const errors = [];
  async function launch() {
    app = await electron.launch({
      executablePath: process.env.STUDY_TEST_EXE || require("electron"),
      args: [
        ...(process.env.STUDY_TEST_EXE ? [] : ["."]),
        "--user-data-dir=" + profile,
      ],
      timeout: 60000,
    });
    w = await app.firstWindow();
    w.on("pageerror", (e) => errors.push(e.message));
    await w.getByRole("button", { name: "设置", exact: true }).waitFor();
  }
  async function shot(name) {
    await fs.mkdir("test-results", { recursive: true });
    await w.screenshot({ path: "test-results/" + name });
  }
  try {
    await launch();
    await w.getByRole("button", { name: "设置", exact: true }).click();
    await w.getByRole("button", { name: "外观与阅读", exact: true }).click();
    await w.getByLabel("主题").selectOption("dark");
    await expect(w.locator("html")).toHaveAttribute("data-theme", "dark");
    await w.getByLabel("场景").selectOption("focus");
    await w.getByRole("button", { name: "关闭设置", exact: true }).click();
    await w.getByRole("button", { name: "退出专注", exact: true }).click();
    await w.getByRole("button", { name: "全部资料", exact: true }).click();
    await w.getByLabel("选择 力学讲义.pdf").check();
    await w.getByRole("button", { name: "整理所选", exact: true }).click();
    await w.getByLabel("添加标签").fill("重点，考试");
    await w.getByRole("button", { name: "应用整理", exact: true }).click();
    await w
      .getByRole("button", { name: "收藏 力学讲义.pdf", exact: true })
      .click();
    await w.getByLabel("标签筛选").selectOption("重点");
    await w.getByRole("button", { name: "保存筛选", exact: true }).click();
    await w.getByLabel("筛选名称").fill("物理重点");
    await w.getByRole("button", { name: "保存此筛选", exact: true }).click();
    await shot("v5-library-dark.png");
    await w.keyboard.press("Control+k");
    await w.getByLabel("搜索全部学习内容").fill("动量笔记");
    await w.getByRole("button", { name: /笔记 · 第 1 页/ }).click();
    await expect(w.locator(".search-preview .katex")).toBeVisible();
    await w.getByRole("button", { name: "打开来源", exact: true }).click();
    await expect(w.locator(".paper canvas")).toBeVisible();
    await expect(w.locator(".note.selected textarea")).toHaveValue(
      "**动量笔记** $p=mv$",
    );
    // Use a temporary source highlight rather than a persisted note: closing
    // settings must not trigger the reader's global clear-location shortcut.
    await w.keyboard.press("Control+k");
    await w.getByLabel("搜索全部学习内容").fill("Momentum and force");
    await w.locator(".search-results").getByRole("button").first().click();
    await w.getByRole("button", { name: "打开来源", exact: true }).click();
    await expect(w.locator(".overlay rect")).toHaveCount(2);
    const marks = await w.locator(".overlay rect").count();
    await w.getByRole("button", { name: "设置", exact: true }).click();
    await w.keyboard.press("Escape");
    assert.equal(await w.locator(".overlay rect").count(), marks);
    await w.getByRole("button", { name: "‹ 全部资料", exact: true }).click();
    await w.getByRole("button", { name: "设置", exact: true }).click();
    await w.getByRole("button", { name: "外观与阅读", exact: true }).click();
    await w.getByLabel("主题").selectOption("light");
    const background = path.join(root, "background.png");
    const backgroundBytes = await app.evaluate(
      ({ nativeImage, dialog }, file) => {
        const pixels = Buffer.alloc(4 * 4 * 4, 255);
        for (let i = 0; i < pixels.length; i += 4) {
          pixels[i] = 110;
          pixels[i + 1] = 160;
          pixels[i + 2] = 80;
        }
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [file],
        });
        return nativeImage
          .createFromBitmap(pixels, { width: 4, height: 4 })
          .toPNG()
          .toString("base64");
      },
      background,
    );
    await fs.writeFile(background, Buffer.from(backgroundBytes, "base64"));
    await w.getByLabel("页面封面", { exact: true }).selectOption("image");
    await w.getByRole("button", { name: "选择本地封面图片" }).click();
    await expect
      .poll(() =>
        w.evaluate(
          async () => (await window.study.appearanceGet()).imageData.length,
        ),
      )
      .toBeGreaterThan(40);
    await fs.rename(background, background + ".moved");
    const bgSaved = await w.evaluate(() => window.study.appearanceGet());
    await w.getByLabel("正文字号", { exact: false }).fill("20");
    await expect
      .poll(() =>
        w.evaluate(async () => (await window.study.appearanceGet()).fontSize),
      )
      .toBe(20);
    await shot("v5-settings.png");
    await w.getByRole("button", { name: "关闭设置", exact: true }).click();
    await app.close();
    await launch();
    await expect(w.locator("html")).toHaveAttribute("data-theme", "light");
    assert.equal(
      (await w.evaluate(() => window.study.appearanceGet())).imageData,
      bgSaved.imageData,
    );
    await w.keyboard.press("Control+k");
    await w.getByLabel("搜索全部学习内容").fill("动量笔记");
    await w.locator(".search-results").getByRole("button").first().click();
    assert.equal(
      await w
        .locator(".search-preview .answer")
        .evaluate((el) => getComputedStyle(el).fontSize),
      "20px",
    );
    await w.keyboard.press("Escape");
    await w.getByRole("button", { name: "全部资料", exact: true }).click();
    await expect(
      w.getByRole("button", { name: "取消收藏 力学讲义.pdf", exact: true }),
    ).toBeVisible();
    await expect(
      w.getByRole("button", { name: "物理重点", exact: true }),
    ).toBeVisible();
    await w.getByRole("button", { name: "设置", exact: true }).click();
    await w.getByRole("button", { name: "数据与备份", exact: true }).click();
    const backup = path.join(root, "v5.studybackup");
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, backup);
    await w
      .getByRole("button", { name: "导出资料库备份", exact: true })
      .click();
    await expect(w.locator(".settings-feedback")).toContainText("备份已导出");
    await w.getByRole("button", { name: "从备份恢复", exact: true }).click();
    await w
      .getByRole("alertdialog", { name: "从备份恢复", exact: true })
      .getByRole("button", { name: "选择备份文件", exact: true })
      .click();
    await expect(w.locator(".settings-feedback")).toContainText(
      "已打开恢复的资料库",
    );
    await w.getByRole("button", { name: "关闭设置", exact: true }).click();
    await expect(
      w.getByRole("button", { name: "取消收藏 力学讲义.pdf", exact: true }),
    ).toBeVisible();
    await expect(
      w.getByRole("button", { name: "物理重点", exact: true }),
    ).toBeVisible();
    await w.setViewportSize({ width: 880, height: 620 });
    await shot("v5-narrow.png");
    assert.equal(
      await w.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    assert.deepEqual(errors, []);
    console.log("V5 workbench desktop passed");
  } finally {
    await app?.close();
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
