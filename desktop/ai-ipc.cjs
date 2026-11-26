const { safeStorage, nativeImage, shell } = require("electron");
const { Settings, completion } = require("./provider.cjs");
const { StudyAI } = require("./study-ai.cjs");

function attachAI(handle, getLibrary, root) {
  const settings = new Settings(root, safeStorage),
    ai = new StudyAI(getLibrary, settings);
  handle("modelGet", () => settings.public());
  handle("modelSave", (value) => settings.save(value));
  handle("modelCatalog", () => require("./model-catalog.cjs").presets);
  handle("modelDiscover", (value) => settings.discover(value));
  handle("modelDescribe", (value) => settings.describe(value));
  handle("modelChoices", () => settings.choices());
  handle("modelSelect", (value) => settings.select(value));
  handle("modelTest", async (kind) => {
    if (!["text", "image", "json"].includes(kind)) throw Error("测试类型无效");
    const config = settings.load();
    try {
      let content = "只回答 STUDY_OK";
      if (kind === "json") content = '只返回 JSON 对象 {"study":"ok"}';
      if (kind === "image") {
        const pixels = Buffer.alloc(64 * 32 * 4);
        for (let y = 0; y < 32; y++)
          for (let x = 0; x < 64; x++) {
            const i = (y * 64 + x) * 4;
            pixels[i] = x < 32 ? 0 : 255;
            pixels[i + 2] = x < 32 ? 255 : 0;
            pixels[i + 3] = 255;
          }
        const png = nativeImage
          .createFromBitmap(pixels, { width: 64, height: 32 })
          .toDataURL();
        content = [
          {
            type: "text",
            text: "What color is on the LEFT half of this image? Reply with one English color name.",
          },
          { type: "image_url", image_url: { url: png } },
        ];
      }
      const answer = await completion(config, [{ role: "user", content }], {
        json: kind === "json",
        timeout: 30000,
      });
      const valid =
        kind === "text"
          ? answer.includes("STUDY_OK")
          : kind === "image"
            ? /red/i.test(answer)
            : JSON.parse(answer).study === "ok";
      if (!valid) throw Error("接口返回了结果，但未通过内容校验");
      settings.capability(kind, "passed", config.revision);
      return { ok: true, message: "测试通过", settings: settings.public() };
    } catch (e) {
      settings.capability(kind, "failed", config.revision);
      return {
        ok: false,
        message: e instanceof SyntaxError ? "返回内容不是有效 JSON" : e.message,
        settings: settings.public(),
      };
    }
  });
  handle("indexPage", (doc, page, blocks) =>
    getLibrary().indexPage(doc, page, blocks),
  );
  handle("chatCreate", (doc, anchor, image) =>
    getLibrary().createThread(doc, anchor, image),
  );
  handle("chatThreads", (doc) => getLibrary().threads(doc));
  handle("chatThread", (id) => getLibrary().thread(id));
  handle("chatTurns", (id) => getLibrary().turns(id));
  handle("chatPrepare", (thread, question, scope, page, search) =>
    ai.prepare(thread, question, scope, page, search),
  );
  handle("chatSend", (id) => ai.send(id));
  handle("chatCancel", (id) => ai.cancel(id));
  handle("chatNote", (id) => getLibrary().noteFromTurn(id));
  handle("openWeb", async (value) => {
    const url = require("./agent-response.cjs").safeURL(value);
    if (!url) throw Error("网页地址无效");
    await shell.openExternal(url);
  });
  ai.settings = settings;
  return ai;
}
module.exports = { attachAI };
