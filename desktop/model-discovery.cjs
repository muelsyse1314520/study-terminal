const { describeModel } = require("./model-catalog.cjs");
async function discoverModels(
  { endpoint, key, adapter },
  { fetcher = fetch, timeout = 15000 } = {},
) {
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), timeout);
  const url = endpoint.replace(/\/chat\/completions$/, "") + "/models";
  try {
    const headers = { Accept: "application/json" };
    if (key) headers.Authorization = "Bearer " + key;
    const response = await fetcher(url, {
      headers,
      method: "GET",
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok) {
      const errors = {
        401: "认证失败，请检查 API Key 和厂商",
        403: "密钥无权读取模型列表，可手动填写模型名称",
        404: "此接口不提供模型列表，可手动填写模型名称",
        429: "读取模型列表过于频繁，请稍后重试",
      };
      throw Error(
        errors[response.status] || "读取模型列表失败，HTTP " + response.status,
      );
    }
    const body = await response.json();
    if (!Array.isArray(body.data))
      throw Error("接口未返回兼容的模型列表，可手动填写模型名称");
    const found = new Set(),
      result = [];
    for (const item of body.data.slice(0, 3000)) {
      if (
        typeof item?.id !== "string" ||
        !item.id.trim() ||
        item.id.length > 200 ||
        found.has(item.id)
      )
        continue;
      found.add(item.id);
      result.push(describeModel(endpoint, item.id, item, adapter));
    }
    if (!result.length) throw Error("接口没有返回可用模型，可手动填写模型名称");
    return result.sort((a, b) => a.id.localeCompare(b.id));
  } catch (error) {
    if (controller.signal.aborted)
      throw Error("读取模型列表超时，可稍后刷新或手动填写");
    if (error instanceof TypeError || error instanceof SyntaxError)
      throw Error("模型列表连接失败或格式不兼容，可手动填写模型名称");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
module.exports = { discoverModels };
