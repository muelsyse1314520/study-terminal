const path = require("node:path");
const { fileURLToPath } = require("node:url");
function isTrustedFrame(event, window, entry, hash = "") {
  try {
    const contents = window?.webContents;
    if (
      !contents ||
      event?.sender !== contents ||
      !event.senderFrame ||
      event.senderFrame !== contents.mainFrame
    )
      return false;
    const url = new URL(event.senderFrame.url);
    // Chromium leaves ~ unescaped; Node's pathToFileURL may encode it as %7E.
    // Compare decoded local paths, retaining exact window, frame and route checks.
    return (
      url.protocol === "file:" &&
      url.search === "" &&
      url.hash === hash &&
      fileURLToPath(url) === path.resolve(entry)
    );
  } catch {
    return false;
  }
}
module.exports = { isTrustedFrame };
