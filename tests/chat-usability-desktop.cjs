const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  http = require("node:http"),
  assert = require("node:assert/strict");
const { PDFDocument } = require("pdf-lib");
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "study-composer-")),
    profile = path.join(root, "profile"),
    file = path.join(root, "lesson.pdf");
  let app,
    w,
    offline = false,
    delay = false,
    dropEffort = false;
  const requests = [],
    pageErrors = [];
  const server = http.createServer(async (req, res) => {
    if (req.method === "GET") {
      res.writeHead(offline ? 503 : 200, {
        "Content-Type": "application/json",
      });
      res.end(
        JSON.stringify({
          data: [
            { id: "alpha", effort: { supported_levels: ["low", "high"] } },
            dropEffort
              ? { id: "beta" }
              : { id: "beta", effort: { supported_levels: ["low"] } },
          ],
        }),
      );
      return;
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const data = JSON.parse(Buffer.concat(chunks).toString());
    requests.push(data);
    if (delay) return;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content:
                "**课件依据** [S1]\n\n- 行内公式 \\(G=HF+N\\) 与 $h^2$\n\n\\[G=H\\cdot F+N\\]\n\n|符号|含义|\n|---|---|\n|H|频率响应|\n\n```text\n\\(literal\\)\n```\n\n    \\(indent\\)\n\n<script>alert(1)</script>\n\n" +
                Array.from(
                  { length: 65 },
                  (_, i) =>
                    "说明 " +
                    (i + 1) +
                    "：这一段用于验证长回答时输入区保持可见。",
                ).join("\n"),
            },
          },
        ],
      }),
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const endpoint = "http://127.0.0.1:" + server.address().port + "/v1";
  const pdf = await PDFDocument.create(),
    page = pdf.addPage([600, 500]);
  page.drawText("First selection: velocity and acceleration.", {
    x: 30,
    y: 420,
    size: 16,
  });
  page.drawText("Second selection: force and energy.", {
    x: 30,
    y: 350,
    size: 16,
  });
  await fs.writeFile(file, await pdf.save());
  async function select(w, index = 0) {
    await expect(w.locator(".paper")).toHaveAttribute("data-ready", "true");
    await w.locator(".textLayer").evaluate((el, index) => {
      const node = [...el.querySelectorAll("span")].filter((s) =>
        s.textContent.trim(),
      )[index];
      const r = document.createRange();
      r.selectNodeContents(node);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    }, index);
  }
  async function bounds(w) {
    const pane = await w.locator(".ai-panel").boundingBox(),
      input = await w.locator(".chat-composer").boundingBox();
    assert.ok(
      input.y >= pane.y && input.y + input.height <= pane.y + pane.height + 1,
      "composer stays inside sidebar: " + JSON.stringify({ pane, input }),
    );
    assert.ok(
      pane.y + pane.height <= (await w.evaluate(() => innerHeight)) + 1,
      "sidebar stays in viewport",
    );
    return input;
  }
  async function viewport(width, height) {
    await w.setViewportSize({ width, height });
    await expect
      .poll(() => w.evaluate(() => [innerWidth, innerHeight]))
      .toEqual([width, height]);
  }
  async function inputSizing() {
    const handle = w.getByRole("separator", { name: "调整输入框高度" });
    // CI has a 1008x689 content area; cover both sides of the 720px rule.
    for (const height of [689, 720, 721, 779]) {
      await viewport(1008, height);
      await handle.press("Home");
      await expect(handle).toHaveAttribute("aria-valuenow", "64");
      await expect
        .poll(async () => (await w.getByLabel("你的问题").boundingBox()).height)
        .toBeCloseTo(64, 0);
      await handle.press("ArrowUp");
      await expect(handle).toHaveAttribute("aria-valuenow", "84");
      const expectedHeight = height <= 720 ? 64 : 84;
      await expect
        .poll(
          async () => (await w.getByLabel("你的问题").boundingBox()).height,
          { message: `${height}px 视口：输入高度应为 ${expectedHeight}px` },
        )
        .toBeCloseTo(expectedHeight, 0);
      await handle.press("ArrowDown");
      await expect(handle).toHaveAttribute("aria-valuenow", "64");
      await expect
        .poll(async () => (await w.getByLabel("你的问题").boundingBox()).height)
        .toBeCloseTo(64, 0);
      console.log(
        `Input resize passed: viewport 1008x${height}, rendered ${expectedHeight}px`,
      );
    }
    await viewport(1008, 689);
  }
  try {
    app = await electron.launch({
      cwd: process.env.STUDY_TEST_EXE
        ? path.dirname(process.env.STUDY_TEST_EXE)
        : undefined,
      args: [
        ...(process.env.STUDY_TEST_EXE ? [] : ["."]),
        "--force-device-scale-factor=1",
        "--user-data-dir=" + profile,
      ],
      executablePath: process.env.STUDY_TEST_EXE || require("electron"),
      timeout: 60000,
    });
    w = await app.firstWindow();
    w.on("pageerror", (e) => {
      pageErrors.push(e.message);
      console.error("PAGE ERROR", e.message);
    });
    // Align the native surface before emulating sizes. Keeping the default
    // 1332x853 surface while emulating repeated small resizes can stall Chromium
    // captureScreenshot in the packaged app, although DOM input still works.
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win.isMinimized()) win.restore();
      if (win.isMaximized()) win.unmaximize();
      win.setContentSize(1008, 689);
      win.show();
      win.focus();
    });
    await viewport(1008, 689);
    await w.bringToFront();
    await w.getByRole("button", { name: "全部资料", exact: true }).click();
    await w.getByRole("heading", { name: "全部资料" }).waitFor();
    // Fail at the actual IPC boundary, before waiting for a reader that cannot open.
    await w.evaluate(() => window.study.list());
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, file);
    await w.getByRole("button", { name: "＋ 导入课件" }).click();
    await w.getByRole("button", { name: "选择文件…" }).click();
    await expect(w.locator(".paper")).toBeVisible();
    await w.getByRole("button", { name: "AI 问答", exact: true }).click();
    await expect(w.getByLabel("你的问题")).toBeVisible();
    await expect(
      w
        .locator(".ai-panel")
        .getByRole("button", { name: "模型设置", exact: true }),
    ).toHaveCount(0);
    await expect(w.getByLabel("API Key", { exact: true })).toHaveCount(0);
    await w.evaluate(
      (endpoint) =>
        window.study.modelSave({
          baseURL: endpoint,
          model: "alpha",
          key: "synthetic-key",
          clearKey: false,
          reasoning: "default",
        }),
      endpoint,
    );
    await w.getByRole("button", { name: "刷新可用模型" }).click();
    await w.getByLabel("你的问题").fill("无选区自由提问");
    await expect(
      w.getByRole("button", { name: "发送 ↑", exact: true }),
    ).toBeEnabled();
    await w.getByRole("button", { name: "发送 ↑", exact: true }).click();
    await expect(w.locator(".answer strong")).toContainText("课件依据");
    await expect(w.locator(".answer .katex").first()).toBeVisible();
    assert.ok(!JSON.stringify(requests.at(-1)).includes("First selection"));
    await expect(w.locator(".send-preview")).toHaveCount(0);
    await expect(w.locator(".answer ul")).toBeVisible();
    await expect(w.locator(".answer table")).toBeVisible();
    await expect(w.locator(".answer pre").first()).toContainText(
      "\\(literal\\)",
    );
    await expect(w.locator(".answer pre").nth(1)).toContainText("\\(indent\\)");
    await expect(w.locator(".answer script,.answer img")).toHaveCount(0);
    await w.getByLabel("问答模型").selectOption("beta");
    await w.getByLabel("问答推理等级").selectOption("low");
    await w.getByLabel("你的问题").fill("检查模型列表变化");
    dropEffort = true;
    await w.getByRole("button", { name: "刷新可用模型" }).click();
    await expect(w.locator(".model-warning")).toContainText("重新选择");
    await expect(w.getByLabel("问答推理等级")).toHaveValue("low");
    await expect(
      w.getByRole("button", { name: "发送 ↑", exact: true }),
    ).toBeDisabled();
    await w.getByLabel("问答推理等级").selectOption("default");
    dropEffort = false;
    await w.getByRole("button", { name: "刷新可用模型" }).click();
    await expect(w.getByLabel("问答推理等级")).toBeEnabled();
    const count = requests.length;
    await w.getByLabel("发送范围").selectOption("page");
    await w.getByLabel("你的问题").fill("解释当前页");
    await w.getByLabel("你的问题").press("Control+Enter");
    await expect.poll(() => requests.length).toBe(count + 1);
    await expect(
      w
        .locator(".answer")
        .last()
        .getByRole("button", { name: "[S1] 第 1 页", exact: true }),
    ).toBeVisible();
    assert.ok(JSON.stringify(requests.at(-1)).includes("First selection"));
    await w.getByRole("button", { name: "新会话", exact: true }).click();
    await w.getByLabel("历史会话").selectOption({ index: 1 });
    await expect(w.getByLabel("发送范围")).toHaveValue("page");
    await w.getByLabel("你的问题").fill("切换选区保留草稿");
    await select(w);
    await expect(w.getByLabel("你的问题")).toHaveValue("切换选区保留草稿");
    const split = w.getByRole("separator", { name: "调整阅读区与侧栏宽度" });
    await split.hover();
    const before = await w.locator(".ai-container").boundingBox(),
      box = await split.boundingBox();
    await w.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await w.mouse.down();
    try {
      await w.mouse.move(box.x - 100, box.y + box.height / 2, { steps: 8 });
      // Do not release pointer capture before the renderer processes the drag.
      await expect
        .poll(
          async () => (await w.locator(".ai-container").boundingBox()).width,
          {
            message: `拖动侧栏后宽度应增加超过 60px，初始宽度 ${before.width}`,
          },
        )
        .toBeGreaterThan(before.width + 60);
    } finally {
      await w.mouse.up();
    }
    await expect
      .poll(
        async () => (await w.locator(".ai-container").boundingBox()).width,
        { message: "松开鼠标后应保留拖动所得宽度" },
      )
      .toBeGreaterThan(before.width + 60);
    await inputSizing();
    await w.getByRole("button", { name: "框图提问", exact: true }).click();
    await expect(w.locator(".paper")).toHaveAttribute("data-ready", "true");
    const overlay = await w.locator(".overlay").boundingBox();
    await w.mouse.move(overlay.x + 20, overlay.y + 30);
    await w.mouse.down();
    await w.mouse.move(overlay.x + 160, overlay.y + 100);
    await w.mouse.up();
    await expect(w.locator(".source-card")).toContainText("图表选区");
    await w.getByLabel("你的问题").fill("未经读图测试直接发图");
    await w.getByRole("button", { name: "发送 ↑", exact: true }).click();
    await expect(w.locator(".answer")).toContainText("课件依据");
    assert.ok(Array.isArray(requests.at(-1).messages.at(-1).content));
    await fs.mkdir("test-results", { recursive: true });
    await w.locator(".chat-messages").evaluate((el) => (el.scrollTop = 0));
    await w.screenshot({ path: "test-results/v0.2.3-formulas.png" });
    // Keep viewport control consistent; native bounds cannot override emulation.
    await viewport(864, 541);
    await w.getByRole("separator", { name: "调整输入框高度" }).focus();
    await w.getByRole("separator", { name: "调整输入框高度" }).press("End");
    await w.locator(".source-card summary").click();
    offline = true;
    await w.getByRole("button", { name: "刷新可用模型" }).click();
    await expect(w.locator(".model-warning")).toContainText("503");
    delay = true;
    await w.getByLabel("你的问题").fill("小窗口取消请求");
    await w.getByRole("button", { name: "发送 ↑", exact: true }).click();
    await expect(w.getByRole("button", { name: "停止生成" })).toBeInViewport();
    await bounds(w);
    await w.getByRole("button", { name: "停止生成" }).click();
    await expect(w.locator(".composer-error")).toContainText("已取消");
    delay = false;
    // Searching a previous conversation while another request is running must
    // cancel the old request, focus the matched turn and leave the composer usable.
    delay = true;
    await w.getByLabel("你的问题").fill("搜索跳转期间的请求");
    await w.getByRole("button", { name: "发送 ↑", exact: true }).click();
    await expect(w.getByRole("button", { name: "停止生成" })).toBeVisible();
    const match = await w.evaluate(
      async () =>
        (await window.study.workspaceSearch("无选区自由提问", "chat"))[0],
    );
    await w.keyboard.press("Control+k");
    await w.getByLabel("搜索全部学习内容").fill("无选区自由提问");
    await w.locator(".search-results").getByRole("button").first().click();
    await w.getByRole("button", { name: "打开来源", exact: true }).click();
    await expect(w.locator("#turn-" + match.id)).toBeFocused();
    await w.getByLabel("你的问题").fill("跳转后继续提问");
    await expect(
      w.getByRole("button", { name: "发送 ↑", exact: true }),
    ).toBeEnabled();
    delay = false;
    await w.getByRole("button", { name: "发送 ↑", exact: true }).click();
    await expect(w.getByRole("button", { name: "停止生成" })).toHaveCount(0);
    await w.keyboard.press("Control+k");
    await w.getByLabel("搜索全部学习内容").fill("无选区自由提问");
    await w.locator(".search-results").getByRole("button").first().click();
    await w.getByRole("button", { name: "打开来源", exact: true }).click();
    await expect(w.locator("#turn-" + match.id)).toBeFocused();
    await expect(
      w.locator("#turn-" + match.id).locator(".question"),
    ).toBeInViewport();
    await bounds(w);
    await expect(
      w.getByRole("button", { name: "发送 ↑", exact: true }),
    ).toBeInViewport();
    await fs.mkdir("test-results", { recursive: true });
    await w.screenshot({ path: "test-results/v0.2.3-chat.png" });
    assert.deepEqual(pageErrors, []);
    console.log(
      "PASS: free chat, current page without selection, direct image without probe, Markdown/math/citations, resize and small window",
    );
  } catch (e) {
    if (w) {
      try {
        console.error(
          "CHAT LAYOUT",
          await w.evaluate(() => {
            const rect = (selector) =>
              document
                .querySelector(selector)
                ?.getBoundingClientRect()
                .toJSON();
            const split = document.querySelector(".resize-x");
            return {
              viewport: [innerWidth, innerHeight],
              screen: [screen.width, screen.height],
              dpr: devicePixelRatio,
              focused: document.hasFocus(),
              pane: rect(".ai-container"),
              separator: rect(".resize-x"),
              input: rect(".chat-composer textarea"),
              inputValue: document
                .querySelector(".resize-y")
                ?.getAttribute("aria-valuenow"),
              inputMaxHeight: document.querySelector(".chat-composer textarea")
                ? getComputedStyle(
                    document.querySelector(".chat-composer textarea"),
                  ).maxHeight
                : null,
              compact: matchMedia("(max-height: 720px)").matches,
              value: split?.getAttribute("aria-valuenow"),
              max: split?.getAttribute("aria-valuemax"),
            };
          }),
        );
        console.error((await w.locator("body").innerText()).slice(0, 3500));
        await fs.mkdir("test-results", { recursive: true });
        await w.screenshot({
          path: "test-results/composer-error.png",
          timeout: 15000,
        });
      } catch (diagnosticError) {
        console.error("Chat diagnostics failed:", diagnosticError.message);
      }
    }
    throw e;
  } finally {
    if (app) await app.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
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
