const fs = require("node:fs"),
  path = require("node:path");
const { randomUUID } = require("node:crypto");
const defaults = {
  theme: "auto",
  scene: "desk",
  density: "comfortable",
  sidebar: true,
  background: "solid",
  color: "#e8eee7",
  strength: 35,
  blur: 0,
  position: "center",
  fontSize: 16,
  lineHeight: 1.8,
  contentWidth: 900,
};
const enums = {
  theme: ["auto", "light", "dark"],
  scene: ["desk", "work", "focus"],
  density: ["comfortable", "compact"],
  background: ["solid", "gradient", "image"],
  position: ["center", "top", "bottom"],
};
const numbers = {
  strength: [0, 100],
  blur: [0, 30],
  fontSize: [14, 22],
  lineHeight: [1.4, 2.2],
  contentWidth: [640, 1200],
};
function validate(patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch))
    throw Error("外观设置无效");
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in defaults)) throw Error("未知外观设置");
    if (enums[k] && !enums[k].includes(v)) throw Error("外观选项无效");
    if (
      numbers[k] &&
      (!Number.isFinite(v) || v < numbers[k][0] || v > numbers[k][1])
    )
      throw Error("外观数值超出范围");
    if (k === "sidebar" && typeof v !== "boolean") throw Error("侧栏设置无效");
    if (k === "color" && (typeof v !== "string" || !/^#[\da-f]{6}$/i.test(v)))
      throw Error("背景颜色无效");
  }
  return patch;
}
class Preferences {
  constructor(root) {
    this.root = root;
    this.file = path.join(root, "appearance.json");
    this.value = { ...defaults };
    this.image = "";
    this.warning = "";
    fs.mkdirSync(root, { recursive: true });
    if (fs.existsSync(this.file))
      try {
        const saved = JSON.parse(fs.readFileSync(this.file, "utf8"));
        this.value = { ...defaults, ...validate(saved.value) };
        if (saved.image && !/^background-[\da-f-]+\.png$/.test(saved.image))
          throw Error("背景路径无效");
        this.image = saved.image || "";
      } catch {
        fs.renameSync(
          this.file,
          path.join(root, "appearance.corrupt-" + randomUUID() + ".json"),
        );
        this.value = { ...defaults };
        this.warning = "原外观设置无法读取，已保留原文件并恢复默认。";
      }
  }
  get() {
    let imageData = "";
    if (this.image)
      try {
        imageData =
          "data:image/png;base64," +
          fs.readFileSync(path.join(this.root, this.image)).toString("base64");
      } catch {
        this.warning = "背景图片不可用，请重新选择。";
      }
    return { ...this.value, imageData, warning: this.warning };
  }
  write(value, image = this.image) {
    const temp = this.file + "." + randomUUID() + ".tmp";
    try {
      fs.writeFileSync(temp, JSON.stringify({ value, image }));
      fs.renameSync(temp, this.file);
      this.value = value;
      this.image = image;
    } finally {
      fs.rmSync(temp, { force: true });
    }
    return this.get();
  }
  save(patch) {
    return this.write({ ...this.value, ...validate(patch) });
  }
  setImage(png) {
    const name = "background-" + randomUUID() + ".png",
      file = path.join(this.root, name),
      previous = this.image;
    fs.writeFileSync(file, png);
    let out;
    try {
      out = this.write({ ...this.value, background: "image" }, name);
    } catch (e) {
      fs.rmSync(file, { force: true });
      throw e;
    }
    if (previous)
      try {
        fs.rmSync(path.join(this.root, previous), { force: true });
      } catch {}
    return out;
  }
  reset() {
    const previous = this.image;
    this.warning = "";
    const out = this.write({ ...defaults }, "");
    if (previous)
      try {
        fs.rmSync(path.join(this.root, previous), { force: true });
      } catch {}
    return out;
  }
}
module.exports = { Preferences, defaults };
