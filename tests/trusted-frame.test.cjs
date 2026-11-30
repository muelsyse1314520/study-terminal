const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const { isTrustedFrame } = require("../desktop/trusted-frame.cjs");

function fixture() {
  const entry = path.resolve(
    os.tmpdir(),
    "RUNNER~1",
    "独立安装 空格",
    "app.asar",
    "dist",
    "index.html",
  );
  const url = pathToFileURL(entry).href;
  const frame = { url };
  const contents = { mainFrame: frame };
  return {
    entry,
    url,
    frame,
    window: { webContents: contents },
    event: { sender: contents, senderFrame: frame },
  };
}

test("可信主窗口接受同一路径的波浪号编码形式，含中文和空格", () => {
  const f = fixture();
  for (const url of [
    f.url,
    f.url.replace(/%7E/gi, "~"),
    f.url.replace(/%7E/gi, "%7e"),
  ]) {
    f.frame.url = url;
    assert.equal(isTrustedFrame(f.event, f.window, f.entry), true, url);
  }
});

test("窗口与主框架身份、文件路径及导出路由仍严格隔离", () => {
  const f = fixture();
  assert.equal(
    isTrustedFrame({ ...f.event, sender: {} }, f.window, f.entry),
    false,
  );
  assert.equal(
    isTrustedFrame(
      { ...f.event, senderFrame: { url: f.url } },
      f.window,
      f.entry,
    ),
    false,
  );
  assert.equal(
    isTrustedFrame({ ...f.event, senderFrame: null }, f.window, f.entry),
    false,
  );
  const hash = "#export/session-one";
  f.frame.url = f.url.replace(/%7E/gi, "~") + hash;
  assert.equal(isTrustedFrame(f.event, f.window, f.entry, hash), true);
  assert.equal(isTrustedFrame(f.event, f.window, f.entry), false);
  assert.equal(
    isTrustedFrame(f.event, f.window, f.entry, "#export/session-two"),
    false,
  );
  for (const url of [
    "https://example.org/index.html",
    "not-a-url",
    "file:///C:/other/index.html",
    f.url + "?injected=1",
    f.url + "#unexpected",
    f.url.replace("index.html", "other.html"),
    f.url.replace("index.html", "%2Findex.html"),
    f.url.replace("index.html", "%00index.html"),
    f.url.replace("RUNNER", "DIFFERENT"),
  ]) {
    f.frame.url = url;
    assert.equal(isTrustedFrame(f.event, f.window, f.entry), false, url);
  }
});
