import { useEffect, useState } from "react";
import type {
  QuestionDraft,
  StudyQuestion,
  StudyLocation,
} from "./review-types";
import { AnswerContent } from "./AnswerContent";
export const reviewChanged = () =>
  window.dispatchEvent(new Event("study-review-updated"));
export const openStudyQuestion = (draft: QuestionDraft) =>
  window.dispatchEvent(new CustomEvent("study-question", { detail: draft }));
export function QuestionComposer({
  notify,
}: {
  notify: (message: string) => void;
}) {
  const [draft, setDraft] = useState<QuestionDraft | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const open = (e: Event) => {
      setDraft((e as CustomEvent<QuestionDraft>).detail);
      setError("");
    };
    window.addEventListener("study-question", open);
    return () => window.removeEventListener("study-question", open);
  }, []);
  if (!draft) return null;
  return (
    <div className="veil">
      <form
        className="modal question-editor"
        aria-label="疑问编辑"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await window.study.questionSave(draft);
            reviewChanged();
            setDraft(null);
            notify("疑问已保存");
          } catch (e) {
            setError(String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2>{draft.id ? "整理疑问" : "记录疑问"}</h2>
        <label>
          疑问标题
          <input
            aria-label="疑问标题"
            autoFocus
            maxLength={300}
            required
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          />
        </label>
        <label>
          问题正文
          <textarea
            aria-label="问题正文"
            maxLength={16000}
            value={draft.body || ""}
            onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          />
        </label>
        {draft.source.excerpt && (
          <details>
            <summary>来源摘要</summary>
            <blockquote>{draft.source.excerpt}</blockquote>
          </details>
        )}
        <label>
          我的理解
          <textarea
            aria-label="我的理解"
            placeholder="写下解答、推导或仍需确认的地方，支持 Markdown 和公式。"
            maxLength={16000}
            value={draft.resolution || ""}
            onChange={(e) => setDraft({ ...draft, resolution: e.target.value })}
          />
        </label>
        <label>
          状态
          <select
            value={draft.status || "open"}
            onChange={(e) =>
              setDraft({
                ...draft,
                status: e.target.value as StudyQuestion["status"],
              })
            }
          >
            <option value="open">未解决</option>
            <option value="resolved">已解决</option>
            <option value="archived">已归档</option>
          </select>
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="learning-actions">
          <button type="button" disabled={busy} onClick={() => setDraft(null)}>
            取消
          </button>
          <button className="primary" disabled={busy}>
            {busy ? "保存中…" : "保存疑问"}
          </button>
        </div>
      </form>
    </div>
  );
}
export function StudyQuestions({
  items,
  locate,
  updated,
}: {
  items: StudyQuestion[];
  locate: StudyLocation;
  updated: () => void;
}) {
  const [status, setStatus] = useState("open"),
    [query, setQuery] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState("");
  const visible = items.filter(
    (q) =>
      (!status || q.status === status) &&
      (!query || (q.title + " " + q.body + " " + q.resolution).includes(query)),
  );
  async function change(q: StudyQuestion, status: StudyQuestion["status"]) {
    setBusy(q.id);
    try {
      await window.study.questionSave({ ...q, status });
      updated();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy("");
    }
  }
  return (
    <section className="question-list">
      <div className="review-filters">
        <select
          aria-label="疑问状态"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="open">未解决</option>
          <option value="resolved">已解决</option>
          <option value="archived">已归档</option>
          <option value="">全部状态</option>
        </select>
        <input
          aria-label="搜索疑问"
          placeholder="搜索疑问或解释"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          onClick={() =>
            openStudyQuestion({ title: "", source: { kind: "free" } })
          }
        >
          新增疑问
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!visible.length && (
        <div className="review-empty">
          这里还没有疑问。阅读、问答和练习中的“记录疑问”也会汇集到这里。
        </div>
      )}
      {visible.map((q) => (
        <article className="learning-card" key={q.id}>
          <div className="learning-actions">
            <h3>{q.title}</h3>
            <small>
              {q.status === "open"
                ? "未解决"
                : q.status === "resolved"
                  ? "已解决"
                  : "已归档"}
            </small>
          </div>
          <AnswerContent
            turn={{ answer: q.body, citations: [] }}
            locate={() => {}}
          />
          {q.resolution && (
            <div className="question-resolution">
              <strong>我的理解</strong>
              <AnswerContent
                turn={{ answer: q.resolution, citations: [] }}
                locate={() => {}}
              />
            </div>
          )}
          {q.source.excerpt && (
            <details>
              <summary>提问时的来源摘要</summary>
              <blockquote>{q.source.excerpt}</blockquote>
            </details>
          )}
          <div className="learning-actions">
            <button onClick={() => openStudyQuestion(q)}>继续整理</button>
            {q.source.doc && q.source.anchor && (
              <button onClick={() => locate(q.source.doc!, q.source.anchor!)}>
                回到第 {q.source.anchor.page} 页
              </button>
            )}
            {q.source.doc && (
              <button
                onClick={() =>
                  locate(
                    q.source.doc!,
                    q.source.anchor || undefined,
                    `请帮我理解这个疑问：\n${q.title}\n${q.body}\n\n来源摘要：\n${q.source.excerpt || ""}`.slice(
                      0,
                      7000,
                    ),
                  )
                }
              >
                继续提问
              </button>
            )}
            <button
              disabled={busy === q.id}
              onClick={() =>
                void change(q, q.status === "resolved" ? "open" : "resolved")
              }
            >
              {q.status === "resolved" ? "重新打开" : "标记解决"}
            </button>
            {q.status !== "archived" && (
              <button
                disabled={busy === q.id}
                onClick={() => void change(q, "archived")}
              >
                归档
              </button>
            )}
          </div>
        </article>
      ))}
    </section>
  );
}
