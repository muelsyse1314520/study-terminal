const semver = require("semver");
const releaseURL =
  "https://api.github.com/repos/muelsyse1314520/study-terminal/releases/latest";
async function readRelease(fetcher) {
  const response = await fetcher(releaseURL, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "Study-Terminal",
    },
    signal: AbortSignal.timeout(20000),
  });
  if (response.status === 404) throw Error("仓库尚无可访问的公开正式版本");
  if ([403, 429].includes(response.status))
    throw Error("GitHub 暂时限流，请稍后再检查");
  if (!response.ok)
    throw Error("无法读取发布信息（HTTP " + response.status + "）");
  const reader = response.body.getReader();
  let size = 0;
  const parts = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024 * 1024) throw Error("发布信息超出大小限制");
      parts.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const data = JSON.parse(Buffer.concat(parts).toString("utf8"));
  const version = semver.valid(String(data.tag_name || "").replace(/^v/, ""));
  if (!version) throw Error("发布标签不是有效版本号");
  if (data.draft || data.prerelease || semver.prerelease(version))
    throw Error("当前发布不是稳定版本");
  const assets = Array.isArray(data.assets) ? data.assets : [];
  return {
    version,
    notes: String(data.body || "此版本暂无更新说明。").slice(0, 64000),
    date: String(data.published_at || ""),
    ready:
      assets.some((a) => a.name === "latest.yml") &&
      assets.some(
        (a) => a.name === `Study-Terminal-${version}-Windows-x64.exe`,
      ),
  };
}
function message(error) {
  const text = String(error?.message || error);
  if (/checksum|sha512|signature/i.test(text))
    return "更新文件校验失败，请重新检查并下载；当前版本未改变。";
  if (/latest.yml|ERR_UPDATER_CHANNEL_FILE_NOT_FOUND/.test(text))
    return "该发布缺少更新描述文件，请等待维护者补齐后重试。";
  if (/网络|发布|版本|限流|稳定|HTTP|大小限制/.test(text))
    return text.slice(0, 300);
  return "更新操作未完成，请检查网络后重试。当前版本和学习资料未改变。";
}
class UpdateService {
  constructor({
    updater,
    currentVersion,
    supported,
    loadRelease,
    canInstall,
    confirmInstall,
    verifyInstaller = async () => {},
  }) {
    Object.assign(this, {
      updater,
      loadRelease,
      canInstall,
      confirmInstall,
      verifyInstaller,
    });
    this.value = {
      currentVersion,
      supported,
      phase: "idle",
      release: null,
      progress: null,
      error: "",
      checkedAt: null,
    };
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.autoRunAppAfterInstall = true;
    updater.disableWebInstaller = true;
    updater.on("download-progress", (p) => {
      if (this.value.phase === "downloading")
        this.value.progress = {
          percent: Math.max(0, Math.min(100, p.percent || 0)),
          total: p.total || 0,
          transferred: p.transferred || 0,
          bytesPerSecond: p.bytesPerSecond || 0,
        };
    });
    // Check/download errors are handled by their promises. Installation can emit
    // an asynchronous error after quitAndInstall has returned.
    updater.on("error", () => {
      if (this.value.phase === "installing") {
        this.value.phase = "installFailed";
        this.value.error =
          "安装程序未能启动，软件可能退出。请重新打开软件后检查更新重试。";
      }
    });
  }
  status() {
    return structuredClone(this.value);
  }
  async check() {
    if (
      this.lock ||
      ["downloaded", "installing", "installFailed"].includes(this.value.phase)
    )
      return this.status();
    this.lock = true;
    Object.assign(this.value, {
      phase: "checking",
      error: "",
      release: null,
      progress: null,
    });
    try {
      const release = await this.loadRelease();
      Object.assign(this.value, {
        release,
        phase: semver.gt(release.version, this.value.currentVersion)
          ? "available"
          : "current",
        checkedAt: new Date().toISOString(),
      });
    } catch (e) {
      Object.assign(this.value, { phase: "error", error: message(e) });
    } finally {
      this.lock = false;
    }
    return this.status();
  }
  async download() {
    if (this.lock) return this.status();
    if (!this.value.supported)
      throw Error("请使用 Windows 打包安装版进行应用内更新");
    if (this.value.phase !== "available" || !this.value.release?.ready)
      throw Error("请先检查更新，确认发布文件齐全");
    this.lock = true;
    this.cancelled = false;
    this.token = null;
    Object.assign(this.value, {
      phase: "downloading",
      error: "",
      progress: null,
    });
    try {
      // Revalidate against the framework's manifest before downloading. The
      // framework verifies SHA-512 and (when configured) publisher signatures.
      const result = await this.updater.checkForUpdates();
      this.token = result?.cancellationToken;
      if (this.cancelled) {
        this.token?.cancel();
        return this.status();
      }
      if (
        !result?.isUpdateAvailable ||
        result.updateInfo.version !== this.value.release.version
      )
        throw Error("发布版本已变化，请重新检查更新");
      const files = await this.updater.downloadUpdate(this.token);
      if (!this.cancelled) {
        if (!files?.length) throw Error("未获得完整更新文件");
        this.value.phase = "downloaded";
        this.value.progress = null;
      }
    } catch (e) {
      if (!this.cancelled) {
        this.value.phase = "error";
        this.value.error = message(e);
      }
    } finally {
      if (this.cancelled) {
        this.value.phase = "available";
        this.value.progress = null;
      }
      this.token = null;
      this.lock = false;
    }
    return this.status();
  }
  async cancel() {
    if (this.lock && ["downloading", "cancelling"].includes(this.value.phase)) {
      this.cancelled = true;
      this.value.phase = "cancelling";
      this.token?.cancel();
    }
    return this.status();
  }
  async install() {
    if (this.lock) return this.status();
    if (this.value.phase !== "downloaded") throw Error("请先完整下载更新");
    if (!this.canInstall())
      throw Error("请等待当前导入、生成、判分或导出任务完成");
    this.lock = true;
    try {
      if (!(await this.confirmInstall())) return this.status();
      try {
        await this.verifyInstaller();
      } catch {
        this.value.phase = "error";
        this.value.error = "安装文件已丢失或不可读，请重新检查并下载更新。";
        return this.status();
      }
      if (!this.canInstall()) throw Error("仍有学习任务进行中，请完成后重试");
      this.value.phase = "installing";
      this.value.error = "";
      this.updater.quitAndInstall(false, true);
    } catch (e) {
      if (this.value.phase === "installing") {
        this.value.phase = "installFailed";
        this.value.error = "安装程序启动失败，请重新打开软件后检查更新重试。";
      } else {
        this.value.phase = "downloaded";
        this.value.error = message(e);
      }
    } finally {
      this.lock = false;
    }
    return this.status();
  }
}
module.exports = { UpdateService, readRelease, releaseURL };
