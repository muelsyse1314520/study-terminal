const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Library, restoreBackup } = require("../desktop/library.cjs");
const { StudyAI } = require("../desktop/study-ai.cjs");
test("无选区会话、自由范围隔离、无需读图测试、备份恢复", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "study-free-")),
    lib = new Library(path.join(root, "lib"));
  t.after(() => {
    lib.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const doc = lib.addDocument({
    name: "a.pdf",
    course: "test",
    source: Buffer.from("a"),
    pdf: Buffer.from("a"),
    pages: 2,
    converter: "PDF",
  });
  const anchor = {
    kind: "highlight",
    page: 1,
    points: [
      [0, 0],
      [10, 10],
    ],
    quote: "PRIVATE_DOC_TEXT",
  };
  lib.indexPage(doc.id, 1, [{ text: anchor.quote, anchor }]);
  lib.indexPage(doc.id, 2, [
    {
      text: "SECOND_PAGE",
      anchor: { ...anchor, page: 2, quote: "SECOND_PAGE" },
    },
  ]);
  const config = {
    model: "vision",
    revision: "1",
    capabilities: { image: "failed" },
  };
  const ai = new StudyAI(
    () => lib,
    { load: () => config },
    async () => "回答 [S1]",
  );
  const chat = lib.createThread(doc.id, null, "");
  const free = ai.prepare(chat.id, "你好", "free", 1);
  assert.equal(free.sources.length, 0);
  assert.ok(!JSON.stringify(free.messages).includes("PRIVATE_DOC_TEXT"));
  await ai.send(free.id);
  const page = ai.prepare(chat.id, "解释本页", "page", 1);
  assert.equal(page.sources[0].text, "PRIVATE_DOC_TEXT");
  await ai.send(page.id);
  const again = ai.prepare(chat.id, "自由讨论", "free", 1);
  assert.ok(!JSON.stringify(again.messages).includes("PRIVATE_DOC_TEXT"));
  const picture = lib.createThread(
    doc.id,
    anchor,
    "data:image/png;base64,YQ==",
  );
  assert.ok(
    Array.isArray(
      ai.prepare(picture.id, "看图", "selection").messages.at(-1).content,
    ),
  );
  const current = ai.prepare(picture.id, "当前页", "page", 2);
  assert.ok(current.sources.some((s) => s.text === "SECOND_PAGE"));
  assert.equal(current.sources[0].anchor.page, 1);
  const file = path.join(root, "backup.studybackup");
  await lib.exportBackup(file);
  const restored = await restoreBackup(file, path.join(root, "restored"));
  assert.equal(restored.thread(chat.id).anchor, null);
  restored.close();
});
