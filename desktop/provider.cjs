const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const {
  describeModel,
  reasoningParameters,
  providerFor,
} = require("./model-catalog.cjs");
const { discoverModels } = require("./model-discovery.cjs");
const { requestPlan } = require("./native-tools.cjs");
const { normalizeResponse, readResponse } = require("./agent-response.cjs");

function endpointFor(base) {
  const url = new URL(String(base).trim());
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error("接口地址应为 HTTP 或 HTTPS 地址，凭据请填入密钥栏");
  const pathname = url.pathname.replace(/\/+$/, "");
  url.pathname = pathname.endsWith("/chat/completions")
    ? pathname
    : pathname + "/chat/completions";
  return url.href;
}
class Settings {
  constructor(directory, secure) {
    this.file = path.join(directory, "model-settings.json");
    this.secure = secure;
    this.catalogs = new Map();
    this.discoveryVersions = new Map();
  }
  raw() {
    if (!fs.existsSync(this.file)) return null;
    const data = JSON.parse(fs.readFileSync(this.file, "utf8"));
    const endpoint = endpointFor(data.baseURL),
      adapter = data.adapter || "auto";
    const inferred = describeModel(endpoint, data.model, undefined, adapter);
    const modelInfo =
      data.modelInfo?.source === "api"
        ? { ...inferred, ...data.modelInfo }
        : inferred;
    return { ...data, endpoint, adapter, modelInfo };
  }
  public() {
    const data = this.raw();
    return data
      ? {
          baseURL: data.baseURL,
          adapter: data.adapter,
          model: data.model,
          hasKey: !!data.secret,
          capabilities: data.capabilities || {},
          reasoning: data.reasoning || "default",
          modelInfo: data.modelInfo || describeModel(data.endpoint, data.model),
        }
      : {
          baseURL: "",
          adapter: "auto",
          model: "",
          hasKey: false,
          capabilities: {},
          reasoning: "default",
          modelInfo: describeModel("", ""),
        };
  }
  load() {
    const data = this.raw();
    if (!data) throw Error("请先配置并保存 AI 模型");
    if (!data.credentialId) {
      data.credentialId = randomUUID();
      this.write(data);
    }
    let key = "";
    try {
      if (data.secret)
        key = this.secure.decryptString(Buffer.from(data.secret, "base64"));
    } catch {
      throw Error("无法解密密钥，请重新输入并保存");
    }
    return { ...data, key, reasoning: data.reasoning || "default" };
  }
  credentials({ baseURL, key = "", clearKey = false, adapter = "auto" }) {
    const endpoint = endpointFor(baseURL);
    if (typeof key !== "string" || key.length > 4096 || /[\r\n]/.test(key))
      throw Error("密钥格式无效");
    const previous = this.raw();
    const resolved =
      key.trim() ||
      (!clearKey && previous?.endpoint === endpoint ? this.load().key : "");
    providerFor(endpoint, adapter);
    return { endpoint, key: resolved, adapter };
  }
  fingerprint({ endpoint, key, adapter = "auto" }) {
    return (
      endpoint +
      "|" +
      adapter +
      "|" +
      createHash("sha256").update(key).digest("hex")
    );
  }
  async discover(value, options) {
    const credentials = this.credentials(value),
      fingerprint = this.fingerprint(credentials);
    const version = Symbol();
    this.discoveryVersions.set(fingerprint, version);
    try {
      const catalog = await discoverModels(credentials, options);
      if (this.discoveryVersions.get(fingerprint) === version) {
        if (this.catalogs.size >= 12)
          this.catalogs.delete(this.catalogs.keys().next().value);
        this.catalogs.set(fingerprint, catalog);
      }
      return catalog;
    } finally {
      if (this.discoveryVersions.get(fingerprint) === version)
        this.discoveryVersions.delete(fingerprint);
    }
  }
  describe(value) {
    const credentials = this.credentials(value),
      previous = this.raw();
    const cached = this.catalogs
      .get(this.fingerprint(credentials))
      ?.find((m) => m.id === value.model);
    if (cached) return cached;
    if (
      previous?.endpoint === credentials.endpoint &&
      previous.model === value.model &&
      previous.adapter === credentials.adapter &&
      previous.modelInfo &&
      !value.key?.trim() &&
      !value.clearKey
    )
      return previous.modelInfo;
    return describeModel(
      credentials.endpoint,
      value.model,
      undefined,
      credentials.adapter,
    );
  }
  async choices(options) {
    const initial = this.raw(),
      revision = initial?.revision || "";
    if (!initial)
      return { settings: this.public(), revision, models: [], warning: "" };
    let models = [],
      warning = "";
    try {
      models = await this.discover(
        { baseURL: initial.baseURL, adapter: initial.adapter },
        options,
      );
    } catch (error) {
      warning = error.message;
    }
    if (this.raw()?.revision !== revision)
      throw Error("配置已更新，请刷新模型列表");
    const settings = this.public();
    if (!models.some((m) => m.id === settings.model))
      models.unshift(settings.modelInfo);
    return { settings, revision, models, warning };
  }
  select({ model, reasoning, revision }) {
    const config = this.load();
    if (config.revision !== revision) throw Error("配置已更新，请刷新模型列表");
    const available = this.catalogs.get(this.fingerprint(config)) || [];
    if (model !== config.model && !available.some((m) => m.id === model))
      throw Error("请从当前接口的模型列表选择模型");
    const settings = this.save({
      baseURL: config.baseURL,
      adapter: config.adapter,
      model,
      reasoning,
      key: "",
      clearKey: false,
    });
    return { settings, revision: this.raw().revision };
  }
  save({
    baseURL,
    model,
    key,
    clearKey = false,
    reasoning = "default",
    adapter = "auto",
  }) {
    const endpoint = endpointFor(baseURL);
    if (typeof model !== "string" || !model.trim() || model.length > 200)
      throw Error("请输入模型名称");
    if (
      key !== undefined &&
      (typeof key !== "string" || key.length > 4096 || /[\r\n]/.test(key))
    )
      throw Error("密钥格式无效");
    const previous = this.raw();
    const modelInfo = this.describe({
      baseURL,
      model: model.trim(),
      adapter,
      key,
      clearKey,
    });
    if (!modelInfo.levels.includes(reasoning))
      throw Error("当前模型不支持所选推理等级，请重新选择");
    const same =
      previous?.endpoint === endpoint &&
      previous?.model === model.trim() &&
      previous.adapter === adapter &&
      (previous.reasoning || "default") === reasoning;
    let secret = clearKey
      ? ""
      : previous?.endpoint === endpoint
        ? previous.secret
        : "";
    if (key?.trim()) {
      if (!this.secure.isEncryptionAvailable())
        throw Error("Windows 密钥存储暂不可用，请稍后重试");
      secret = this.secure.encryptString(key.trim()).toString("base64");
    }
    const data = {
      baseURL: String(baseURL).trim(),
      endpoint,
      model: model.trim(),
      adapter,
      secret,
      credentialId:
        previous?.endpoint === endpoint &&
        previous?.secret === secret &&
        previous?.credentialId
          ? previous.credentialId
          : randomUUID(),
      reasoning,
      modelInfo,
      revision: randomUUID(),
      capabilities:
        same && secret === previous.secret ? previous.capabilities : {},
    };
    this.write(data);
    return this.public();
  }
  write(data) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + ".new", JSON.stringify(data));
    fs.renameSync(this.file + ".new", this.file);
  }
  capability(kind, value, revision) {
    const data = this.raw();
    if (data?.revision === revision) {
      data.capabilities = { ...data.capabilities, [kind]: value };
      this.write(data);
    }
  }
}
async function completion(
  config,
  messages,
  {
    signal,
    json = false,
    timeout = 180000,
    search = false,
    detailed = false,
  } = {},
  fetcher = fetch,
) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const timer = setTimeout(abort, timeout);
  try {
    const headers = { "Content-Type": "application/json" };
    if (config.key) headers.Authorization = "Bearer " + config.key;
    const plan = requestPlan(config, messages, { json, search }),
      started = Date.now();
    const res = await fetcher(plan.endpoint, {
      method: "POST",
      headers: { ...headers, ...plan.headers },
      body: JSON.stringify(plan.body),
      signal: controller.signal,
      redirect: "error",
    });
    if (!res.ok) {
      const messages = {
        401: "认证失败，请检查 API Key",
        403: "接口拒绝访问，请检查权限",
        404: "接口或模型不存在，请检查地址和模型名",
        429: "请求过于频繁或额度不足，请稍后重试",
      };
      throw Object.assign(
        Error(
          messages[res.status] ||
            "接口返回 HTTP " + res.status + "，请检查模型功能和服务状态",
        ),
        { status: res.status },
      );
    }
    const data = await readResponse(res),
      result = normalizeResponse(data, {
        config,
        parameters: plan.parameters,
        search,
        elapsed: Date.now() - started,
      });
    return detailed ? result : result.answer;
  } catch (error) {
    if (signal?.aborted) throw Error("已取消请求");
    if (controller.signal.aborted) throw Error("请求超时，可以保留问题后重试");
    if (error instanceof TypeError || error instanceof SyntaxError)
      throw Error("连接失败或响应格式不兼容，请检查接口地址和网络");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
module.exports = { Settings, completion, endpointFor };
