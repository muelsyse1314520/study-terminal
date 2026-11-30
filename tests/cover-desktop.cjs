const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "study-cover-"));
  let app, w;
  const errors = [];
  async function launch() {
    app = await electron.launch({
      executablePath: process.env.STUDY_TEST_EXE || require("electron"),
      args: [
        ...(process.env.STUDY_TEST_EXE ? [] : ["."]),
        "--user-data-dir=" + root,
      ],
      timeout: 60000,
    });
    w = await app.firstWindow();
    w.on("pageerror", (e) => errors.push(e.message));
    await expect(
      w.getByRole("button", { name: "设置", exact: true }),
    ).toBeVisible();
  }
  try {
    await launch();
    await expect(
      w.locator(".library-section:visible > .workspace-cover"),
    ).toHaveCount(0);
    const bytes = await app.evaluate(({ nativeImage }) => {
      const width = 400,
        height = 100,
        pixels = Buffer.alloc(width * height * 4);
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          pixels[i] = 100 + Math.round((x / width) * 70);
          pixels[i + 1] = 150 + Math.round((y / height) * 45);
          pixels[i + 2] = 80 + Math.round((x / width) * 80);
          pixels[i + 3] = 255;
        }
      return nativeImage
        .createFromBitmap(pixels, { width, height })
        .toPNG()
        .toString("base64");
    });
    await app.close();
    app = null;
    // A pre-v0.5.2 settings file: no new fields, existing managed image retained.
    const image = "background-12345678-abcd-1234-abcd-123456789012.png";
    await fs.writeFile(path.join(root, image), Buffer.from(bytes, "base64"));
    await fs.writeFile(
      path.join(root, "appearance.json"),
      JSON.stringify({
        value: {
          background: "image",
          strength: 85,
          position: "top",
          blur: 2,
          theme: "light",
        },
        image,
      }),
    );
    await launch();
    const cover = w.locator(".library-section:visible > .workspace-cover");
    await expect(cover).toBeVisible();
    const original = await w.evaluate(() => window.study.appearanceGet());
    assert.equal(original.strength, 85);
    assert.equal(original.position, "top");
    await expect(w.locator(".workspace-background")).toHaveCount(0);
    const box = await cover.boundingBox();
    assert.ok(box.height >= 90 && box.height <= 180);
    const mainBox = await w
      .locator(".library-section:visible > .review-main")
      .boundingBox();
    assert.ok(mainBox.y >= box.y + box.height, "Cover must stay above content");
    for (const name of ["全部资料", "复习中心", "今日学习"]) {
      await w
        .getByRole("navigation", { name: "主导航" })
        .getByRole("button", { name, exact: true })
        .click();
      await expect(cover).toBeVisible();
    }
    await w.getByRole("button", { name: "专注", exact: true }).click();
    await expect(cover).toHaveCount(0);
    await w.getByRole("button", { name: "退出专注", exact: true }).click();
    await expect(cover).toBeVisible();
    await fs.mkdir("test-results", { recursive: true });
    await w.screenshot({ path: "test-results/v5-cover-light.png" });
    await w.getByRole("button", { name: "设置", exact: true }).click();
    const preview = w.locator(".cover-preview .workspace-cover > div");
    assert.equal(
      await preview.evaluate((el) => getComputedStyle(el).opacity),
      "0.85",
    );
    assert.equal(
      await preview.evaluate((el) => getComputedStyle(el).filter),
      "blur(2px)",
    );
    await w.getByLabel("页面封面", { exact: true }).selectOption("solid");
    await expect(w.getByText("封面细节", { exact: true })).toHaveCount(0);
    await expect
      .poll(() =>
        w.evaluate(async () => (await window.study.appearanceGet()).background),
      )
      .toBe("solid");
    assert.equal(
      (await w.evaluate(() => window.study.appearanceGet())).imageData,
      original.imageData,
    );
    await w.getByRole("button", { name: "关闭设置", exact: true }).click();
    await expect(cover).toHaveCount(0);
    await app.close();
    app = null;
    await launch();
    await expect(
      w.locator(".library-section:visible > .workspace-cover"),
    ).toHaveCount(0);
    await w.getByRole("button", { name: "设置", exact: true }).click();
    await w.getByLabel("页面封面", { exact: true }).selectOption("image");
    await w.getByLabel("主题", { exact: true }).selectOption("dark");
    await expect(w.locator("html")).toHaveAttribute("data-theme", "dark");
    await w.waitForTimeout(200); // Let the button color transition finish for screenshots.
    await w.screenshot({ path: "test-results/v5-cover-settings.png" });
    await w.getByRole("button", { name: "关闭设置", exact: true }).click();
    await expect(
      w.locator(".library-section:visible > .workspace-cover"),
    ).toBeVisible();
    assert.equal(
      (await w.evaluate(() => window.study.appearanceGet())).imageData,
      original.imageData,
    );
    await w.screenshot({ path: "test-results/v5-cover-dark.png" });
    await w.setViewportSize({ width: 880, height: 620 });
    assert.equal(
      await w.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await w.screenshot({ path: "test-results/v5-cover-narrow.png" });
    assert.deepEqual(errors, []);
    console.log("Optional cover and legacy preference checks passed");
  } finally {
    await app?.close();
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
