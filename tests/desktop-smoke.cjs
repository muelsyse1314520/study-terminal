const { openSettings, closeSettings } = require("./ui-settings.cjs");
/* Run with node tests/desktop-smoke.cjs after build and prepare:office. */
const { _electron: electron, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { PDFDocument } = require("pdf-lib");

(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "study-ui-"));
  const profile = path.join(root, "data"),
    file = path.join(root, "lesson.pptx"),
    copy = path.join(root, "test.studybackup");
  const office = path.resolve("vendor/office/program/soffice.com");
  execFileSync(
    office,
    [
      "-env:UserInstallation=" + pathToFileURL(path.join(root, "office")).href,
      "--headless",
      "--convert-to",
      "pptx",
      "--outdir",
      root,
      path.resolve("tests/lesson.fodp"),
    ],
    { windowsHide: true, timeout: 120000 },
  );
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("PDF import sample");
  const pdfFile = path.join(root, "chapter.pdf");
  await fs.writeFile(pdfFile, await pdf.save());
  let app;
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
    w.on("pageerror", console.error);
    await w.getByRole("button", { name: "全部资料", exact: true }).click();
    await w.getByRole("heading", { name: "全部资料" }).waitFor();
    return w;
  }
  async function choose(file) {
    await app.evaluate(({ dialog }, f) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] });
    }, file);
  }
  async function add(w, file) {
    await choose(file);
    await w.getByRole("button", { name: "＋ 导入课件" }).click();
    await w.getByRole("button", { name: "选择文件…" }).click();
    await expect(w.locator(".paper canvas")).toBeVisible({ timeout: 90000 });
  }
  try {
    let w = await launch();
    // The top row is an original embedded TrueType font, the bottom row the
    // same glyphs as vector outlines. Correct extraction alone cannot pass.
    await add(w, path.resolve("tests/embedded-glyphs.pdf"));
    await expect(w.locator(".textLayer")).toContainText("田口λ₁≥Σ²");
    await expect
      .poll(
        () =>
          w.locator(".paper canvas").evaluate((canvas) => {
            const width = 640,
              height = 320;
            const sample = document.createElement("canvas");
            sample.width = width;
            sample.height = height;
            const ctx = sample.getContext("2d");
            ctx.drawImage(canvas, 0, 0, width, height);
            const pixels = ctx.getImageData(0, 0, width, height).data;
            let error = 0,
              referenceInk = 0;
            for (let y = 0; y < height / 2; y++) {
              for (let x = 0; x < width; x++) {
                const i = (y * width + x) * 4;
                const reference = pixels[i + width * height * 2];
                error += Math.abs(pixels[i] - reference);
                referenceInk += 255 - reference;
              }
            }
            return referenceInk > 100000 ? error / referenceInk : 10;
          }),
        {
          message:
            "Embedded Chinese and math glyphs must match their drawn outlines",
        },
      )
      .toBeLessThan(0.12);
    await w.getByRole("button", { name: "跳至第 2 页" }).click();
    await expect(w.getByLabel("页码")).toHaveValue("2");
    await w.getByRole("button", { name: "‹ 全部资料" }).click();
    await add(w, pdfFile);
    await expect(w.locator(".textLayer")).toContainText("PDF import sample");
    await w.getByRole("button", { name: "‹ 全部资料" }).click();
    await add(w, file);
    await w.getByRole("button", { name: "下一页 ›" }).click();
    await expect(w.locator(".textLayer")).toContainText("Acceleration");
    await w.getByRole("button", { name: "框选", exact: true }).click();
    const r = await w.locator(".overlay").boundingBox();
    await w.mouse.move(r.x + 80, r.y + 80);
    await w.mouse.down();
    await w.mouse.move(r.x + 160, r.y + 130);
    await w.mouse.up();
    await w.getByLabel("笔记正文").fill("拐点和斜率");
    await expect(w.locator(".note-actions")).toContainText("已保存");
    await w.getByLabel("缩放").selectOption("1.5");
    await w.getByRole("button", { name: "旋转 ↻" }).click();
    await expect(w.locator(".overlay rect")).toHaveCount(1);
    await w.getByRole("button", { name: "‹ 全部资料" }).click();
    await fs.rename(file, file + ".moved");
    await app.evaluate(({ dialog }, f) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: f });
    }, copy);
    await openSettings(w, "数据与备份");
    await w.getByRole("button", { name: "导出资料库备份" }).click();
    await expect(w.locator(".settings-feedback")).toContainText("备份已导出");
    await closeSettings(w);
    await app.close();
    app = null;
    w = await launch();
    await w.getByRole("button", { name: "继续阅读 →" }).click();
    await expect(w.getByLabel("页码")).toHaveValue("2");
    await expect(w.getByText("拐点和斜率", { exact: true })).toBeVisible();
    await w.getByRole("button", { name: "第 2 页 · 框选 ↗" }).click();
    await expect(w.getByLabel("笔记正文")).toHaveValue("拐点和斜率");
    await expect(w.locator(".textLayer")).toContainText("Acceleration");
    for (const tool of ["高亮", "下划线"]) {
      await w.getByRole("button", { name: tool, exact: true }).click();
      await w.locator(".textLayer").evaluate((layer) => {
        const label = Array.from(layer.querySelectorAll("span")).find(
          (s) =>
            s.textContent.includes("Acceleration") &&
            s.childNodes[0]?.nodeType === Node.TEXT_NODE,
        );
        if (!label) throw Error("测试课件缺少可选择的文本");
        const range = document.createRange();
        range.selectNodeContents(label);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        layer.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      });
      await expect(w.locator(".note.selected blockquote")).toContainText(
        "Acceleration",
      );
      await expect(w.locator(".note.selected .anchor")).toContainText(tool);
    }
    await w.getByRole("button", { name: "圈画", exact: true }).click();
    const overlay = w.locator(".overlay");
    await overlay.scrollIntoViewIfNeeded();
    const bounds = await overlay.boundingBox();
    const px = Math.max(70, bounds.x + 100),
      py = Math.max(220, bounds.y + 120);
    await w.mouse.move(px, py);
    await w.mouse.down();
    await w.mouse.move(px + 18, py + 24);
    await w.mouse.move(px + 40, py);
    await w.mouse.up();
    await expect(w.locator(".overlay g polyline")).toHaveCount(1);
    await w.getByRole("button", { name: "‹ 全部资料" }).click();
    await choose(copy);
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
    await expect(w.locator(".doc")).toHaveCount(3);
    console.log(
      "PASS: PDF/PPTX import, text selection, highlight, underline, box, freehand, zoom/rotation, resume, backup/restore",
    );
  } finally {
    if (app) await app.close();
    await fs.rm(root, {
      recursive: true,
      force: true,
      maxRetries: 6,
      retryDelay: 300,
    });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
