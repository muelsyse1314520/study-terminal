const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  http = require("node:http"),
  assert = require("node:assert/strict");
const { PDFDocument } = require("pdf-lib");
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "study-agent-ui-")),
    profile = path.join(root, "profile"),
    file = path.join(root, "agent.pdf");
  let app, w;
  const requests = [],
    errors = [];
  const server = http.createServer(async (req, res) => {
    if (req.method === "GET") {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          data: [
            {
              id: "deepseek-flash",
              effort: { supported_levels: ["low", "high", "max"] },
            },
          ],
        }),
      );
      return;
    }
    let raw = "";
    for await (const c of req) raw += c;
    const r = JSON.parse(raw);
    requests.push(r);
    const input = JSON.parse(r.messages.at(-1).content),
      search = !!r.tools;
    const content = input.schema
      ? JSON.stringify({
          items: [
            {
              title: "网络动量补充",
              body: "动量 $p=mv$。 [S1]",
              kind: "extension",
              conditions: "经典力学",
              confusions: "动量与力不同",
              sources: ["S1"],
              webSources: ["W1"],
            },
          ],
        })
      : "**动量** $p=mv$，结合公开教学资料说明。";
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        model: "deepseek-flash",
        choices: [
          {
            finish_reason: "stop",
            message: {
              content,
              ...(search
                ? {
                    annotations: [
                      {
                        type: "url_citation",
                        url_citation: {
                          url: "https://example.org/physics",
                          title: "力学教学",
                        },
                      },
                    ],
                    server_tool_calls: [
                      {
                        calls: [
                          {
                            status: "completed",
                            sources: [
                              {
                                url: "https://example.org/physics",
                                title: "力学教学",
                                snippet: "动量定义",
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  }
                : {}),
            },
          },
        ],
        usage: {
          prompt_tokens: 30,
          completion_tokens: 20,
          completion_tokens_details: { reasoning_tokens: 10 },
        },
      }),
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const baseURL = "http://127.0.0.1:" + server.address().port + "/v1";
  const pdf = await PDFDocument.create();
  pdf.addPage([600, 500]).drawText("Momentum p=mv.", { x: 40, y: 400 });
  await fs.writeFile(file, await pdf.save());
  async function launch() {
    app = await electron.launch({
      cwd: process.env.STUDY_TEST_EXE
        ? path.dirname(process.env.STUDY_TEST_EXE)
        : undefined,
      args: [
        ...(process.env.STUDY_TEST_EXE ? [] : ["."]),
        "--user-data-dir=" + profile,
      ],
      executablePath: process.env.STUDY_TEST_EXE || require("electron"),
      timeout: 60000,
    });
    w = await app.firstWindow();
    w.on("pageerror", (e) => errors.push(e.message));
    await w.getByRole("button", { name: "全部资料", exact: true }).click();
    await w.getByRole("heading", { name: "全部资料" }).waitFor();
  }
  try {
    await launch();
    await w.evaluate(
      async (baseURL) =>
        window.study.modelSave({
          baseURL,
          adapter: "deepseek",
          model: "deepseek-flash",
          reasoning: "max",
          key: "synthetic",
          clearKey: false,
        }),
      baseURL,
    );
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, file);
    await w.getByRole("button", { name: "＋ 导入课件" }).click();
    await w.getByRole("button", { name: "选择文件…" }).click();
    await w.getByRole("button", { name: "AI 问答", exact: true }).click();
    await expect(w.getByLabel("联网搜索", { exact: true })).not.toBeChecked();
    await w.getByLabel("联网搜索", { exact: true }).check();
    await w.getByLabel("你的问题").fill("解释动量");
    await w.getByRole("button", { name: "发送 ↑", exact: true }).click();
    await expect(w.getByText("已使用联网搜索", { exact: false })).toBeVisible({
      timeout: 30000,
    });
    await expect(w.locator(".agent-evidence .web-sources button")).toHaveText(
      "W1 · 力学教学 ↗",
    );
    await w.getByText("本次调用信息", { exact: true }).click();
    await expect(w.locator(".agent-evidence pre")).toContainText(
      '"reasoning_effort": "max"',
    );
    assert.equal(requests[0].reasoning_effort, "max");
    assert.ok(requests[0].tools);
    await expect(w.locator(".chat-history .katex").first()).toBeVisible();
    await expect(w.locator(".katex-error")).toHaveCount(0);
    await app.evaluate(({ shell }) => {
      globalThis.opened = "";
      shell.openExternal = async (url) => {
        globalThis.opened = url;
      };
    });
    await w.locator(".agent-evidence .web-sources button").click();
    assert.equal(
      await app.evaluate(() => globalThis.opened),
      "https://example.org/physics",
    );
    await w.getByRole("button", { name: "知识点", exact: true }).click();
    const panel = w.locator(".learning-panel");
    await panel.getByRole("button", { name: "＋ 生成总结" }).click();
    await panel.getByLabel("联网补充", { exact: true }).check();
    await panel
      .getByRole("button", { name: "生成知识点", exact: true })
      .click();
    await expect(
      panel.getByText("网络动量补充", { exact: true }).first(),
    ).toBeVisible({ timeout: 30000 });
    await expect(
      panel.locator(".learning-card .web-sources button"),
    ).toHaveText("W1 · 力学教学 ↗");
    const output = path.join(root, "summary.md");
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, output);
    await w.evaluate(async () => {
      const doc = (await window.study.list())[0];
      const items = await window.study.learningItems(doc.id, "summary");
      await window.study.learningExport(
        doc.id,
        items.map((i) => i.id),
        "md",
      );
    });
    assert.match(
      await fs.readFile(output, "utf8"),
      /https:\/\/example.org\/physics/,
    );
    await fs.mkdir("test-results", { recursive: true });
    const pdfOutput = path.join(root, "summary.pdf");
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, pdfOutput);
    await w.evaluate(async () => {
      const doc = (await window.study.list())[0];
      const items = await window.study.learningItems(doc.id, "summary");
      await window.study.learningExport(
        doc.id,
        items.map((i) => i.id),
        "pdf",
      );
    });
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs"),
      loading = pdfjs.getDocument({
        data: new Uint8Array(await fs.readFile(pdfOutput)),
        useSystemFonts: true,
      });
    const exported = await loading.promise;
    let exportedText = "";
    for (let n = 1; n <= exported.numPages; n++)
      exportedText += (await (await exported.getPage(n)).getTextContent()).items
        .map((i) => i.str || "")
        .join("");
    assert.match(exportedText, /网络补充/);
    assert.match(exportedText, /example\.org\/physics/);
    await loading.destroy();
    await fs.copyFile(pdfOutput, "test-results/v032-network-summary.pdf");
    await w.screenshot({ path: "test-results/v032-network-knowledge.png" });
    await app.close();
    app = null;
    await launch();
    await w.getByRole("button", { name: /agent/ }).first().click();
    await w.getByRole("button", { name: "AI 问答", exact: true }).click();
    const threads = await w.evaluate(async () =>
      window.study.chatThreads((await window.study.list())[0].id),
    );
    await w.getByLabel("历史会话").selectOption(threads[0].id);
    await expect(w.locator(".agent-evidence .web-sources button")).toHaveText(
      "W1 · 力学教学 ↗",
    );
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setSize(880, 620),
    );
    await w.screenshot({ path: "test-results/v032-network-chat-small.png" });
    await expect(
      w.getByRole("button", { name: "发送 ↑", exact: true }),
    ).toBeInViewport();
    assert.ok(
      (await w.locator(".chat-messages").evaluate((el) => el.clientHeight)) >
        90,
      "small-window chat must retain readable message space",
    );
    assert.deepEqual(errors, []);
    console.log(
      "Agent desktop passed: actual parameters, native search, provenance, export, restart, small window",
    );
  } finally {
    await app?.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
