import { useEffect, useRef, useState } from "react";
import type { Anchor } from "./types";
import type { PracticeSession, Question } from "./learning-types";
import {
  LearningText,
  Sources,
  typeLabels,
  referenceAnswer,
} from "./LearningContent";
export function Practice({
  initial,
  locate,
  close,
  updated,
  restart,
}: {
  initial: PracticeSession;
  locate: (a: Anchor) => void;
  close: () => void;
  updated: (session: PracticeSession) => void;
  restart: (session: PracticeSession) => void;
}) {
  const [session, setSession] = useState(initial),
    [index, setIndex] = useState(
      Math.max(
        0,
        initial.questions.findIndex((q) => !initial.answers[q.id]?.graded),
      ),
    ),
    [drafts, setDrafts] = useState<Record<string, string>>({}),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [saving, setSaving] = useState(false);
  const sequence = useRef(0),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const item = session.questions[index],
    q = item.payload as Question,
    a = session.answers[item.id],
    value = drafts[item.id] ?? a?.value ?? "";
  async function save(value: string, submit: boolean, self?: boolean) {
    const n = ++sequence.current;
    setError("");
    setSaving(true);
    if (submit) setBusy(true);
    try {
      let result = await window.study.practiceAnswer(
        session.id,
        item.id,
        value,
        submit,
        self,
      );
      if (alive.current && sequence.current === n) {
        setSession(result);
        updated(result);
      }
      if (submit && q.type === "short" && !result.answers[item.id]?.graded) {
        result = await window.study.practiceGrade(session.id, item.id);
        if (alive.current && sequence.current === n) {
          setSession(result);
          updated(result);
        }
      }
    } catch (e) {
      if (alive.current && sequence.current === n) setError(String(e));
    } finally {
      if (alive.current && sequence.current === n) {
        setSaving(false);
        setBusy(false);
      }
    }
  }
  const pending = Object.values(session.answers).some(
    (a) => a.assessment?.status === "pending",
  );
  useEffect(() => {
    if (!pending) return;
    let stopped = false;
    const timer = setInterval(() => {
      window.study
        .practiceGet(session.id)
        .then((next) => {
          if (!stopped) {
            setSession(next);
            updated(next);
          }
        })
        .catch(() => {});
    }, 1000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [pending, session.id]);
  async function assess(correct?: boolean) {
    setBusy(true);
    setError("");
    try {
      const result =
        typeof correct === "boolean"
          ? await window.study.practiceOverride(session.id, item.id, correct)
          : await window.study.practiceGrade(session.id, item.id);
      if (alive.current) {
        setSession(result);
        updated(result);
      }
    } catch (e) {
      if (alive.current) setError(String(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  const answered = Object.values(session.answers).filter((a) => a.graded),
    wrong = answered.filter((a) => a.correct === false).length;
  return (
    <section className="practice">
      <div className="learning-actions">
        <button disabled={busy || saving} onClick={close}>
          ‹ 题库与记录
        </button>
        <span>
          {session.status === "complete"
            ? "本次已完成"
            : `已完成 ${answered.length} / ${session.questions.length}`}
        </span>
      </div>
      {session.status === "complete" && (
        <p className="learning-notice">
          正确 {answered.length - wrong} / {session.questions.length} · 错题{" "}
          {wrong} 道
          {wrong > 0 && (
            <button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const next = await window.study.practiceRetry(session.id);
                  if (alive.current) restart(next);
                } catch (e) {
                  if (alive.current) setError(String(e));
                } finally {
                  if (alive.current) setBusy(false);
                }
              }}
            >
              重做本次错题
            </button>
          )}
        </p>
      )}
      <div className="practice-layout">
        <aside className="practice-navigation">
          <small>答题卡</small>
          <div className="question-numbers">
            {session.questions.map((question, i) => {
              const answer = session.answers[question.id];
              return (
                <button
                  key={question.id}
                  disabled={busy || saving}
                  aria-label={`第 ${i + 1} 题${answer?.graded ? (answer.correct ? "，正确" : "，错误") : answer?.submitted ? "，待评分" : "，未完成"}`}
                  className={
                    (i === index ? "current " : "") +
                    (answer?.graded
                      ? answer.correct
                        ? "correct"
                        : "incorrect"
                      : answer?.submitted
                        ? "pending"
                        : "")
                  }
                  onClick={() => setIndex(i)}
                >
                  {String(i + 1).padStart(2, "0")}
                </button>
              );
            })}
          </div>
          <p>
            绿色：正确
            <br />
            红色：错误
            <br />
            空白：未完成
          </p>
        </aside>
        <div className="practice-content">
          <article className="learning-card question-sheet">
            <small>
              {typeLabels[q.type]} · 第 {index + 1} / {session.questions.length}{" "}
              题 · 修订 {item.revision}
            </small>
            <LearningText item={item} locate={locate} text={q.prompt} />
            <fieldset disabled={busy || !!a?.submitted}>
              <legend>你的答案</legend>
              {q.type === "short" ? (
                <textarea
                  aria-label="简答作答"
                  value={value}
                  onChange={(e) => {
                    setDrafts((d) => ({ ...d, [item.id]: e.target.value }));
                    void save(e.target.value, false);
                  }}
                />
              ) : (
                (q.type === "single" ? q.options : ["正确", "错误"]).map(
                  (text, i) => {
                    const v =
                      q.type === "single"
                        ? String(i)
                        : i === 0
                          ? "true"
                          : "false";
                    return (
                      <label className="answer-choice" key={v}>
                        <input
                          type="radio"
                          name={"answer-" + item.id}
                          value={v}
                          checked={value === v}
                          onChange={() => {
                            setDrafts((d) => ({ ...d, [item.id]: v }));
                            void save(v, false);
                          }}
                        />
                        <LearningText
                          item={item}
                          locate={locate}
                          text={
                            (q.type === "single"
                              ? String.fromCharCode(65 + i) + ". "
                              : "") + text
                          }
                        />
                      </label>
                    );
                  },
                )
              )}
            </fieldset>
            {!a?.submitted && (
              <button
                className="primary"
                disabled={busy || saving || !value.trim()}
                onClick={() => void save(value, true)}
              >
                {q.type === "short" ? "提交并 AI 判分" : "提交答案"}
              </button>
            )}
            {q.type === "short" && !a?.submitted && (
              <p className="muted">
                简答题会将题干、作答和本题引用发送给当前模型评分。可在结果中手动修正。
              </p>
            )}
            <small role="status">
              {error ? "保存失败，请重试" : saving ? "保存中…" : "答案自动保存"}
            </small>
            {error && (
              <p role="alert" className="error">
                {error}
                <button onClick={() => void save(value, false)}>
                  重试保存
                </button>
              </p>
            )}
            {a?.submitted && (
              <div
                className={
                  "practice-feedback " +
                  (a.graded ? (a.correct ? "correct" : "incorrect") : "pending")
                }
              >
                <strong>
                  {a.graded
                    ? a.correct
                      ? "回答正确"
                      : "回答错误"
                    : busy || a.assessment?.status === "pending"
                      ? "AI 正在判分…"
                      : "等待评分"}
                </strong>
                <LearningText
                  item={item}
                  locate={locate}
                  text={"参考答案：" + referenceAnswer(q)}
                />
                <LearningText
                  item={item}
                  locate={locate}
                  text={q.explanation}
                />
                <Sources item={item} locate={locate} />
                {a.assessment?.status === "complete" && (
                  <div className="ai-assessment">
                    <small>
                      AI 评分 · {a.assessment.model} · {a.assessment.score} /
                      100
                    </small>
                    <LearningText
                      item={item}
                      locate={locate}
                      text={a.assessment.feedback || ""}
                    />
                    {a.assessment.override !== undefined && (
                      <p>
                        已手动改判为{a.assessment.override ? "正确" : "错误"}
                        ；AI 原判为{a.assessment.correct ? "正确" : "错误"}。
                      </p>
                    )}
                  </div>
                )}
                {a.assessment?.error && (
                  <p className="error" role="alert">
                    {a.assessment.error}
                  </p>
                )}
                {q.type === "short" && !a.graded && (
                  <button disabled={busy} onClick={() => void assess()}>
                    重新 AI 判分
                  </button>
                )}
                {q.type === "short" && (
                  <details className="manual-grading">
                    <summary>手动修正判定</summary>
                    <div className="learning-actions">
                      <button disabled={busy} onClick={() => void assess(true)}>
                        判为正确
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => void assess(false)}
                      >
                        判为错误
                      </button>
                    </div>
                  </details>
                )}
              </div>
            )}
          </article>
          <div className="learning-actions">
            <button
              disabled={index === 0 || busy || saving}
              onClick={() => setIndex((i) => i - 1)}
            >
              上一题
            </button>
            <button
              disabled={
                index === session.questions.length - 1 || busy || saving
              }
              onClick={() => setIndex((i) => i + 1)}
            >
              下一题
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
