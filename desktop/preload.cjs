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
  "modelGet",
  "modelCatalog",
  "modelDiscover",
  "modelDescribe",
  "modelChoices",
  "modelSelect",
  "modelSave",
  "modelTest",
  "indexPage",
  "chatCreate",
  "chatThreads",
  "chatThread",
  "chatTurns",
  "chatPrepare",
  "chatSend",
  "chatCancel",
  "chatNote",
]) {
  api[method] = (...args) => ipcRenderer.invoke(method, ...args);
}
contextBridge.exposeInMainWorld("study", api);
