const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Library, restoreBackup } = require("../desktop/library.cjs");
const modulePath = path.join(__dirname, "../desktop/workspace-store.cjs");
function setup(t) {
  assert.ok(fs.existsSync(modulePath), "V5 资料整理与搜索模块应存在");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "study-v5-"));
  const lib = new Library(path.join(root, "library"));
  const store = new (require(modulePath).WorkspaceStore)(() => lib);
  t.after(() => {
    lib.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const doc = (name, course = "物理") =>
    lib.addDocument({
      name,
      course,
      source: Buffer.from("pdf"),
      pdf: Buffer.from("pdf"),
      pages: 2,
      converter: "test",
    });
  return { root, lib, store, doc };
}
test("标签与收藏批量持久化、移动课程保持引用，冲突整批回滚", (t) => {
  const { lib, store, doc } = setup(t),
    a = doc("a.pdf"),
    b = doc("b.pdf");
  const note = lib.annotate(
    a.id,
    {
      page: 1,
      kind: "highlight",
      quote: "力",
      points: [
        [1, 1],
        [2, 2],
      ],
    },
    "牛顿第二定律",
  );
  store.organize([a.id, b.id], {
    addTags: ["  力学 ", "力学"],
    favorite: true,
    course: "复习",
  });
  const rows = store.list();
  assert.deepEqual(rows.find((r) => r.id === a.id).tags, ["力学"]);
  assert.equal(rows.find((r) => r.id === b.id).favorite, true);
  assert.equal(lib.notes(a.id)[0].id, note.id);
  doc("b.pdf", "冲突");
  assert.throws(() =>
    store.organize([a.id, b.id], { course: "冲突", favorite: false }),
  );
  assert.equal(lib.document(a.id).course, "复习");
  assert.equal(store.list().find((r) => r.id === a.id).favorite, true);
  assert.throws(() => store.organize([a.id, "missing"], { addTags: ["丢失"] }));
  assert.deepEqual(store.list().find((r) => r.id === a.id).tags, ["力学"]);
});
test("搜索即时读取笔记、短中文、特殊符号与自由疑问，编辑删除不留过时结果", (t) => {
  const { lib, store, doc } = setup(t),
    a = doc("动量.pdf");
  const anchor = {
    page: 1,
    kind: "highlight",
    quote: "力",
    points: [
      [1, 1],
      [2, 2],
    ],
  };
  lib.indexPage(a.id, 1, [{ text: "力是矢量 100%_quote", anchor }]);
  const note = lib.annotate(a.id, anchor, "牛顿力学");
  const q = new (require("../desktop/questions-store.cjs").QuestionsStore)(
    () => lib,
  ).save({ title: "自由疑问：力", source: { kind: "free" } });
  assert.ok(
    store.search("力").some((r) => r.kind === "page" && r.anchor.page === 1),
  );
  assert.ok(
    store
      .search("力")
      .some((r) => r.kind === "question" && r.id === q.id && r.doc === null),
  );
  assert.equal(store.search("100%_").length, 1);
  assert.equal(store.search("' OR 1=1 --").length, 0);
  assert.ok(store.search("牛顿").some((r) => r.id === note.id));
  lib.editNote(note.id, "质量");
  assert.equal(store.search("牛顿").length, 0);
  lib.removeNote(note.id);
  assert.equal(store.search("质量").length, 0);
});
test("整理信息、保存筛选与索引状态随备份恢复，非法筛选被拒绝", async (t) => {
  const { root, lib, store, doc } = setup(t),
    a = doc("a.pdf");
  store.organize([a.id], { addTags: ["重点"], favorite: true });
  const view = store.saveView({
    name: "重点复习",
    filter: {
      course: "物理",
      tag: "重点",
      favorite: true,
      query: "",
      sort: "recent",
    },
  });
  store.indexDone(a.id, "");
  assert.equal(store.indexStatus()[0].complete, true);
  assert.throws(() =>
    store.saveView({ name: "坏", filter: { sort: "injection" } }),
  );
  await lib.exportBackup(path.join(root, "v5.studybackup"));
  const restored = await restoreBackup(
    path.join(root, "v5.studybackup"),
    path.join(root, "restored"),
  );
  try {
    const other = new (require(modulePath).WorkspaceStore)(() => restored);
    assert.equal(other.list()[0].favorite, true);
    assert.deepEqual(other.list()[0].tags, ["重点"]);
    assert.equal(other.views()[0].id, view.id);
  } finally {
    restored.close();
  }
});
test("Unicode 大小写与仅出现在选项或参考答案的词可检索", (t) => {
  const { lib, store, doc } = setup(t),
    a = doc("Ω概率论.pdf"),
    anchor = {
      page: 1,
      kind: "highlight",
      quote: "定义",
      points: [
        [1, 1],
        [2, 2],
      ],
    };
  assert.equal(store.search("Ω")[0]?.doc, a.id);
  lib.annotate(a.id, anchor, "ÉCOLE Ω");
  assert.ok(store.search("école").some((r) => r.kind === "note"));
  lib.indexPage(a.id, 1, [{ text: "定义", anchor }]);
  const learn = new (require("../desktop/learning-store.cjs").LearningStore)(
    () => lib,
  );
  const job = learn.create(
    a.id,
    "exercise",
    {
      start: 1,
      end: 1,
      count: 2,
      types: ["single", "short"],
      extrapolate: false,
    },
    { endpoint: "https://example.test", model: "test" },
  );
  learn.finish(job.id, [
    {
      type: "single",
      prompt: "选出",
      options: ["独有选项", "普通"],
      answer: "0",
      explanation: "解析",
      kind: "fact",
      sources: ["S1"],
      concepts: [],
    },
    {
      type: "short",
      prompt: "解释",
      options: [],
      answer: "Ω独有答案",
      explanation: "解析",
      kind: "fact",
      sources: ["S1"],
      concepts: [],
    },
  ]);
  assert.equal(store.search("独有选项", "exercise").length, 1);
  assert.equal(store.search("ω独有答案", "exercise").length, 1);
  assert.match(store.search("独有选项", "exercise")[0].body, /独有选项/);
});
test("恢复资料库后拒绝旧索引任务，备份维护期间禁止改写", async (t) => {
  const { root, lib, doc } = setup(t),
    a = doc("a.pdf");
  let current = lib,
    available = true;
  const handlers = {};
  require("../desktop/workspace-ipc.cjs").attachWorkspace(
    (name, fn) => (handlers[name] = fn),
    () => current,
    path.join(root, "profile"),
    () => null,
    () => available,
  );
  const old = handlers.workspaceIndexStatus().epoch;
  await lib.exportBackup(path.join(root, "copy.studybackup"));
  const next = await restoreBackup(
    path.join(root, "copy.studybackup"),
    path.join(root, "copy"),
  );
  try {
    current = next;
    const anchor = {
      page: 1,
      kind: "highlight",
      quote: "旧",
      points: [
        [1, 1],
        [2, 2],
      ],
    };
    assert.throws(
      () => handlers.workspaceIndexPage(old, a.id, 1, [{ text: "旧", anchor }]),
      /已切换/,
    );
    assert.equal(
      next.db.prepare("SELECT count(*) AS n FROM page_index").get().n,
      0,
    );
    const token = handlers.workspaceIndexStatus().epoch;
    available = false;
    assert.throws(
      () =>
        handlers.workspaceIndexPage(token, a.id, 1, [{ text: "旧", anchor }]),
      /进行中/,
    );
    assert.throws(
      () => handlers.workspaceOrganize([a.id], { favorite: true }),
      /进行中/,
    );
    available = true;
    handlers.workspaceIndexPage(token, a.id, 1, [{ text: "新", anchor }]);
    assert.equal(
      next.db.prepare("SELECT text FROM page_index").get().text,
      "新",
    );
  } finally {
    next.close();
  }
});
