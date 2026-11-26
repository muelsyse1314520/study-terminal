import { useEffect, useRef, useState } from "react";
import { type ModelChoices, reasoningLabels } from "./types";
type Props = {
  active: boolean;
  disabled: boolean;
  changed: () => void;
  busy: (value: boolean) => void;
  ready: (value: boolean) => void;
};
function selectedInfo(catalog: ModelChoices) {
  return (
    catalog.models.find((m) => m.id === catalog.settings.model) ||
    catalog.settings.modelInfo
  );
}
function canUse(catalog: ModelChoices) {
  return (
    !!catalog.settings.model &&
    selectedInfo(catalog).levels.includes(catalog.settings.reasoning)
  );
}
export function ChatModelPicker({
  active,
  disabled,
  changed,
  busy,
  ready,
}: Props) {
  const [catalog, setCatalog] = useState<ModelChoices | null>(null),
    [working, setWorking] = useState(false),
    [error, setError] = useState("");
  const version = useRef(0),
    alive = useRef(true);
  async function refresh() {
    const request = ++version.current;
    setWorking(true);
    busy(true);
    changed();
    setError("");
    try {
      const result = await window.study.modelChoices();
      if (alive.current && request === version.current) {
        setCatalog(result);
        ready(canUse(result));
      }
    } catch (e) {
      if (alive.current && request === version.current) {
        setError(String(e));
        ready(false);
      }
    } finally {
      if (alive.current && request === version.current) {
        setWorking(false);
        busy(false);
      }
    }
  }
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      version.current++;
    };
  }, []);
  useEffect(() => {
    if (active) void refresh();
  }, [active]);
  async function choose(model: string, reasoning: string) {
    if (!catalog) return;
    const request = ++version.current;
    setWorking(true);
    busy(true);
    changed();
    setError("");
    try {
      const result = await window.study.modelSelect({
        model,
        reasoning,
        revision: catalog.revision,
      });
      if (alive.current && request === version.current) {
        const next = { ...catalog, ...result };
        setCatalog(next);
        ready(canUse(next));
      }
    } catch (e) {
      if (alive.current && request === version.current) {
        setError(String(e));
        ready(false);
      }
    } finally {
      if (alive.current && request === version.current) {
        setWorking(false);
        busy(false);
      }
    }
  }
  const current = catalog?.settings,
    info = catalog ? selectedInfo(catalog) : undefined;
  const invalid =
    !!current?.model && !!info && !info.levels.includes(current.reasoning);
  return (
    <div className="chat-models">
      <div className="chat-model-row">
        <label>
          模型
          <select
            aria-label="问答模型"
            title={current?.model}
            disabled={disabled || working || !current?.model}
            value={current?.model || ""}
            onChange={(e) => void choose(e.target.value, "default")}
          >
            {!current?.model && (
              <option value="">{working ? "读取模型…" : "尚未绑定模型"}</option>
            )}
            {catalog?.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name === m.id ? m.id : m.name + " · " + m.id}
              </option>
            ))}
          </select>
        </label>
        <label>
          推理
          <select
            aria-label="问答推理等级"
            disabled={
              disabled ||
              working ||
              !info ||
              (!invalid && info.levels.length <= 1)
            }
            value={current?.reasoning || "default"}
            onChange={(e) =>
              current && void choose(current.model, e.target.value)
            }
          >
            {invalid && (
              <option value={current!.reasoning} disabled>
                {reasoningLabels[current!.reasoning] || current!.reasoning} ·
                需重新选择
              </option>
            )}
            {(info?.levels || ["default"]).map((level) => (
              <option key={level} value={level}>
                {info?.levelLabels?.[level] || reasoningLabels[level] || level}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="refresh-models"
          aria-label="刷新可用模型"
          title="刷新可用模型"
          disabled={disabled || working}
          onClick={() => void refresh()}
        >
          ↻
        </button>
      </div>
      {!working && catalog && !current?.model && (
        <p className="muted">请先在资料库的“AI 模型设置”中绑定接口。</p>
      )}
      {(error || invalid || catalog?.warning) && (
        <p className="model-warning" role="status">
          {error ||
            (invalid
              ? "已保存的推理等级不在当前模型列表中，请重新选择。"
              : catalog?.warning)}
        </p>
      )}
    </div>
  );
}
