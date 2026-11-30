const fs = require("node:fs"),
  path = require("node:path"),
  { randomUUID } = require("node:crypto");
const { WorkspaceStore } = require("./workspace-store.cjs");
const { Preferences } = require("./preferences.cjs");
function attachWorkspace(handle, getLibrary, root, getWindow, available) {
  const prefs = new Preferences(root),
    store = new WorkspaceStore(getLibrary),
    epochs = new WeakMap();
  const epoch = () => {
    const lib = getLibrary();
    if (!epochs.has(lib)) epochs.set(lib, randomUUID());
    return epochs.get(lib);
  };
  const ready = () => {
    if (!available()) throw Error("资料库操作进行中，请稍后再试");
  };
  handle("workspaceList", () => store.list());
  handle("workspaceOrganize", (ids, patch) => {
    ready();
    try {
      return store.organize(ids, patch);
    } catch (e) {
      if (e.message.includes("UNIQUE"))
        throw Error("目标课程已有同名同内容资料，请分开整理");
      throw e;
    }
  });
  handle("workspaceViews", () => store.views());
  handle("workspaceViewSave", (v) => {
    ready();
    try {
      return store.saveView(v);
    } catch (e) {
      if (e.message.includes("UNIQUE"))
        throw Error("已存在同名筛选，请使用其他名称");
      throw e;
    }
  });
  handle("workspaceViewRemove", (id) => {
    ready();
    return store.removeView(id);
  });
  handle("workspaceSearch", (q, kind) => store.search(q, kind));
  handle("workspaceIndexStatus", () => ({
    epoch: epoch(),
    documents: store.indexStatus(),
  }));
  handle("workspaceIndexPage", (token, doc, page, blocks) => {
    ready();
    if (token !== epoch()) throw Error("资料库已切换");
    getLibrary().indexPage(doc, page, blocks);
  });
  handle("workspaceIndexDone", (token, doc, error) => {
    ready();
    if (token !== epoch()) throw Error("资料库已切换");
    store.indexDone(doc, error);
  });
  handle("appearanceGet", () => prefs.get());
  handle("appearanceSave", (patch) => prefs.save(patch));
  handle("appearanceReset", () => prefs.reset());
  handle("appearanceImport", async () => {
    const { dialog, nativeImage } = require("electron");
    const chosen = await dialog.showOpenDialog(getWindow(), {
      title: "选择本地背景",
      properties: ["openFile"],
      filters: [
        { name: "背景图片", extensions: ["png", "jpg", "jpeg", "webp"] },
      ],
    });
    if (chosen.canceled) return null;
    const file = chosen.filePaths[0];
    if (
      !/\.(png|jpe?g|webp)$/i.test(file) ||
      (await fs.promises.stat(file)).size > 10 * 1024 * 1024
    )
      throw Error("请选择不超过 10 MB 的 PNG、JPG 或 WebP 图片");
    const original = nativeImage.createFromBuffer(
        await fs.promises.readFile(file),
      ),
      size = original.getSize();
    if (
      original.isEmpty() ||
      !size.width ||
      !size.height ||
      size.width * size.height > 24000000
    )
      throw Error("图片无法读取或超过 2400 万像素，请缩小后再试");
    const image =
      Math.max(size.width, size.height) > 2560
        ? original.resize(
            size.width >= size.height ? { width: 2560 } : { height: 2560 },
          )
        : original;
    return prefs.setImage(image.toPNG());
  });
  handle("workspaceInfo", () => {
    let lastBackup = "";
    try {
      lastBackup = fs.readFileSync(path.join(root, "last-backup.txt"), "utf8");
    } catch {}
    return {
      directory: getLibrary().directory,
      bytes: fs.statSync(getLibrary().file).size,
      lastBackup,
      documents: store.list().length,
    };
  });
  return {
    recordBackup() {
      fs.writeFileSync(
        path.join(root, "last-backup.txt"),
        new Date().toISOString(),
      );
    },
  };
}
module.exports = { attachWorkspace };
