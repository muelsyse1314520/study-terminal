const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { isTrustedFrame } = require("./trusted-frame.cjs");
const { randomUUID } = require("node:crypto");
const { PDFDocument } = require("pdf-lib");
const { Library, restoreBackup } = require("./library.cjs");
const { convert } = require("./convert.cjs");

let ai, learning, review;
let win,
  library,
  activeImport,
  maintenance = false;
const entry = path.join(__dirname, "../dist/index.html");
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else
  app
    .whenReady()
    .then(async () => {
      await require("./review-scheduler.cjs").initialize();
      const root = app.getPath("userData");
      const pointer = path.join(root, "active-library");
      const libraries = path.join(root, "libraries");
      fs.mkdirSync(libraries, { recursive: true });
      const active = fs.existsSync(pointer)
        ? fs.readFileSync(pointer, "utf8")
        : "initial";
      if (!/^[a-z0-9-]+$/.test(active)) throw Error("资料库目录无效");
      library = new Library(path.join(libraries, active));
      function handle(channel, fn) {
        ipcMain.handle(channel, (event, ...args) => {
          if (!isTrustedFrame(event, win, entry)) throw Error("未知的窗口");
          return fn(...args);
        });
      }
      const workspace = require("./workspace-ipc.cjs").attachWorkspace(
        handle,
        () => library,
        root,
        () => win,
        () => !maintenance,
      );
      ai = require("./ai-ipc.cjs").attachAI(handle, () => library, root);
      learning = require("./learning-ipc.cjs").attachLearning(
        handle,
        () => library,
        ai.settings,
        () => !maintenance && !activeImport,
      );
      review = require("./review-ipc.cjs").attachReview(
        handle,
        () => library,
        ai.settings,
        () => !maintenance && !activeImport,
      );
      const exports = require("./export-ipc.cjs").attachExports(
        handle,
        () => library,
        () => win,
        entry,
      );
      const { UpdateService, readPublicRelease } = require("./updater.cjs");
      const updater = require("electron-updater").autoUpdater;
      updater.setFeedURL({
        provider: "github",
        owner: "muelsyse1314520",
        repo: "study-terminal",
      });
      updater.forceDevUpdateConfig = !app.isPackaged;
      const updates = new UpdateService({
        updater,
        currentVersion: app.getVersion(),
        supported: app.isPackaged && process.platform === "win32",
        loadRelease: () =>
          readPublicRelease(updater, require("electron").net.fetch),
        verifyInstaller: async () => {
          if (!updater.installerPath)
            throw Error("更新文件已丢失，请重新打开软件后检查版本");
          await fsp.access(updater.installerPath, fs.constants.R_OK);
        },
        canInstall: () =>
          !maintenance &&
          !activeImport &&
          !exports.busy &&
          !ai.running.size &&
          !learning.running.size &&
          !learning.assessments.running.size &&
          !review.assessments.running.size,
        // The trusted application window confirms in its themed dialog before
        // invoking updateInstall; the service still checks running tasks/cache.
        confirmInstall: async () => true,
      });
      handle("updateStatus", () => updates.status());
      handle("updateCheck", () => updates.check());
      handle("updateDownload", () => updates.download());
      handle("updateCancel", () => updates.cancel());
      handle("updateInstall", (confirmed) => {
        if (confirmed !== true) throw Error("请先确认重启安装更新");
        return updates.install();
      });
      handle("contentDelete", (kind, ids) => {
        if (
          maintenance ||
          activeImport ||
          exports.busy ||
          ai.running.size ||
          learning.running.size ||
          learning.assessments.running.size ||
          review.assessments.running.size
        )
          throw Error("请等待导入、AI 生成、判分或导出任务完成后再删除");
        return require("./delete-content.cjs").deleteContent(
          library,
          kind,
          ids,
        );
      });
      handle("list", () => library.list());
      handle("pdf", (id) => library.pdf(id));
      handle("notes", (id) => library.notes(id));
      handle("annotate", (id, anchor, body) =>
        library.annotate(id, anchor, body),
      );
      handle("edit", (id, body) => library.editNote(id, body));
      handle("remove", (id) => library.removeNote(id));
      handle("progress", (...args) => library.progress(...args));
      handle("cancel", () => activeImport?.abort());
      handle("original", async (id) => {
        const doc = library.document(id);
        const ext = path.extname(doc.name).toLowerCase();
        if (![".pdf", ".pptx"].includes(ext)) throw Error("原件格式无效");
        const dir = path.join(root, "originals");
        await fsp.mkdir(dir, { recursive: true });
        const file = path.join(dir, doc.sourceHash + ext);
        await fsp.writeFile(file, library.bytes(doc.sourceHash));
        const message = await shell.openPath(file);
        if (message) throw Error(message);
      });
      handle("import", async (course) => {
        if (activeImport || maintenance) throw Error("已有任务进行中");
        const controller = new AbortController();
        activeImport = controller;
        try {
          const chosen = await dialog.showOpenDialog(win, {
            title: "导入课件",
            properties: ["openFile"],
            filters: [{ name: "课件", extensions: ["pdf", "pptx"] }],
          });
          if (chosen.canceled) return null;
          const file = chosen.filePaths[0],
            ext = path.extname(file).toLowerCase();
          if (![".pptx", ".pdf"].includes(ext))
            throw Error("请选择 PDF 或 PPTX 文件");
          if ((await fsp.stat(file)).size > 256 * 1024 * 1024)
            throw Error("单份课件上限为 256 MB");
          const source = await fsp.readFile(file);
          const name = path.basename(file);
          const { createHash } = require("node:crypto");
          const digest = createHash("sha256").update(source).digest("hex");
          course = String(course || "未分类").trim() || "未分类";
          const existing = library
            .list()
            .find(
              (d) =>
                d.sourceHash === digest &&
                d.name === name &&
                d.course === course,
            );
          if (existing) return existing;
          const office = path.join(
            app.isPackaged
              ? process.resourcesPath
              : path.join(__dirname, "../vendor"),
            "office/program/soffice.com",
          );
          const pdf =
            ext === ".pdf"
              ? source
              : await convert(source, office, controller.signal);
          const parsed = await PDFDocument.load(pdf, { updateMetadata: false });
          controller.signal.throwIfAborted();
          return library.addDocument({
            name,
            course,
            source,
            pdf,
            pages: parsed.getPageCount(),
            converter: ext === ".pdf" ? "PDF" : "LibreOffice 26.8.3",
          });
        } finally {
          activeImport = null;
        }
      });
      handle("backup", async () => {
        if (
          maintenance ||
          activeImport ||
          ai.running.size ||
          learning.running.size ||
          learning.assessments.running.size ||
          review.assessments.running.size
        )
          throw Error("请等待当前任务完成");
        maintenance = true;
        try {
          const out = await dialog.showSaveDialog(win, {
            defaultPath: "学习资料库.studybackup",
            filters: [{ name: "学习资料库备份", extensions: ["studybackup"] }],
          });
          if (out.canceled) return false;
          if (path.extname(out.filePath).toLowerCase() !== ".studybackup")
            throw Error("请选择 .studybackup 备份文件名");
          await library.exportBackup(out.filePath);
          workspace.recordBackup();
          return true;
        } finally {
          maintenance = false;
        }
      });
      handle("restore", async () => {
        if (
          maintenance ||
          activeImport ||
          ai.running.size ||
          learning.running.size ||
          learning.assessments.running.size ||
          review.assessments.running.size
        )
          throw Error("请等待当前任务完成");
        maintenance = true;
        try {
          const chosen = await dialog.showOpenDialog(win, {
            title: "从备份打开资料库",
            properties: ["openFile"],
            filters: [{ name: "学习资料库备份", extensions: ["studybackup"] }],
          });
          if (chosen.canceled) return false;
          const key = randomUUID();
          const candidate = await restoreBackup(
            chosen.filePaths[0],
            path.join(libraries, key),
          );
          try {
            fs.writeFileSync(pointer + ".new", key);
            fs.renameSync(pointer + ".new", pointer);
          } catch (error) {
            candidate.close();
            throw error;
          }
          learning.queue.stop();
          library.close();
          library = candidate;
          return true;
        } finally {
          maintenance = false;
        }
      });
      win = new BrowserWindow({
        width: 1350,
        height: 900,
        minWidth: 880,
        minHeight: 620,
        backgroundColor: "#f7f6f1",
        title: "学习终端",
        autoHideMenuBar: true,
        webPreferences: {
          preload: path.join(__dirname, "preload.cjs"),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
        },
      });
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (e) => e.preventDefault());
      await win.loadFile(entry);
    })
    .catch((error) => {
      dialog.showErrorBox("无法启动学习终端", error.message);
      app.quit();
    });
app.on("second-instance", () => {
  if (win) {
    win.restore();
    win.focus();
  }
});
app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => {
  activeImport?.abort();
  ai?.cancelAll();
  learning?.cancelAll();
  review?.cancelAll();
});
app.on("will-quit", () => library?.close());
