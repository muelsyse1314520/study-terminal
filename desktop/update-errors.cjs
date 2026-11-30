function updateError(error, now = Date.now()) {
  if (error?.updateError) return error;
  const text = String(error?.message || error || "");
  const headers = error?.headers || error?.response?.headers || {};
  const header = (key) => {
    const value =
      typeof headers.get === "function" ? headers.get(key) : headers[key];
    if (value !== undefined && value !== null)
      return Array.isArray(value) ? value[0] : value;
    // electron-updater wraps HttpError; builder-util-runtime serializes headers
    // into its message. Read only the three named rate-limit headers, never
    // expose or persist the complete response/error text.
    const block = text.match(/Headers:\s*(\{[^]*?\})/i)?.[1];
    if (!block) return undefined;
    try {
      const parsed = JSON.parse(block);
      const item = parsed[key];
      return Array.isArray(item) ? item[0] : item;
    } catch {
      return undefined;
    }
  };
  const status = Number(
    error?.status ||
      error?.statusCode ||
      text.match(/\b(403|404|429|5\d\d)\b/)?.[1],
  );
  const retry = header("retry-after");
  const reset = Number(header("x-ratelimit-reset"));
  let retryAfterMs = 0,
    code = "network",
    message;
  if (
    status === 429 ||
    (status === 403 &&
      (String(header("x-ratelimit-remaining")) === "0" ||
        retry ||
        /rate limit|secondary rate|abuse detection/i.test(text)))
  ) {
    code = "rate_limit";
    retryAfterMs = retry
      ? /^\d+$/.test(String(retry))
        ? Number(retry) * 1000
        : Date.parse(retry) - now
      : reset > 0
        ? reset * 1000 - now
        : 60000;
    retryAfterMs = Math.max(
      1000,
      Math.min(Number.isFinite(retryAfterMs) ? retryAfterMs : 60000, 86400000),
    );
    message = "GitHub 请求受到限流，请等待冷却结束后再检查。";
  } else if (status === 403) {
    code = "forbidden";
    message = "更新服务拒绝访问（HTTP 403），请检查网络代理与仓库访问权限。";
  } else if (/checksum|sha512|signature/i.test(text)) {
    code = "checksum";
    message = "更新文件校验失败，请重新检查并下载；当前版本未改变。";
  } else if (/latest\.yml|ERR_UPDATER_CHANNEL_FILE_NOT_FOUND/.test(text)) {
    code = "manifest";
    message = "该发布缺少或无法读取更新描述文件，请检查发布附件与网络后重试。";
  } else if (status === 404 || /ERR_UPDATER_NO_PUBLISHED_VERSIONS/.test(text)) {
    code = "unavailable";
    message =
      "无法公开访问仓库或正式发布（HTTP 404），请确认仓库地址、可见性及正式 Release。";
  } else if (
    /CERT|certificate|SSL|TLS|signature/i.test(text + " " + error?.cause?.code)
  ) {
    code = "certificate";
    message = "更新连接的证书校验失败，请检查系统时间和网络代理。";
  } else if (/timeout|timed out|TimeoutError/i.test(text + " " + error?.name)) {
    code = "timeout";
    message = "更新检查超时，请稍后检查网络再试。";
  } else if (
    /ENOTFOUND|NAME_NOT_RESOLVED|EAI_AGAIN/.test(
      text + " " + error?.cause?.code,
    )
  ) {
    code = "dns";
    message = "无法解析更新服务器地址，请检查网络或代理。";
  } else if (status >= 500) {
    code = "server";
    message = `更新服务暂时不可用（HTTP ${status}），请稍后重试。`;
  } else if (
    /^(发布版本已变化|发布标签不是|当前发布不是|未获得完整更新文件|发布信息超出)/.test(
      text,
    )
  ) {
    code = "release";
    message = text.slice(0, 200);
  } else
    message = "更新连接未完成，请检查网络后重试。当前版本和学习资料未改变。";
  return Object.assign(new Error(message), {
    updateError: true,
    code,
    retryAfterMs,
  });
}
module.exports = { updateError };
