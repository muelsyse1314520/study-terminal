import { useEffect, useRef, useState } from "react";
import {
  type ModelSettings as Settings,
  type Capability,
  type ModelInfo,
  type ModelPreset,
  reasoningLabels,
} from "./types";
const emptyInfo: ModelInfo = {
  id: "",
  name: "",
  levels: ["default"],
  source: "unknown",
  inputModalities: [],
};
export function ModelSettings({
  close,
  embedded = false,
}: {
  close: () => void;
  embedded?: boolean;
}) {
  const [data, setData] = useState<Settings | null>(null),
    [key, setKey] = useState(""),
    [clearKey, setClearKey] = useState(false);
  const [presets, setPresets] = useState<ModelPreset[]>([]),
    [provider, setProvider] = useState("deepseek");
  const [models, setModels] = useState<ModelInfo[]>([]),
    [manual, setManual] = useState(false),
    [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false),
    [discovering, setDiscovering] = useState(false),
    [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState(""),
    [listMessage, setListMessage] = useState("");
  const generation = useRef(0),
    description = useRef(0),
    alive = useRef(true);
  function invalidate() {
    generation.current++;
    description.current++;
    setDiscovering(false);
    setModels([]);
    setQuery("");
    setListMessage("");
    setMessage("");
  }
  async function discover(current = data, secret = key, clear = clearKey) {
    if (!current?.baseURL) return;
    const request = ++generation.current;
    setDiscovering(true);
    setListMessage("正在读取该接口的模型列表…");
    try {
      const found = await window.study.modelDiscover({
        baseURL: current.baseURL,
        adapter: current.adapter,
        key: secret,
        clearKey: clear,
      });
      if (!alive.current || request !== generation.current) return;
      setModels(found);
      setQuery("");
      const selected = found.find((m) => m.id === current.model);
      // Existing/manual aliases remain usable even when omitted from /models.
      const next =
        selected ||
        (!current.model
          ? found.find((m) => m.id === "deepseek-flash") || found[0]
          : null);
      setManual(!next);
      setListMessage(
        "已读取 " + found.length + " 个模型；列表由当前接口提供。",
      );
      if (next) {
        setData((value) =>
          value
            ? {
                ...value,
                model: next.id,
                modelInfo: next,
                reasoning: next.levels.includes(value.reasoning)
                  ? value.reasoning
                  : "default",
              }
            : value,
        );
        if (
          next.id !== current.model ||
          !next.levels.includes(current.reasoning)
        )
          setDirty(true);
      }
    } catch (e) {
      if (alive.current && request === generation.current) {
        setListMessage(String(e));
        if (!models.length) setManual(true);
      }
    } finally {
      if (alive.current && request === generation.current)
        setDiscovering(false);
    }
  }
  useEffect(() => {
    alive.current = true;
    Promise.all([window.study.modelGet(), window.study.modelCatalog()])
      .then(([saved, options]) => {
        if (!alive.current) return;
        setPresets(options);
        let choice = options.find(
          (p) =>
            p.baseURL &&
            saved.baseURL
              .replace(/\/$/, "")
              .replace(/\/chat\/completions$/, "") === p.baseURL,
        );
        if (!choice && saved.baseURL) {
          try {
            const hostname = new URL(saved.baseURL).hostname;
            choice = options.find(
              (p) => p.baseURL && new URL(p.baseURL).hostname === hostname,
            );
          } catch {
            /* keep custom */
          }
        }
        setProvider(saved.baseURL ? choice?.id || "custom" : "deepseek");
        const initial = saved.baseURL
          ? saved
          : { ...saved, baseURL: options[0].baseURL };
        setData(initial);
        setManual(!!initial.model);
        if (saved.baseURL && saved.hasKey) void discover(initial, "", false);
      })
      .catch((e) => {
        if (alive.current) setMessage(String(e));
      });
    return () => {
      alive.current = false;
      generation.current++;
      description.current++;
    };
  }, []);
  function changeProvider(id: string) {
    if (!data) return;
    invalidate();
    setProvider(id);
    setKey("");
    setClearKey(false);
    setManual(false);
    setDirty(true);
    setData({
      ...data,
      adapter: "auto",
      baseURL: presets.find((p) => p.id === id)?.baseURL || "",
      model: "",
      hasKey: false,
      capabilities: {},
      reasoning: "default",
      modelInfo: emptyInfo,
    });
  }
  function chooseModel(id: string) {
    if (!data) return;
    generation.current++;
    setDiscovering(false);
    if (discovering) setListMessage("已保留当前模型选择，可再次刷新列表。");
    description.current++;
    const info = models.find((m) => m.id === id) || emptyInfo;
    setData({
      ...data,
      model: id,
      modelInfo: info,
      reasoning: "default",
      capabilities: {},
    });
    setDirty(true);
    setMessage("");
  }
  async function describe() {
    if (!data) return;
    const request = ++description.current;
    try {
      const info = await window.study.modelDescribe({
        baseURL: data.baseURL,
        adapter: data.adapter,
        model: data.model,
        key,
        clearKey,
      });
      if (alive.current && description.current === request)
        setData((value) =>
          value
            ? {
                ...value,
                modelInfo: info,
                reasoning: info.levels.includes(value.reasoning)
                  ? value.reasoning
                  : "default",
              }
            : value,
        );
    } catch {
      /* Validation is shown when saving the incomplete draft. */
    }
  }
  async function save() {
    if (!data) return;
    generation.current++;
    setDiscovering(false);
    setBusy(true);
    setMessage("");
    try {
      setData(await window.study.modelSave({ ...data, key, clearKey }));
      setKey("");
      setClearKey(false);
      setDirty(false);
      setMessage("配置已保存");
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  const names = { text: "文字", image: "读图", json: "JSON" };
  async function test(kind: Capability) {
    setBusy(true);
    setMessage("正在发送内置测试样本…");
    try {
      const result = await window.study.modelTest(kind);
      setData((current) =>
        current
          ? { ...current, capabilities: result.settings.capabilities }
          : result.settings,
      );
      setMessage(names[kind] + " · " + result.message);
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  const visible = models.filter((m) =>
    (m.id + " " + m.name).toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <div className={embedded ? "embedded-model" : "veil"}>
      <section
        className={embedded ? "model-settings" : "modal model-settings"}
        role={embedded ? undefined : "dialog"}
        aria-label="模型设置"
      >
        <h2>AI 模型设置</h2>
        <p>选择厂商并填写密钥，自动读取模型列表，再选择模型与推理等级。</p>
        {data && (
          <>
            <label>
              模型厂商
              <select
                aria-label="模型厂商"
                value={provider}
                disabled={busy}
                onChange={(e) => changeProvider(e.target.value)}
              >
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              接口地址
              <input
                aria-label="接口地址"
                value={data.baseURL}
                readOnly={provider !== "custom"}
                disabled={busy}
                placeholder="https://服务地址/v1"
                onChange={(e) => {
                  invalidate();
                  setKey("");
                  setClearKey(false);
                  setManual(false);
                  setDirty(true);
                  setData({
                    ...data,
                    baseURL: e.target.value,
                    adapter: "auto",
                    hasKey: false,
                    model: "",
                    modelInfo: emptyInfo,
                    reasoning: "default",
                    capabilities: {},
                  });
                }}
              />
            </label>
            {provider === "custom" && (
              <label>
                接口参数协议
                <select
                  aria-label="接口参数协议"
                  value={data.adapter || "auto"}
                  disabled={busy}
                  onChange={(e) => {
                    invalidate();
                    setData({
                      ...data,
                      adapter: e.target.value,
                      modelInfo: emptyInfo,
                      reasoning: "default",
                    });
                    setDirty(true);
                  }}
                >
                  {[
                    ["auto", "自动识别官方地址"],
                    ["deepseek", "DeepSeek"],
                    ["qwen", "通义千问"],
                    ["zhipu", "智谱 GLM"],
                    ["openai", "OpenAI"],
                    ["custom", "通用 Chat Completions"],
                  ].map(([v, n]) => (
                    <option key={v} value={v}>
                      {n}
                    </option>
                  ))}
                </select>
                <small>中转服务请按其文档选择协议，再刷新模型列表。</small>
              </label>
            )}
            <label>
              API Key
              <input
                aria-label="API Key"
                type="password"
                autoComplete="off"
                value={key}
                disabled={busy}
                placeholder={
                  data.hasKey
                    ? "已加密保存，留空保留当前密钥"
                    : "输入当前厂商的密钥；本地服务可留空"
                }
                onChange={(e) => {
                  invalidate();
                  setKey(e.target.value);
                  setClearKey(false);
                  setData({
                    ...data,
                    reasoning: "default",
                    modelInfo: {
                      ...emptyInfo,
                      id: data.model,
                      name: data.model,
                    },
                    capabilities: {},
                  });
                  setDirty(true);
                }}
                onBlur={() => {
                  if (!busy && (key.trim() || (data.hasKey && !clearKey)))
                    void discover();
                }}
              />
            </label>
            <div className="model-list-actions">
              <button
                disabled={busy || discovering || !data.baseURL}
                onClick={() => void discover()}
              >
                {discovering ? "读取中…" : "刷新模型列表"}
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  setManual(!manual);
                  setQuery("");
                }}
              >
                {manual && models.length ? "从列表选择" : "手动填写模型"}
              </button>
            </div>
            <p className="muted" role="status">
              {listMessage ||
                "密钥输入完成后离开输入框，将向上方接口读取模型列表。"}
            </p>
            {manual ? (
              <label>
                模型名称
                <input
                  aria-label="模型名称"
                  value={data.model}
                  disabled={busy}
                  onChange={(e) => chooseModel(e.target.value)}
                  onBlur={describe}
                />
              </label>
            ) : (
              <>
                {models.length > 12 && (
                  <label>
                    筛选模型
                    <input
                      aria-label="筛选模型"
                      placeholder="输入名称查找"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </label>
                )}
                <label>
                  模型
                  <select
                    aria-label="模型"
                    value={data.model}
                    disabled={busy || !models.length}
                    onChange={(e) => chooseModel(e.target.value)}
                  >
                    <option value="" disabled>
                      {discovering ? "正在读取…" : "请先读取模型列表"}
                    </option>
                    {data.model &&
                      !visible.some((m) => m.id === data.model) && (
                        <option value={data.model}>
                          {data.model} · 当前选择
                        </option>
                      )}
                    {visible.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name === m.id ? m.id : m.name + " · " + m.id}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label>
              推理等级
              <select
                aria-label="推理等级"
                value={data.reasoning}
                disabled={busy || data.modelInfo.levels.length <= 1}
                onChange={(e) => {
                  setData({
                    ...data,
                    reasoning: e.target.value,
                    capabilities: {},
                  });
                  setDirty(true);
                }}
              >
                {data.modelInfo.levels.map((level) => (
                  <option key={level} value={level}>
                    {data.modelInfo.levelLabels?.[level] ||
                      reasoningLabels[level] ||
                      level}
                  </option>
                ))}
              </select>
            </label>
            <p className="muted">
              {data.modelInfo.levels.length <= 1
                ? "该模型未声明可调推理等级，将使用服务默认设置。"
                : data.modelInfo.source === "api"
                  ? "可选等级来自当前接口返回的模型信息。"
                  : "按已知模型能力提供常用等级，可通过文字测试确认接口支持。"}{" "}
              更高等级可能需要更长时间和更多用量。
            </p>
            <label className="check">
              <input
                type="checkbox"
                checked={clearKey}
                disabled={busy}
                onChange={(e) => {
                  invalidate();
                  setClearKey(e.target.checked);
                  if (e.target.checked) setKey("");
                  setData({
                    ...data,
                    reasoning: "default",
                    modelInfo: {
                      ...emptyInfo,
                      id: data.model,
                      name: data.model,
                    },
                    capabilities: {},
                  });
                  setDirty(true);
                }}
              />
              清除已保存密钥
            </label>
            <p className="muted">
              密钥仅发送给上方接口，由 Windows
              加密保存在本机。更换厂商或地址后请重新填写。
            </p>
            <div className="capabilities">
              {(["text", "image", "json"] as const).map((kind) => (
                <button
                  key={kind}
                  disabled={busy || dirty || !data.model}
                  onClick={() => test(kind)}
                >
                  测试{names[kind]} ·{" "}
                  {data.capabilities[kind] === "passed"
                    ? "通过"
                    : data.capabilities[kind] === "failed"
                      ? "待重试"
                      : "未测试"}
                </button>
              ))}
            </div>
            <div className="modal-actions">
              <button disabled={busy} onClick={close}>
                关闭
              </button>
              <button
                className="primary"
                disabled={busy || !data.model.trim() || !data.baseURL}
                onClick={save}
              >
                保存模型设置
              </button>
            </div>
          </>
        )}
        <p className="model-result" role="status">
          {message}
        </p>
      </section>
    </div>
  );
}
