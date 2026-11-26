import { useState } from "react";
import type { AgentRun, WebSource } from "./types";
export function WebSources({ sources = [] }: { sources?: WebSource[] }) {
  const [error, setError] = useState("");
  if (!sources.length) return null;
  return (
    <div className="web-sources">
      <strong>网络补充来源</strong>
      {sources.map((s, i) => (
        <button
          key={s.url}
          title={s.url}
          onClick={() => {
            setError("");
            void window.study.openWeb(s.url).catch((e) => setError(String(e)));
          }}
        >
          {s.id || `W${i + 1}`} · {s.title} ↗
        </button>
      ))}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
export function AgentEvidence({ run }: { run?: AgentRun }) {
  if (!run?.version) return null;
  const statuses = {
    used: "已使用联网搜索",
    not_reported: "已开启联网，接口未报告搜索证据",
    failed: "搜索未完整成功，请核对来源",
    off: "未开启联网",
  };
  return (
    <div className="agent-evidence">
      <p className="muted">
        {run.model} · {statuses[run.search.status]}
      </p>
      <WebSources sources={run.webSources} />
      <details>
        <summary>本次调用信息</summary>
        <p>
          耗时 {(run.elapsedMs / 1000).toFixed(1)} 秒 · 输入{" "}
          {run.usage.inputTokens ?? "未报告"} / 输出{" "}
          {run.usage.outputTokens ?? "未报告"} tokens · 思考{" "}
          {run.usage.reasoningTokens ?? "未报告"} tokens
        </p>
        <p>以下为实际发送的参数；是否执行以服务端实现为准。</p>
        <pre>{JSON.stringify(run.parameters, null, 2)}</pre>
      </details>
    </div>
  );
}
