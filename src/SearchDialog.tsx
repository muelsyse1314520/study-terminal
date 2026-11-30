import { useEffect, useRef, useState } from "react";
import { Modal } from "./Modal";
import { AnswerContent } from "./AnswerContent";
import type { SearchResult } from "./workspace-types";
const labels: Record<string, string> = {
  all: "全部",
  document: "资料",
  page: "正文",
  note: "笔记",
  chat: "问答",
  summary: "知识点",
  exercise: "题目",
  question: "疑问",
};
export type Command = { label: string; hint: string; run: () => void };
export function SearchDialog({
  close,
  open,
  commands,
  indexMessage,
  retry,
}: {
  close: () => void;
  open: (r: SearchResult) => void;
  commands: Command[];
  indexMessage: string;
  retry: () => void;
}) {
  const [query, setQuery] = useState(""),
    [kind, setKind] = useState("all"),
    [results, setResults] = useState<SearchResult[]>([]),
    [selected, setSelected] = useState<SearchResult | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  const request = useRef(0),
    input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  useEffect(() => {
    const seq = ++request.current;
    setSelected(null);
    setError("");
    setLoading(!!query.trim());
    setResults([]);
    const timer = setTimeout(() => {
      if (!query.trim()) {
        setLoading(false);
        return;
      }
      window.study
        .workspaceSearch(query, kind)
        .then((r) => {
          if (seq === request.current) setResults(r);
        })
        .catch((e) => {
          if (seq === request.current) setError(String(e));
        })
        .finally(() => {
          if (seq === request.current) setLoading(false);
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      request.current++;
    };
  }, [query, kind]);
  return (
    <Modal title="搜索与快捷操作" close={close} className="search-dialog">
      <div className="search-input-row">
        <input
          ref={input}
          aria-label="搜索全部学习内容"
          maxLength={200}
          placeholder="搜索资料、笔记、问答、知识点…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <kbd>Ctrl K</kbd>
      </div>
      <div className="search-kinds" aria-label="搜索范围">
        {Object.entries(labels).map(([key, label]) => (
          <button
            key={key}
            aria-pressed={kind === key}
            className={kind === key ? "chosen" : ""}
            onClick={() => setKind(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {!query.trim() ? (
        <div className="command-list">
          {commands.map((c) => (
            <button
              key={c.label}
              onClick={() => {
                close();
                c.run();
              }}
            >
              <strong>{c.label}</strong>
              <small>{c.hint}</small>
              <span>↵</span>
            </button>
          ))}
        </div>
      ) : (
        <div className={"search-columns " + (selected ? "with-preview" : "")}>
          <div className="search-results" aria-label="搜索结果">
            <p role="status" className="muted">
              {loading
                ? "正在查找…"
                : results.length
                  ? `${results.length} 条结果 · 每类最多 25 条，可缩小范围`
                  : "没有匹配内容，试试更短的关键词。"}
            </p>
            {results.map((r) => (
              <button
                key={r.kind + r.id}
                className={selected === r ? "chosen" : ""}
                onClick={() => setSelected(r)}
              >
                <small>
                  {labels[r.kind]} · {r.documentName || "独立疑问"}
                </small>
                <strong>{r.title}</strong>
                <span>{r.text}</span>
              </button>
            ))}
          </div>
          {selected && (
            <section className="search-preview">
              <div className="section-title">
                <small>{labels[selected.kind]}预览</small>
                <button onClick={() => setSelected(null)}>收起预览</button>
              </div>
              <h3>{selected.title}</h3>
              <AnswerContent
                turn={{ answer: selected.body, citations: [] }}
                locate={() => {}}
              />
              <button className="primary" onClick={() => open(selected)}>
                {selected.kind === "question" ? "打开疑问" : "打开来源"}
              </button>
            </section>
          )}
        </div>
      )}
      <footer className="search-footer">
        <small>
          {indexMessage || "搜索在本机进行，不调用 AI"} · 扫描图片需另行识别文字
        </small>
        <button onClick={retry}>重建未完成索引</button>
      </footer>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </Modal>
  );
}
