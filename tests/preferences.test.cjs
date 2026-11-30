const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const file = path.join(__dirname, "../desktop/preferences.cjs");
test("设备外观持久化，限定设置范围，损坏文件保留并回到可读默认值", (t) => {
  assert.ok(fs.existsSync(file), "V5 外观设置模块应存在");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "study-prefs-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { Preferences } = require(file),
    p = new Preferences(root);
  p.save({
    theme: "dark",
    scene: "focus",
    fontSize: 18,
    background: "gradient",
  });
  assert.equal(new Preferences(root).get().theme, "dark");
  assert.throws(() => p.save({ fontSize: 500 }));
  assert.throws(() => p.save({ image: "../../secret" }));
  assert.equal(p.get().fontSize, 18);
  p.reset();
  assert.equal(p.get().scene, "desk");
  fs.writeFileSync(path.join(root, "appearance.json"), "broken");
  const next = new Preferences(root);
  assert.equal(next.get().theme, "auto");
  assert.ok(next.get().warning);
  assert.ok(
    fs.readdirSync(root).some((f) => f.startsWith("appearance.corrupt-")),
  );
});
test("背景替换在旧文件占用时保留已提交的新图，恢复默认仍成功", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "study-bg-"));
  const { Preferences } = require(file),
    p = new Preferences(root);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  p.setImage(Buffer.from("old"));
  const old = p.image,
    rm = fs.rmSync;
  fs.rmSync = (target, ...args) => {
    if (target === path.join(root, old)) throw Error("EPERM");
    return rm(target, ...args);
  };
  try {
    assert.doesNotThrow(() => p.setImage(Buffer.from("new")));
    assert.equal(
      Buffer.from(
        new Preferences(root).get().imageData.split(",")[1],
        "base64",
      ).toString(),
      "new",
    );
  } finally {
    fs.rmSync = rm;
  }
});
