import { useState } from "react";
import { WebSources } from "./AgentEvidence";
import { AnswerContent } from "./AnswerContent";
import { ReviewActions } from "./ReviewActions";
import { DeleteContentButton } from "./DeleteContent";
import type { Anchor } from "./types";
import type {
  LearningItem,
  Knowledge,
  Question,
  Revision,
} from "./learning-types";
export const kindLabels = {
  fact: "课件依据",
  explanation: "补充解释",
  extension: "延伸理解",
};
export const typeLabels = { single: "单选", boolean: "判断", short: "简答" };
export function referenceAnswer(q: Question) {
  return q.type === "single"
    ? String.fromCharCode(65 + Number(q.answer))
    : q.type === "boolean"
      ? q.answer === "true"
        ? "正确"
        : "错误"
      : q.answer;
}
export function LearningText({
  text,
  item,
  locate,
}: {
  text: string;
  item: LearningItem;
  locate: (a: Anchor) => void;
}) {
  return (
    <AnswerContent
      turn={{ answer: text, citations: item.sources }}
      locate={locate}
    />
  );
}
export function Sources({
  item,
  locate,
}: {
  item: LearningItem;
  locate: (a: Anchor) => void;
}) {
  return (
    <div className="learning-sources">
      <WebSources sources={item.webSources} />
      {item.sources.map((s) => (
        <button
          key={s.id}
          className="citation"
          onClick={() => locate(s.anchor)}
          title={s.text}
        >
          [{s.id}] 第 {s.anchor.page} 页 ↗
        </button>
      ))}
    </div>
  );
}
export function LearningCard({
  item,
  locate,
  changed,
}: {
  item: LearningItem;
  locate: (a: Anchor) => void;
  changed: () => void;
}) {
  const [editing, setEditing] = useState(false),
    [draft, setDraft] = useState(item.payload),
    [history, setHistory] = useState<Revision[] | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const knowledge = item.kind === "summary",
    k = item.payload as Knowledge,
    q = item.payload as Question;
  function field(name: string, value: unknown) {
    setDraft((d) => ({ ...d, [name]: value }));
  }
  async function save(disabled = item.disabled) {
    setBusy(true);
    setError("");
    try {
      await window.study.learningEdit(
        item.id,
        item.revision,
        editing ? draft : item.payload,
        disabled,
      );
      setEditing(false);
      setHistory(null);
      changed();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <article
      id={"learning-" + item.id}
      className={"learning-card" + (item.disabled ? " disabled-item" : "")}
    >
      <small>
        {item.webSources?.length ? "网络延伸" : kindLabels[item.payload.kind]} ·{" "}
        {knowledge ? "知识点" : typeLabels[q.type]} · 修订 {item.revision}
        {item.disabled ? " · 已停用" : ""}
      </small>
      {editing ? (
        <div className="learning-editor">
          <label>
            {knowledge ? "知识点标题" : "题干"}
            <textarea
              aria-label={knowledge ? "知识点标题" : "题干"}
              value={
                knowledge
                  ? (draft as Knowledge).title
                  : (draft as Question).prompt
              }
              onChange={(e) =>
                field(knowledge ? "title" : "prompt", e.target.value)
              }
            />
          </label>
          <label>
            内容类型
            <select
              value={draft.kind}
              onChange={(e) => field("kind", e.target.value)}
            >
              {(knowledge
                ? ["fact", "explanation", "extension"]
                : ["fact", "extension"]
              ).map((kind) => (
                <option value={kind} key={kind}>
                  {kindLabels[kind as keyof typeof kindLabels]}
                </option>
              ))}
            </select>
          </label>
          {knowledge ? (
            <>
              {(["body", "conditions", "confusions"] as const).map((f, i) => (
                <label key={f}>
                  {["知识点正文", "适用条件", "易混点"][i]}
                  <textarea
                    aria-label={["知识点正文", "适用条件", "易混点"][i]}
                    value={(draft as Knowledge)[f]}
                    onChange={(e) => field(f, e.target.value)}
                  />
                </label>
              ))}
            </>
          ) : (
            <>
              {q.type === "single" && (
                <label>
                  选项（每行一个）
                  <textarea
                    aria-label="题目选项"
                    value={(draft as Question).options.join("\n")}
                    onChange={(e) =>
                      field("options", e.target.value.split("\n"))
                    }
                  />
                </label>
              )}
              <label>
                参考答案
                {q.type === "short" ? (
                  <textarea
                    aria-label="参考答案"
                    value={(draft as Question).answer}
                    onChange={(e) => field("answer", e.target.value)}
                  />
                ) : (
                  <select
                    aria-label="参考答案"
                    value={(draft as Question).answer}
                    onChange={(e) => field("answer", e.target.value)}
                  >
                    {q.type === "boolean" ? (
                      <>
                        <option value="true">正确</option>
                        <option value="false">错误</option>
                      </>
                    ) : (
                      (draft as Question).options.map((o, i) => (
                        <option key={i} value={String(i)}>
                          {String.fromCharCode(65 + i)}. {o}
                        </option>
                      ))
                    )}
                  </select>
                )}
              </label>
              <label>
                解析
                <textarea
                  aria-label="题目解析"
                  value={(draft as Question).explanation}
                  onChange={(e) => field("explanation", e.target.value)}
                />
              </label>
            </>
          )}
          <label>
            引用编号（逗号分隔）
            <input
              aria-label="引用编号"
              value={draft.sources.join(",")}
              onChange={(e) =>
                field(
                  "sources",
                  e.target.value.split(/[,，]/).map((s) => s.trim()),
                )
              }
            />
          </label>
          <div className="learning-actions">
            <button disabled={busy} onClick={() => void save()}>
              保存修订
            </button>
            <button disabled={busy} onClick={() => setEditing(false)}>
              取消编辑
            </button>
          </div>
        </div>
      ) : (
        <>
          <LearningText
            item={item}
            locate={locate}
            text={"### " + (knowledge ? k.title : q.prompt)}
          />
          {knowledge ? (
            <>
              <LearningText item={item} locate={locate} text={k.body} />
              {k.conditions && (
                <>
                  <strong>前提与适用范围</strong>
                  <LearningText
                    item={item}
                    locate={locate}
                    text={k.conditions}
                  />
                </>
              )}
              {k.confusions && (
                <>
                  <strong>易混点</strong>
                  <LearningText
                    item={item}
                    locate={locate}
                    text={k.confusions}
                  />
                </>
              )}
            </>
          ) : (
            <details>
              <summary>查看答案与解析</summary>
              {q.options.map((o, i) => (
                <LearningText
                  key={i}
                  item={item}
                  locate={locate}
                  text={String.fromCharCode(65 + i) + ". " + o}
                />
              ))}
              <LearningText
                item={item}
                locate={locate}
                text={"参考答案：" + referenceAnswer(q)}
              />
              <LearningText item={item} locate={locate} text={q.explanation} />
            </details>
          )}
          <Sources item={item} locate={locate} />
          <ReviewActions item={item} />
          <div className="learning-actions">
            <button
              disabled={busy}
              onClick={() => {
                setDraft(item.payload);
                setEditing(true);
              }}
            >
              编辑
            </button>
            <button disabled={busy} onClick={() => void save(!item.disabled)}>
              {item.disabled ? "恢复使用" : "停用"}
            </button>
            <button
              onClick={async () => {
                try {
                  setHistory(
                    history
                      ? null
                      : await window.study.learningRevisions(item.id),
                  );
                } catch (e) {
                  setError(String(e));
                }
              }}
            >
              修订记录
            </button>
            <DeleteContentButton
              kind="items"
              ids={[item.id]}
              names={[knowledge ? k.title : q.prompt]}
              disabled={busy}
              done={changed}
            />
          </div>
        </>
      )}
      {history && (
        <div className="revision-list">
          {history.map((r) => (
            <details key={r.revision}>
              <summary>
                修订 {r.revision} · {new Date(r.created).toLocaleString()}
                {r.disabled ? " · 停用" : ""}
              </summary>
              <LearningText
                item={{ ...item, sources: r.sources }}
                locate={locate}
                text={
                  knowledge
                    ? Object.values(r.payload as Knowledge)
                        .filter((x) => typeof x === "string")
                        .join("\n\n")
                    : (r.payload as Question).prompt +
                      "\n\n" +
                      (r.payload as Question).options
                        .map((o, i) => String.fromCharCode(65 + i) + ". " + o)
                        .join("\n\n") +
                      "\n\n参考答案：" +
                      ((r.payload as Question).type === "single"
                        ? String.fromCharCode(
                            65 + Number((r.payload as Question).answer),
                          )
                        : (r.payload as Question).answer) +
                      "\n\n" +
                      (r.payload as Question).explanation
                }
              />
            </details>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </article>
  );
}
