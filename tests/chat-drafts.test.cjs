const test = require("node:test");
const assert = require("node:assert/strict");
const { mergeQuestionSeed } = require("../src/chat-drafts.ts");
test("学习卡解释共用问答字数预算，保留草稿并避免截断 Unicode 字符", () => {
  assert.deepEqual(mergeQuestionSeed("原草稿", "新问题"), {
    question: "原草稿\n\n新问题",
    truncated: false,
  });
  const long = mergeQuestionSeed(
    "保留草稿",
    "解释这张卡：" + "字".repeat(5100),
  );
  assert.equal(long.question.length, 4000);
  assert.ok(long.question.startsWith("保留草稿\n\n解释这张卡："));
  assert.equal(long.truncated, true);
  const full = "原".repeat(4000);
  assert.equal(mergeQuestionSeed(full, "补充").question, full);
  const unicode = mergeQuestionSeed("", "a".repeat(3999) + "😀");
  assert.equal(unicode.question, "a".repeat(3999));
});
