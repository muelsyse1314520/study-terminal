const { BrowserWindow, dialog, ipcMain } = require("electron");
const fs = require("node:fs/promises"),
  path = require("node:path");
const { randomUUID } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { summarySnapshot, summaryMarkdown } = require("./summary-export.cjs");
function attachExports(handle, getLibrary, getWindow, entry) {
  const sessions = new Map();
  let busy = false;
  function session(event, id) {
    const s = sessions.get(id);
    if (
      !s ||
      event.sender !== s.window.webContents ||
      event.senderFrame?.url !== pathToFileURL(entry).href + "#export/" + id
    )
      throw Error("未知导出窗口");
    return s;
  }
  ipcMain.handle("exportRead", (event, id) => session(event, id).snapshot);
  ipcMain.handle("exportReady", (event, id, error) => {
    const s = session(event, id);
    error ? s.reject(Error("导出排版失败")) : s.resolve();
  });
  handle("learningExport", async (doc, ids, format) => {
    if (busy) throw Error("已有导出进行中");
    if (!["pdf", "md"].includes(format)) throw Error("导出格式无效");
    busy = true;
    let window, id, timer;
    try {
      const snapshot = summarySnapshot(getLibrary(), doc, ids);
      const chosen = await dialog.showSaveDialog(getWindow(), {
        title: "导出知识点总结",
        defaultPath:
          snapshot.title.replace(/[<>:"/\\|?*]/g, "-") + "." + format,
        filters: [
          {
            name: format === "pdf" ? "PDF 文档" : "Markdown 文档",
            extensions: [format],
          },
        ],
      });
      if (chosen.canceled) return false;
      if (path.extname(chosen.filePath).toLowerCase() !== "." + format)
        throw Error("文件扩展名应为 ." + format);
      let bytes;
      if (format === "md")
        bytes = Buffer.from(summaryMarkdown(snapshot), "utf8");
      else {
        id = randomUUID();
        window = new BrowserWindow({
          show: false,
          width: 1000,
          height: 900,
          webPreferences: {
            preload: path.join(__dirname, "preload.cjs"),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
          },
        });
        window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
        window.webContents.on("will-navigate", (e) => e.preventDefault());
        const ready = new Promise((resolve, reject) => {
          sessions.set(id, { window, snapshot, resolve, reject });
          timer = setTimeout(
            () => reject(Error("导出排版超时，请重试")),
            45000,
          );
        });
        // Observe rejection immediately, including load failures before the wait.
        ready.catch(() => {});
        await window.loadFile(entry, { hash: "export/" + id });
        await ready;
        bytes = await window.webContents.printToPDF({
          printBackground: true,
          pageSize: "A4",
          preferCSSPageSize: true,
          margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 },
        });
      }
      const temporary = chosen.filePath + "." + randomUUID() + ".tmp";
      try {
        await fs.writeFile(temporary, bytes);
        await fs.rename(temporary, chosen.filePath);
      } finally {
        await fs.rm(temporary, { force: true });
      }
      return true;
    } finally {
      clearTimeout(timer);
      if (id) sessions.delete(id);
      window?.destroy();
      busy = false;
    }
  });
  return {
    get busy() {
      return busy;
    },
  };
}
module.exports = { attachExports };
