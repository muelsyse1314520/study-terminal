const { contextBridge, ipcRenderer } = require("electron");
const api = {};
for (const method of [
  "list",
  "pdf",
  "notes",
  "annotate",
  "edit",
  "remove",
  "progress",
  "original",
  "import",
  "cancel",
  "backup",
  "restore",
]) {
  api[method] = (...args) => ipcRenderer.invoke(method, ...args);
}
contextBridge.exposeInMainWorld("study", api);
