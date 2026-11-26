const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Library } = require("../desktop/library.cjs");
const { LearningStore } = require("../desktop/learning-store.cjs");
const { ReviewStore } = require("../desktop/review-store.cjs");
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "study-v4-"));
  let lib = new Library(path.join(root, "lib"));
  let time = "2026-11-26T02:00:00.000Z";
  const get = () => lib,
    clock = () => time;
  const learning = new LearningStore(get);
  const review = new ReviewStore(get, clock);
  t.after(() => {
    lib.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const doc = lib.addDocument({
    name: "review.pdf",
    course: "物理",
    source: Buffer.from("test"),
    pdf: Buffer.from("test"),
    pages: 2,
    converter: "test",
  });
  const anchor = {
    page: 1,
    kind: "highlight",
    quote: "动量 p=mv",
    points: [
      [0, 0],
      [100, 20],
    ],
  };
  lib.indexPage(doc.id, 1, [{ text: "动量 p=mv；冲量等于动量变化", anchor }]);
  function item(kind = "exercise", type = "single", d = doc) {
    if (d.id !== doc.id)
      lib.indexPage(d.id, 1, [{ text: "动量 p=mv", anchor }]);
    const job = learning.create(
      d.id,
      kind,
      { start: 1, end: 1, count: 1, types: [type], extrapolate: false },
      {
        endpoint: "http://127.0.0.1:7/chat/completions",
        model: "test",
        reasoning: "default",
      },
    );
    learning.finish(job.id, [
      kind === "summary"
        ? {
            title: "动量",
            body: "**动量** $p=mv$",
            conditions: "经典力学",
            confusions: "区分动量和冲量",
            kind: "fact",
            sources: ["S1"],
          }
        : {
            type,
            prompt: "动量是什么？",
            options: type === "single" ? ["质量乘速度", "质量"] : [],
            answer:
              type === "single"
                ? "0"
                : type === "boolean"
                  ? "true"
                  : "质量乘速度",
            explanation: "$p=mv$ [S1]",
            kind: "fact",
            sources: ["S1"],
            concepts: [],
          },
    ]);
    return learning.items(d.id, kind).find((i) => i.job === job.id);
  }
  return {
    root,
    get,
    clock,
    doc,
    anchor,
    learning,
    review,
    item,
    setTime(v) {
      time = v;
    },
    reopen() {
      lib.close();
      lib = new Library(path.join(root, "lib"));
    },
  };
}
module.exports = { fixture };
