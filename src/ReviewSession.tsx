import { useEffect, useRef, useState } from "react";
import type { ReviewRun, StudyLocation } from "./review-types";
import type { Doc } from "./types";
import type { Knowledge, Question } from "./learning-types";
import {
  LearningText,
  Sources,
  referenceAnswer,
  typeLabels,
} from "./LearningContent";
import { QuestionInput } from "./QuestionInput";
import { openStudyQuestion, reviewChanged } from "./StudyQuestions";
const labels = ["忘记", "困难", "记得", "轻松"];
export function ReviewSession({
  initial,
  docs,
  locate,
  leave,
}: {
  initial: ReviewRun;
  docs: Doc[];
  locate: StudyLocation;
  leave: () => void;
}) {
  const [session, setSession] = useState(initial),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [saving, setSaving] = useState(false),
    [drafts, setDrafts] = useState<Record<string, string>>({}),
    [preview, setPreview] = useState<Record<number, string>>({}),
    [previewedAt, setPreviewedAt] = useState(0);
  const alive = useRef(true),
    sequence = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const card = session.cards[session.current],
    item = card.snapshot,
    a = session.answers[card.id],
    value = drafts[card.id] ?? a?.value ?? "",
    q = item.payload as Question,
    k = item.payload as Knowledge;
  const at = (anchor: Parameters<StudyLocation>[1]) => locate(card.doc, anchor);
  const pending = Object.values(session.answers).some(
    (x) => x.assessment?.status === "pending",
  );
  const locked = busy || saving || pending;
  async function action(fn: () => Promise<ReviewRun>) {
    setBusy(true);
    setError("");
    try {
      const p = await fn();
      if (alive.current) {
        setSession(p);
        reviewChanged();
      }
    } catch (e) {
      if (alive.current) setError(String(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  useEffect(() => {
    if (!pending) return;
    let stopped = false;
    const timer = setInterval(
      () =>
        window.study
          .reviewGet(session.id)
          .then((p) => {
            if (!stopped) setSession(p);
          })
          .catch(() => {}),
      1000,
    );
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [pending, session.id]);
  useEffect(() => {
    let stopped = false;
    setPreview({});
    const refresh = () => {
      if (a?.revealed && !a.rating && !a.skipped)
        window.study
          .reviewPreview(session.id, card.id)
          .then((p) => {
            if (!stopped) {
              setPreview(p);
              setPreviewedAt(Date.now());
            }
          })
          .catch((e) => {
            if (!stopped) setError(String(e));
          });
    };
    refresh();
    const timer = setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [session.id, card.id, card.version, a?.revealed, a?.rating, a?.skipped]);
  async function answer(next: string, submit: boolean) {
    const n = ++sequence.current;
    setSaving(true);
    setError("");
    if (submit) setBusy(true);
    try {
      let p = await window.study.reviewAnswer(
        session.id,
        card.id,
        next,
        submit,
      );
      if (alive.current && n === sequence.current) setSession(p);
      if (submit && q.type === "short") {
        p = await window.study.reviewGrade(session.id, card.id);
        if (alive.current && n === sequence.current) setSession(p);
      }
      reviewChanged();
    } catch (e) {
      if (alive.current && n === sequence.current) setError(String(e));
    } finally {
      if (alive.current && n === sequence.current) {
        setSaving(false);
        setBusy(false);
      }
    }
  }
  const done = session.cards.filter(
    (c) => session.answers[c.id]?.rating || session.answers[c.id]?.skipped,
  ).length;
  return (
    <section className="review-run">
      <header className="review-run-head">
        <button disabled={locked} onClick={leave}>
          ‹ 返回复习中心
        </button>
        <span>
          {session.status === "complete"
            ? "本轮已完成"
            : `本轮 ${done} / ${session.cards.length}`}
        </span>
        <button
          disabled={
            locked ||
            session.status === "ended" ||
            !Object.values(session.answers).some((a) => a.rating)
          }
          onClick={() => void action(() => window.study.reviewUndo(session.id))}
        >
          撤销最近反馈
        </button>
        <button
          disabled={locked || session.status === "ended"}
          onClick={() =>
            void action(async () => {
              const p = await window.study.reviewEnd(session.id);
              leave();
              return p;
            })
          }
        >
          结束本轮
        </button>
      </header>
      {session.status === "complete" && (
        <div className="learning-notice">
          本轮已完成。后续到期时间已保存，可以返回查看今日剩余内容。
        </div>
      )}
      <div className="review-run-layout">
        <aside className="review-queue">
          <small>本轮内容</small>
          {session.cards.map((c, i) => (
            <button
              key={c.id}
              disabled={locked}
              className={i === session.current ? "chosen" : ""}
              onClick={() =>
                void action(() => window.study.reviewPosition(session.id, i))
              }
            >
              <span>
                {session.answers[c.id]?.rating
                  ? "✓"
                  : session.answers[c.id]?.skipped
                    ? "—"
                    : i + 1}
              </span>
              {c.prompt}
            </button>
          ))}
        </aside>
        <div className="review-content">
          <article className="learning-card question-sheet">
            <small>
              {docs.find((d) => d.id === card.doc)?.course} ·{" "}
              {docs.find((d) => d.id === card.doc)?.name} ·{" "}
              {item.kind === "summary" ? "知识点回忆" : typeLabels[q.type]} ·
              修订 {card.revision}
            </small>
            <LearningText item={item} locate={at} text={"## " + card.prompt} />
            {item.kind === "exercise" && (
              <>
                <QuestionInput
                  item={item}
                  value={value}
                  disabled={
                    busy ||
                    pending ||
                    !!a?.submitted ||
                    !!a?.rating ||
                    !!a?.skipped
                  }
                  locate={at}
                  onChange={(v) => {
                    setDrafts((s) => ({ ...s, [card.id]: v }));
                    void answer(v, false);
                  }}
                />
                {!a?.submitted && !a?.rating && !a?.skipped && (
                  <button
                    className="primary"
                    disabled={locked || !value.trim()}
                    onClick={() => void answer(value, true)}
                  >
                    {q.type === "short" ? "提交并 AI 判分" : "提交答案"}
                  </button>
                )}
                {q.type === "short" && !a?.submitted && (
                  <p className="muted">
                    AI 判分使用当前模型。也可先查看参考答案，离线自评。
                  </p>
                )}
              </>
            )}
            {!a?.revealed && !a?.skipped && (
              <button
                disabled={locked}
                onClick={() =>
                  void action(() =>
                    window.study.reviewReveal(session.id, card.id),
                  )
                }
              >
                {item.kind === "summary"
                  ? "已尝试回忆，查看答案"
                  : "不会，查看答案"}
              </button>
            )}
            {a?.revealed && (
              <div className="review-answer">
                {item.kind === "summary" ? (
                  <>
                    <LearningText item={item} locate={at} text={k.body} />
                    {k.conditions && (
                      <LearningText
                        item={item}
                        locate={at}
                        text={"**适用条件**\n\n" + k.conditions}
                      />
                    )}
                    {k.confusions && (
                      <LearningText
                        item={item}
                        locate={at}
                        text={"**易混点**\n\n" + k.confusions}
                      />
                    )}
                  </>
                ) : (
                  <>
                    <strong>
                      {a.assisted
                        ? "已提前查看答案"
                        : a.graded
                          ? a.correct
                            ? "回答正确"
                            : "回答错误"
                          : pending
                            ? "AI 正在判分…"
                            : "等待判分，可手动判断"}
                    </strong>
                    <LearningText
                      item={item}
                      locate={at}
                      text={"参考答案：" + referenceAnswer(q)}
                    />
                    <LearningText
                      item={item}
                      locate={at}
                      text={q.explanation}
                    />
                    {a.assessment?.feedback && (
                      <LearningText
                        item={item}
                        locate={at}
                        text={`**AI 评分：${a.assessment.score} / 100**\n\n${a.assessment.feedback}`}
                      />
                    )}
                    {a.assessment?.override !== undefined && (
                      <p className="muted">
                        已手动判为{a.assessment.override ? "正确" : "错误"}
                        ，原始 AI 依据保留。
                      </p>
                    )}
                    {a.assessment?.error && (
                      <p className="error" role="alert">
                        {a.assessment.error}
                      </p>
                    )}
                    {q.type === "short" && a.submitted && (
                      <div className="learning-actions">
                        {!a.graded && (
                          <button
                            disabled={busy}
                            onClick={() =>
                              void action(() =>
                                window.study.reviewGrade(session.id, card.id),
                              )
                            }
                          >
                            重试 AI 判分
                          </button>
                        )}
                        <button
                          disabled={saving}
                          onClick={() =>
                            void action(() =>
                              window.study.reviewOverride(
                                session.id,
                                card.id,
                                true,
                              ),
                            )
                          }
                        >
                          手动判为正确
                        </button>
                        <button
                          disabled={saving}
                          onClick={() =>
                            void action(() =>
                              window.study.reviewOverride(
                                session.id,
                                card.id,
                                false,
                              ),
                            )
                          }
                        >
                          手动判为错误
                        </button>
                      </div>
                    )}
                  </>
                )}
                <Sources item={item} locate={at} />
                {!a.rating && !a.skipped && (
                  <>
                    <p className="muted">
                      忘记包含不会或猜中；困难表示独立答对但很吃力。
                    </p>
                    <div className="rating-actions">
                      {labels.map((label, i) => {
                        const r = i + 1,
                          restricted =
                            item.kind === "exercise" &&
                            (a.assisted || a.correct === false);
                        return (
                          <button
                            key={r}
                            disabled={
                              locked ||
                              !preview[r] ||
                              (restricted && r !== 1) ||
                              (item.kind === "exercise" &&
                                !a.assisted &&
                                !a.graded)
                            }
                            onClick={() =>
                              void action(() =>
                                window.study.reviewRate(
                                  session.id,
                                  card.id,
                                  r,
                                  crypto.randomUUID(),
                                  card.version,
                                ),
                              )
                            }
                          >
                            <strong>{label}</strong>
                            <small>
                              {preview[r]
                                ? intervalLabel(preview[r], previewedAt)
                                : "计算中…"}
                            </small>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
                {a.rating && (
                  <p className="learning-notice">
                    已记录：{labels[a.rating - 1]}
                  </p>
                )}
              </div>
            )}
            <div className="learning-actions review-secondary">
              <button
                onClick={() =>
                  openStudyQuestion({
                    title: card.prompt,
                    source: {
                      kind: "item",
                      id: item.id,
                      revision: item.revision,
                    },
                  })
                }
              >
                记录疑问
              </button>
              <button
                onClick={() =>
                  locate(
                    card.doc,
                    item.sources[0]?.anchor,
                    `请解释这张学习卡，并指出容易混淆的地方。\n\n${card.prompt}\n${item.kind === "summary" ? k.body : q.prompt + "\n参考答案：" + referenceAnswer(q) + "\n" + q.explanation}\n\n原文：\n${item.sources.map((s) => s.text).join("\n")}`.slice(
                      0,
                      7000,
                    ),
                  )
                }
              >
                解释这张卡
              </button>
              {!a?.rating && !a?.skipped && (
                <button
                  disabled={locked}
                  onClick={() =>
                    void action(() =>
                      window.study.reviewSkip(session.id, card.id),
                    )
                  }
                >
                  本轮跳过
                </button>
              )}
            </div>
            {saving && <small role="status">保存中…</small>}
            {error && (
              <p className="error" role="alert">
                {error}
                <button
                  disabled={locked}
                  onClick={() =>
                    void action(() => window.study.reviewGet(session.id))
                  }
                >
                  重新载入
                </button>
              </p>
            )}
          </article>
        </div>
      </div>
    </section>
  );
}
function intervalLabel(due: string, now: number) {
  const minutes = Math.max(1, Math.round((Date.parse(due) - now) / 60000));
  return minutes < 60
    ? `约 ${minutes} 分钟后`
    : minutes < 1440
      ? `约 ${Math.round(minutes / 60)} 小时后`
      : `约 ${Math.round(minutes / 1440)} 天后`;
}
