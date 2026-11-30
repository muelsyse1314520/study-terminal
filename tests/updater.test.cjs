const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const {
  UpdateService,
  readRelease,
  releaseURL,
  readPublicRelease,
} = require("../desktop/updater.cjs");
const release = {
  version: "0.6.0",
  notes: "## 更新\n中文 **说明**",
  date: "2026-12-01",
  ready: true,
};
function setup(options = {}) {
  const updater = new EventEmitter();
  let installs = 0,
    downloads = 0,
    checks = 0;
  updater.checkForUpdates = async () => {
    checks++;
    return {
      updateInfo: { version: "0.6.0" },
      isUpdateAvailable: true,
      cancellationToken: {
        cancel() {
          this.cancelled = true;
        },
      },
    };
  };
  updater.downloadUpdate = async () => {
    downloads++;
    updater.emit("download-progress", {
      percent: 70,
      total: 100,
      transferred: 70,
      bytesPerSecond: 10,
    });
    return ["verified.exe"];
  };
  updater.quitAndInstall = () => {
    installs++;
  };
  const service = new UpdateService({
    updater,
    currentVersion: "0.5.0",
    supported: true,
    loadRelease: async () => release,
    canInstall: () => true,
    confirmInstall: async () => true,
    cooldown: 0,
    ...options,
  });
  return { service, updater, counts: () => ({ installs, downloads, checks }) };
}
test("版本检查仅查询说明，下载与安装必须分别主动触发", async () => {
  const { service, updater, counts } = setup();
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.allowPrerelease, false);
  await service.check();
  assert.equal(service.status().phase, "available");
  assert.equal(service.status().release.notes, release.notes);
  assert.deepEqual(counts(), { installs: 0, downloads: 0, checks: 0 });
  await assert.rejects(() => service.install(), /下载/);
  await service.download();
  assert.equal(service.status().phase, "downloaded");
  assert.equal(counts().installs, 0);
  await service.install();
  assert.equal(counts().installs, 1);
});
test("无更新、缺少发布文件、开发运行与离线可恢复", async () => {
  for (const version of ["0.4.0", "0.5.0"]) {
    const { service } = setup({
      loadRelease: async () => ({ ...release, version }),
    });
    await service.check();
    assert.equal(service.status().phase, "current");
  }
  const { service } = setup({
    loadRelease: async () => ({ ...release, ready: false }),
  });
  await service.check();
  await assert.rejects(() => service.download(), /发布文件/);
  const dev = setup({ supported: false }).service;
  await dev.check();
  await assert.rejects(() => dev.download(), /安装版/);
  let offline = true;
  const retry = setup({
    loadRelease: async () => {
      if (offline) throw Error("network");
      return release;
    },
  }).service;
  await retry.check();
  assert.equal(retry.status().phase, "error");
  offline = false;
  await retry.check();
  assert.equal(retry.status().phase, "available");
});
test("取消与并发请求不会安装残留下载，校验失败不可安装", async () => {
  const { service, updater, counts } = setup();
  let resolve;
  updater.checkForUpdates = () => new Promise((r) => (resolve = r));
  await service.check();
  const download = service.download();
  await service.cancel();
  await service.check();
  resolve({
    updateInfo: { version: "0.6.0" },
    isUpdateAvailable: true,
    cancellationToken: { cancel() {} },
  });
  await download;
  assert.equal(service.status().phase, "available");
  assert.equal(counts().downloads, 0);
  updater.checkForUpdates = async () => ({
    updateInfo: { version: "0.6.0" },
    isUpdateAvailable: true,
  });
  updater.downloadUpdate = async () => {
    throw Error("sha512 checksum mismatch");
  };
  await service.download();
  assert.equal(service.status().phase, "error");
  await assert.rejects(() => service.install(), /下载/);
});
test("重启安装前再次检查任务，取消确认不退出，启动失败提示重开软件", async () => {
  let busy = false,
    confirmed = false;
  const { service, updater, counts } = setup({
    canInstall: () => !busy,
    confirmInstall: async () => confirmed,
  });
  await service.check();
  await service.download();
  await service.install();
  assert.equal(service.status().phase, "downloaded");
  assert.equal(counts().installs, 0);
  busy = true;
  await assert.rejects(() => service.install(), /任务/);
  busy = false;
  confirmed = true;
  updater.quitAndInstall = () => updater.emit("error", Error("spawn failed"));
  await service.install();
  assert.equal(service.status().phase, "installFailed");
  assert.match(service.status().error, /重新打开/);
  await assert.rejects(() => service.install(), /下载/);
});
test("GitHub 仅读取固定仓库公开稳定发布，限流/畸形版本有明确错误", async () => {
  const fixture = {
    tag_name: "v0.6.0",
    draft: false,
    prerelease: false,
    body: "说明",
    published_at: "2026-12-01",
    assets: [
      { name: "latest.yml" },
      { name: "Study-Terminal-0.6.0-Windows-x64.exe" },
    ],
  };
  const load = (body) =>
    readRelease(async (url, opts) => {
      assert.equal(url, releaseURL);
      assert.equal(opts.headers.Authorization, undefined);
      return new Response(JSON.stringify(body));
    });
  assert.equal((await load(fixture)).ready, true);
  assert.equal((await load({ ...fixture, assets: [] })).ready, false);
  await assert.rejects(() => load({ ...fixture, prerelease: true }), /稳定/);
  await assert.rejects(
    () => load({ ...fixture, tag_name: "commit-sha" }),
    /版本/,
  );
  await assert.rejects(
    () => readRelease(async () => new Response("", { status: 403 })),
    /拒绝/,
  );
});

test("403 不冒充限流，真正限流保留重试时间", async () => {
  await assert.rejects(
    () =>
      readRelease(
        async () =>
          new Response("", {
            status: 403,
            headers: { "x-ratelimit-remaining": "58" },
          }),
      ),
    (e) => !/限流/.test(e.message) && /拒绝/.test(e.message),
  );
  await assert.rejects(
    () =>
      readRelease(
        async () =>
          new Response("", {
            status: 403,
            headers: { "x-ratelimit-remaining": "0", "retry-after": "90" },
          }),
      ),
    (e) => /限流/.test(e.message) && e.retryAfterMs === 90000,
  );
});

test("公开更新清单有效时说明接口失败不阻止升级，缺失文件不可下载", async () => {
  const updater = {
    checkForUpdates: async () => ({
      updateInfo: {
        version: "0.6.0",
        files: [
          {
            url: "Study-Terminal-0.6.0-Windows-x64.exe",
            sha512: Buffer.alloc(64).toString("base64"),
          },
        ],
      },
    }),
  };
  const result = await readPublicRelease(
    updater,
    async () => new Response("", { status: 403 }),
  );
  assert.equal(result.version, "0.6.0");
  assert.equal(result.ready, true);
  assert.match(result.warning, /说明/);
  updater.checkForUpdates = async () => ({
    updateInfo: { version: "0.6.0", files: [] },
  });
  assert.equal(
    (
      await readPublicRelease(
        updater,
        async () => new Response("", { status: 404 }),
      )
    ).ready,
    false,
  );
});

test("检查缓存合并重复点击，冷却期后才重新联网", async () => {
  let time = 1000,
    calls = 0;
  const { service } = setup({
    cooldown: 30000,
    clock: () => time,
    loadRelease: async () => {
      calls++;
      return release;
    },
  });
  await Promise.all([service.check(), service.check()]);
  await service.check();
  assert.equal(calls, 1);
  assert.equal(service.status().nextCheckAt, 31000);
  time = 31001;
  await service.check();
  assert.equal(calls, 2);
});

test("真实框架包装的 HTTP 错误保留限流证据，下载阶段也遵守冷却", async () => {
  const { createHttpError } = require("builder-util-runtime");
  const { updateError } = require("../desktop/update-errors.cjs");
  const raw = createHttpError(
    {
      statusCode: 403,
      statusMessage: "Forbidden",
      headers: { "x-ratelimit-remaining": "0", "retry-after": "120" },
    },
    "rate limited",
  );
  const wrapped = new Error(
    "Cannot parse release feed: " +
      new Error("Latest version: " + raw.stack).stack,
  );
  assert.equal(updateError(wrapped).code, "rate_limit");
  assert.equal(updateError(wrapped).retryAfterMs, 120000);
  const { service, updater } = setup({ clock: () => 1000 });
  await service.check();
  updater.checkForUpdates = async () => {
    throw raw;
  };
  await service.download();
  assert.equal(service.status().nextCheckAt, 121000);
});
test("安装前缓存不可读允许重新检查下载，不调用安装器", async () => {
  const { service, counts } = setup({
    verifyInstaller: async () => {
      throw Error("ENOENT");
    },
  });
  await service.check();
  await service.download();
  await service.install();
  assert.equal(service.status().phase, "error");
  assert.match(service.status().error, /重新检查并下载/);
  assert.equal(counts().installs, 0);
  await service.check();
  assert.equal(service.status().phase, "available");
});
