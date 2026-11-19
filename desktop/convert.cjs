const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const os = require("node:os");

async function convert(source, office, signal) {
  await fs.access(office).catch(() => {
    throw Error("转换组件缺失，请运行 npm run prepare:office 或重新安装。");
  });
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "study-office-"));
  try {
    signal.throwIfAborted();
    const input = path.join(scratch, "slides.pptx");
    await fs.writeFile(input, source);
    await new Promise((resolve, reject) => {
      const child = spawn(
        office,
        [
          "-env:UserInstallation=" +
            pathToFileURL(path.join(scratch, "profile")).href,
          "--headless",
          "--nologo",
          "--norestore",
          "--convert-to",
          "pdf:impress_pdf_Export",
          "--outdir",
          scratch,
          input,
        ],
        { windowsHide: true, stdio: "ignore" },
      );
      let stopped = "";
      function stop(reason) {
        stopped = reason;
        if (child.pid)
          spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
            windowsHide: true,
            stdio: "ignore",
          });
      }
      const abort = () => stop("已取消导入");
      const timer = setTimeout(
        () => stop("转换超时，可以打开原件检查后再试"),
        180000,
      );
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      function cleanup() {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
      }
      child.once("error", (error) => {
        cleanup();
        reject(error);
      });
      child.once("close", (code) => {
        cleanup();
        if (code === 0 && !stopped) resolve();
        else reject(Error(stopped || "课件转换失败"));
      });
    });
    return await fs.readFile(path.join(scratch, "slides.pdf"));
  } finally {
    await fs.rm(scratch, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 150,
    });
  }
}
module.exports = { convert };
