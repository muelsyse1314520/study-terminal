const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { PDFDocument } = require("pdf-lib");
const { Library } = require("../desktop/library.cjs");

async function stable(w, name, fit = true) {
  // Wait for the requested viewport to finish rendering, not a fixed delay.
  // Packaging can keep the CPU busy long enough to delay ResizeObserver work.
  await expect
    .poll(
      () =>
        w.evaluate(() => {
          const area = document.querySelector(".paper-scroll"),
            sheet = document.querySelector(".paper");
          const css = getComputedStyle(area);
          const available = Math.max(
            1,
            Math.floor(
              area.clientWidth -
                parseFloat(css.paddingLeft) -
                parseFloat(css.paddingRight) -
                2,
            ),
          );
          const zoom = Number(
            document.querySelector('select[aria-label="缩放"]').value,
          );
          return (
            sheet.dataset.ready === "true" &&
            Math.abs(sheet.getBoundingClientRect().width - available * zoom) < 2
          );
        }),
      {
        timeout: 20000,
        message: name + ": requested page has not finished rendering",
      },
    )
    .toBe(true);
  const result = await w.evaluate(async () => {
    const area = document.querySelector(".paper-scroll"),
      sheet = document.querySelector(".paper");
    let swaps = 0;
    const sizes = new Set();
    const observer = new MutationObserver((records) => {
      for (const r of records)
        swaps += [...r.addedNodes].filter(
          (n) => n.nodeName === "CANVAS",
        ).length;
    });
    observer.observe(sheet, { childList: true, subtree: true });
    for (let sample = 0; sample < 30; sample++) {
      sizes.add(
        JSON.stringify([
          area.clientWidth,
          area.clientHeight,
          sheet.offsetWidth,
          sheet.offsetHeight,
        ]),
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    observer.disconnect();
    return {
      swaps,
      sizes: [...sizes],
      horizontalOverflow: area.scrollWidth - area.clientWidth,
    };
  });
  assert.equal(
    result.swaps,
    0,
    name + ": unexpected page redraws: " + JSON.stringify(result),
  );
  assert.equal(result.sizes.length, 1, name + ": page size kept changing");
  if (fit)
    assert.ok(result.horizontalOverflow <= 1, name + ": fit width overflowed");
  await expect(w.locator(".paper")).toHaveAttribute("data-ready", "true");
  console.log(name + ": stable");
}

(async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "study-reader-stability-"),
  );
  let app;
  try {
    const pdf = await PDFDocument.create();
    for (const size of [
      [960, 540],
      [540, 960],
    ]) {
      pdf.addPage(size).drawText("Stable reading layout", {
        x: 50,
        y: size[1] - 80,
        size: 24,
      });
    }
    const bytes = Buffer.from(await pdf.save());
    const lib = new Library(path.join(root, "libraries", "initial"));
    lib.addDocument({
      name: "Wide.pdf",
      course: "",
      source: bytes,
      pdf: bytes,
      pages: 2,
      converter: "test",
    });
    lib.close();
    await fs.writeFile(
      path.join(root, "appearance.json"),
      JSON.stringify({ value: { background: "gradient" }, image: "" }),
    );
    app = await electron.launch({
      executablePath: process.env.STUDY_TEST_EXE || require("electron"),
      args: [
        ...(process.env.STUDY_TEST_EXE ? [] : ["."]),
        "--user-data-dir=" + root,
      ],
      timeout: 60000,
    });
    const w = await app.firstWindow(),
      errors = [];
    w.on("pageerror", (e) => errors.push(e.message));
    await w.getByRole("button", { name: "全部资料", exact: true }).click();
    await expect(
      w.locator(".library-section:visible > .workspace-cover"),
    ).toBeVisible();
    await w.getByRole("button", { name: /PDF Wide/ }).click();
    await expect(w.locator(".workspace-cover:visible")).toHaveCount(0);
    await w.setViewportSize({ width: 1600, height: 900 });
    const divider = w.getByRole("separator", { name: "调整阅读区与侧栏宽度" });
    const before = Number(await divider.getAttribute("aria-valuenow"));
    const handle = await divider.boundingBox();
    await w.mouse.move(handle.x + handle.width / 2, handle.y + 80);
    await w.mouse.down();
    await w.mouse.move(handle.x - 110, handle.y + 80, { steps: 12 });
    await w.mouse.up();
    assert.ok(
      Number(await divider.getAttribute("aria-valuenow")) > before + 80,
    );
    await stable(w, "Dragged notes panel");
    await expect(w.locator(".paper")).toHaveAttribute("data-ready", "true");
    // Put the viewport between the page heights with and without a scrollbar.
    // Old auto overflow alternates between both widths forever at this threshold.
    const height = await w.locator(".paper-scroll").evaluate((el) => {
      const css = getComputedStyle(el);
      const x = parseFloat(css.paddingLeft) + parseFloat(css.paddingRight);
      const y = parseFloat(css.paddingTop) + parseFloat(css.paddingBottom);
      return Math.round(
        innerHeight -
          el.offsetHeight +
          ((el.offsetWidth - x - 2) * 540) / 960 +
          y -
          5,
      );
    });
    await w.setViewportSize({ width: 1600, height });
    await stable(w, "Scrollbar threshold");
    for (const size of [
      { width: 1280, height: 720 },
      { width: 1800, height: 780 },
      { width: 880, height: 620 },
    ]) {
      await w.setViewportSize(size);
      await stable(w, "Window " + size.width + "x" + size.height);
    }
    await w.setViewportSize({ width: 1600, height: 900 });
    await w.getByLabel("缩放", { exact: true }).selectOption("1.5");
    await stable(w, "Zoom 150%", false);
    await w.getByLabel("缩放", { exact: true }).selectOption("1");
    await w.getByRole("button", { name: "旋转 ↻", exact: true }).click();
    await stable(w, "Rotated page");
    await w.getByRole("button", { name: /^笔记 0$/ }).click();
    await stable(w, "Hidden notes");
    await w.getByRole("button", { name: /^笔记 0$/ }).click();
    await stable(w, "Reopened notes");
    await w.getByRole("button", { name: "下一页 ›", exact: true }).click();
    await stable(w, "Next page");
    await w.getByRole("button", { name: "‹ 全部资料", exact: true }).click();
    await w.getByRole("button", { name: /PDF Wide/ }).click();
    await stable(w, "Reopened reader");
    await fs.mkdir("test-results", { recursive: true });
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win.isMinimized()) win.restore();
      if (!win.isVisible()) win.show();
    });
    await w.bringToFront();
    await w.screenshot({
      path: "test-results/v5-reader-stable.png",
      timeout: 15000,
    });
    assert.deepEqual(errors, []);
    console.log("Reader stability checks passed");
  } finally {
    await app?.close();
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
