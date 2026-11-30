const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "study-updates-"));
  let app;
  try {
    app = await electron.launch({
      executablePath: process.env.STUDY_TEST_EXE || require("electron"),
      cwd: process.env.STUDY_TEST_EXE
        ? path.dirname(process.env.STUDY_TEST_EXE)
        : undefined,
      args: [
        ...(process.env.STUDY_TEST_EXE ? [] : ["."]),
        "--user-data-dir=" + root,
      ],
      timeout: 60000,
    });
    const page = await app.firstWindow();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await app.evaluate(async ({ app, net }) => {
      const { createRequire } = process.getBuiltinModule("node:module");
      const req = createRequire(app.getAppPath() + "/package.json");
      const updater = req("electron-updater").autoUpdater;
      globalThis.updateCalls = {
        checks: 0,
        downloads: 0,
        installs: 0,
        installRequests: 0,
      };
      const proto = req("./desktop/updater.cjs").UpdateService.prototype,
        install = proto.install;
      proto.install = function (...args) {
        globalThis.updateCalls.installRequests++;
        return install.apply(this, args);
      };
      net.fetch = async () => {
        globalThis.updateCalls.checks++;
        return new Response(
          JSON.stringify({
            tag_name: "v99.0.0",
            prerelease: false,
            draft: false,
            published_at: "2026-11-27",
            body: "## 中文更新\n\n**知识点** 与公式 $E=mc^2$\n\n<script>alert(1)</script>\n\n![远程图片](https://invalid.example/x.png)",
            assets: [
              { name: "latest.yml" },
              { name: "Study-Terminal-99.0.0-Windows-x64.exe" },
            ],
          }),
        );
      };
      updater.checkForUpdates = async () => ({
        isUpdateAvailable: true,
        updateInfo: {
          version: "99.0.0",
          files: [
            {
              url: "Study-Terminal-99.0.0-Windows-x64.exe",
              sha512:
                "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==",
            },
          ],
        },
        cancellationToken: {
          cancel() {
            this.cancelled = true;
          },
        },
      });
      updater.downloadUpdate = async (token) => {
        globalThis.updateCalls.downloads++;
        updater.emit("download-progress", {
          percent: 45,
          total: 100,
          transferred: 45,
          bytesPerSecond: 20,
        });
        await new Promise((r) => setTimeout(r, 1800));
        if (token.cancelled) throw Error("cancelled");
        return ["mock-verified.exe"];
      };
      updater.quitAndInstall = () => {
        globalThis.updateCalls.installs++;
      };
    });
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "版本更新", exact: true }).click();
    await assert.rejects(
      () => page.evaluate(() => window.study.updateInstall(false)),
      /确认/,
    );
    await expect(
      page.getByText("当前版本 · v" + require("../package.json").version),
    ).toBeVisible();
    assert.equal(await app.evaluate(() => globalThis.updateCalls.checks), 0);
    await page.getByRole("button", { name: "检查更新", exact: true }).click();
    await expect(page.locator(".update-notes strong")).toHaveText("知识点");
    await expect(page.locator(".update-notes .katex")).toBeVisible();
    await expect(page.locator(".update-notes img")).toHaveCount(0);
    assert.equal(await app.evaluate(() => globalThis.updateCalls.downloads), 0);
    if (process.env.STUDY_TEST_EXE) {
      await page.getByRole("button", { name: "下载更新", exact: true }).click();
      await expect(page.getByLabel("更新下载进度")).toBeVisible();
      await page.getByRole("button", { name: "取消下载", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "下载更新", exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: "下载更新", exact: true }).click();
      await page.getByRole("button", { name: "关闭设置", exact: true }).click();
      await expect
        .poll(() =>
          page.evaluate(async () => (await window.study.updateStatus()).phase),
        )
        .toBe("downloaded");
      await page.getByRole("button", { name: "设置", exact: true }).click();
      await page.getByRole("button", { name: "版本更新", exact: true }).click();
      await page
        .getByRole("button", { name: "重启并安装", exact: true })
        .click();
      await expect(
        page.getByRole("alertdialog", { name: "安装更新", exact: true }),
      ).toBeVisible();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "取消", exact: true })
        .click();
      assert.equal(
        await app.evaluate(() => globalThis.updateCalls.installs),
        0,
      );
      assert.equal(
        await app.evaluate(() => globalThis.updateCalls.installRequests),
        0,
      );
    } else
      await expect(
        page.getByRole("button", { name: "下载更新", exact: true }),
      ).toBeDisabled();
    await fs.mkdir("test-results", { recursive: true });
    await page.screenshot({ path: "test-results/v5-updates.png" });
    assert.deepEqual(errors, []);
    console.log(
      "Update desktop passed (mock GitHub and download; no installer executed)",
    );
  } catch (error) {
    // Preserve the original failure if Windows subsequently holds a profile file.
    console.error("Update scenario failed:", error);
    throw error;
  } finally {
    await app?.close();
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
