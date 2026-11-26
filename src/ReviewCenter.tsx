import { useCallback, useEffect, useRef, useState } from "react";
import type { Doc } from "./types";
import type { PracticeSession, Question } from "./learning-types";
import type {
  ReviewCard,
  ReviewEvent,
  ReviewOverview,
  ReviewRun,
  ReviewSettings,
  StudyQuestion,
  StudyLocation,
  WrongItem,
} from "./review-types";
import { ReviewSession } from "./ReviewSession";
import { StudyQuestions, reviewChanged } from "./StudyQuestions";
import { Practice } from "./Practice";
import { LearningText } from "./LearningContent";
import { ReviewActions } from "./ReviewActions";
import "./review.css";
const ratingLabels = ["", "忘记", "困难", "记得", "轻松"];
const reasons: Record<string, string> = {
  user: "已暂停",
  revision: "内容已更新",
  disabled: "来源已停用",
  corrected: "改判后已暂停",
};
export function ReviewCenter({
  today,
  active,
  docs,
  locate,
  library,
  onReview,
}: {
  today: boolean;
  active: boolean;
  docs: Doc[];
  locate: StudyLocation;
  library: () => void;
  onReview: () => void;
}) {
  const [tab, setTab] = useState("due"),
    [course, setCourse] = useState(""),
    [overview, setOverview] = useState<ReviewOverview | null>(null),
    [cards, setCards] = useState<ReviewCard[]>([]),
    [wrong, setWrong] = useState<WrongItem[]>([]),
    [questions, setQuestions] = useState<StudyQuestion[]>([]),
    [history, setHistory] = useState<ReviewEvent[]>([]),
    [run, setRun] = useState<ReviewRun | null>(null),
    [drill, setDrill] = useState<PracticeSession | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [settings, setSettings] = useState<ReviewSettings | null>(null),
    [cardStatus, setCardStatus] = useState("active"),
    [wrongStatus, setWrongStatus] = useState("wrong"),
    [selected, setSelected] = useState<string[]>([]),
    [prompt, setPrompt] = useState<{ id: string; text: string } | null>(null);
  const sequence = useRef(0);
  useEffect(() => {
    if (today) {
      setRun(null);
      setDrill(null);
    }
  }, [today]);
  const refresh = useCallback(async () => {
    const n = ++sequence.current;
    try {
      const [o, c, w, q, h] = await Promise.all([
        window.study.reviewOverview(),
        window.study.reviewCards({ course }),
        window.study.reviewWrong({ course }),
        window.study.questionList({ course }),
        window.study.reviewHistory({ course }),
      ]);
      if (n === sequence.current) {
        setOverview(o);
        setCards(c);
        setWrong(w);
        setQuestions(q);
        setHistory(h);
      }
    } catch (e) {
      if (n === sequence.current) setError(String(e));
    }
  }, [course]);
  useEffect(() => {
    if (!active) return;
    void refresh();
    const changed = () => void refresh();
    window.addEventListener("study-review-updated", changed);
    const timer = setInterval(changed, 30000);
    return () => {
      window.removeEventListener("study-review-updated", changed);
      clearInterval(timer);
    };
  }, [active, refresh]);
  useEffect(() => {
    setSelected([]);
  }, [course, wrongStatus]);
  async function work(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function start(extra = false) {
    await work(async () => {
      setRun(
        await window.study.reviewStart(today ? { extra } : { course, extra }),
      );
      onReview();
    });
  }
  const stamp = (time: string) =>
    new Date(time).toLocaleString("zh-CN", {
      timeZone: overview?.settings.timezone,
    });
  const cardDue = (c: ReviewCard) =>
    c.reinforce && c.reinforce < c.due ? c.reinforce : c.due;
  const recent = docs.find((d) => d.lastRead > 0),
    courses = [...new Set(docs.map((d) => d.course))];
  if (drill && !today)
    return (
      <div className="review-main">
        <Practice
          initial={drill}
          locate={(a) => locate(drill.doc, a)}
          close={() => {
            setDrill(null);
            void refresh();
          }}
          updated={setDrill}
          restart={setDrill}
        />
      </div>
    );
  if (run && !today)
    return (
      <div className="review-main full-review">
        <ReviewSession
          key={run.id}
          initial={run}
          docs={docs}
          locate={locate}
          leave={() => {
            setRun(null);
            void refresh();
          }}
        />
      </div>
    );
  const visibleCards = cards.filter(
    (c) =>
      cardStatus === "all" ||
      (cardStatus === "paused" ? c.paused.length > 0 : !c.paused.length),
  );
  const visibleWrong = wrong.filter(
    (w) =>
      wrongStatus === "all" ||
      (wrongStatus === "wrong" ? !w.correct : w.correct),
  );
  const undone = new Set(
    history.filter((e) => e.reversed).map((e) => e.reversed),
  );
  return (
    <main className="review-main">
      <header className="heading">
        <div>
          <small>{today ? "从今天要做的事开始" : "回忆、练习与解决疑问"}</small>
          <h1>{today ? "今日学习" : "复习中心"}</h1>
        </div>
        <button
          onClick={() => setSettings(overview?.settings || null)}
          disabled={!overview}
        >
          复习设置
        </button>
      </header>
      {error && (
        <p className="error review-error" role="alert">
          {error}
          <button onClick={() => setError("")}>关闭</button>
        </p>
      )}
      {today ? (
        <>
          <section className="today-review">
            <div>
              <small>今日复习</small>
              <h2>
                {overview
                  ? overview.dueCount + overview.newCount
                    ? `${overview.dueCount} 张到期 · ${overview.newCount} 张待学`
                    : "现在没有到期内容"
                  : "正在读取学习进度…"}
              </h2>
              <p>
                今日已完成 {overview?.completed || 0} 张 · 建议{" "}
                {overview?.settings.dailyLimit || 20} 张
              </p>
              <p className="muted">
                今日稍后到期 {overview?.laterCount || 0}{" "}
                张；每日建议量之外的内容仍会保留。
              </p>
            </div>
            <div className="today-actions">
              <button
                className="primary"
                disabled={busy || !overview}
                onClick={() => void start()}
              >
                {overview?.activeSession ? "继续本轮复习" : "开始复习"}
              </button>
              {overview &&
                overview.completed >= overview.settings.dailyLimit && (
                  <button disabled={busy} onClick={() => void start(true)}>
                    继续复习更多
                  </button>
                )}
            </div>
          </section>
          <div className="today-grid">
            <section className="learning-card">
              <small>继续阅读</small>
              {recent ? (
                <>
                  <h2>{recent.name}</h2>
                  <p>
                    {recent.course} · 第 {recent.page} / {recent.pages} 页
                  </p>
                  <button onClick={() => locate(recent.id)}>继续阅读 →</button>
                </>
              ) : (
                <>
                  <h2>从一份课件开始</h2>
                  <p>阅读后，把重要知识点和练习题加入复习。</p>
                  <button onClick={library}>打开资料库</button>
                </>
              )}
            </section>
            <section className="learning-card">
              <small>待解决疑问</small>
              <h2>{overview?.questions || 0} 个问题</h2>
              <p>保留当时的提问背景，理解后再标记解决。</p>
              <button
                onClick={() => {
                  setTab("questions");
                  onReview();
                }}
              >
                查看疑问 →
              </button>
            </section>
          </div>
          <section className="learning-card">
            <h2>最近的学习记录</h2>
            <div className="review-week">
              {Object.entries(overview?.recent || {})
                .sort((a, b) => b[0].localeCompare(a[0]))
                .slice(0, 7)
                .map(([day, count]) => (
                  <div key={day}>
                    <small>{day}</small>
                    <strong>{count} 次回忆</strong>
                  </div>
                ))}
              {!Object.keys(overview?.recent || {}).length && (
                <p className="muted">完成一次复习后，这里会出现记录。</p>
              )}
            </div>
          </section>
        </>
      ) : (
        <>
          <div className="review-toolbar">
            <div className="review-tabs" role="group" aria-label="复习分类">
              {[
                ["due", "待复习"],
                ["wrong", "错题"],
                ["questions", "疑问"],
                ["history", "历史"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  className={tab === key ? "chosen" : ""}
                  onClick={() => setTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            <select
              aria-label="筛选复习课程"
              value={course}
              onChange={(e) => setCourse(e.target.value)}
            >
              <option value="">全部课程</option>
              {courses.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          {overview?.activeSession && (
            <div className="learning-notice">
              有一轮未完成的复习。
              <button
                disabled={busy}
                onClick={() =>
                  void work(async () =>
                    setRun(
                      await window.study.reviewGet(overview.activeSession!),
                    ),
                  )
                }
              >
                继续本轮
              </button>
              <button
                disabled={busy}
                onClick={() =>
                  void work(() =>
                    window.study.reviewEnd(overview.activeSession!),
                  )
                }
              >
                结束旧轮次
              </button>
            </div>
          )}
          {tab === "due" && (
            <>
              <div className="review-filters">
                <select
                  aria-label="复习卡状态"
                  value={cardStatus}
                  onChange={(e) => setCardStatus(e.target.value)}
                >
                  <option value="active">正在复习</option>
                  <option value="paused">已暂停或待更新</option>
                  <option value="all">全部复习卡</option>
                </select>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => void start()}
                >
                  开始到期复习
                </button>
                <button disabled={busy} onClick={() => void start(true)}>
                  继续复习更多
                </button>
              </div>
              {!visibleCards.length && (
                <div className="review-empty">
                  还没有符合条件的复习卡。到知识点或练习页面选择“加入复习”；新错题可自动加入。
                </div>
              )}
              {visibleCards.map((c) => (
                <article className="learning-card review-card-row" key={c.id}>
                  <div>
                    <small>
                      {docs.find((d) => d.id === c.doc)?.name} ·{" "}
                      {c.kind === "summary" ? "知识点" : "练习题"} · 修订{" "}
                      {c.revision}
                    </small>
                    <LearningText
                      item={c.snapshot}
                      locate={(a) => locate(c.doc, a)}
                      text={"### " + c.prompt}
                    />
                    <p className="muted">
                      {c.paused.length
                        ? c.paused.map((p) => reasons[p] || p).join(" · ")
                        : `${c.state ? "下次复习" : "首次复习"}：${stamp(cardDue(c))}`}
                    </p>
                  </div>
                  <div className="learning-actions">
                    {c.snapshot.sources[0] && (
                      <button
                        onClick={() =>
                          locate(c.doc, c.snapshot.sources[0].anchor)
                        }
                      >
                        回原文
                      </button>
                    )}
                    <button
                      disabled={
                        busy ||
                        c.paused.includes("disabled") ||
                        c.paused.includes("revision")
                      }
                      onClick={() =>
                        void work(() =>
                          window.study.reviewChange(
                            c.id,
                            c.paused.length ? "resume" : "pause",
                            c.version,
                          ),
                        )
                      }
                    >
                      {c.paused.length ? "恢复" : "暂停"}
                    </button>
                    {c.paused.includes("revision") && (
                      <button
                        disabled={busy || c.paused.includes("disabled")}
                        onClick={() =>
                          void work(() =>
                            window.study.reviewChange(c.id, "adopt", c.version),
                          )
                        }
                      >
                        采用新版并重新学习
                      </button>
                    )}
                    <details className="review-more">
                      <summary>更多</summary>
                      <button
                        disabled={busy}
                        onClick={() => setPrompt({ id: c.id, text: c.prompt })}
                      >
                        编辑回忆提示
                      </button>
                      <button
                        disabled={busy || c.paused.includes("disabled")}
                        onClick={() =>
                          void work(() =>
                            window.study.reviewChange(
                              c.id,
                              "restart",
                              c.version,
                            ),
                          )
                        }
                      >
                        重新学习
                      </button>
                    </details>
                  </div>
                  {prompt?.id === c.id && (
                    <form
                      className="review-prompt"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void work(async () => {
                          await window.study.reviewChange(
                            c.id,
                            "prompt",
                            c.version,
                            prompt.text,
                          );
                          setPrompt(null);
                        });
                      }}
                    >
                      <input
                        aria-label="回忆提示"
                        maxLength={2000}
                        value={prompt.text}
                        onChange={(e) =>
                          setPrompt({ ...prompt, text: e.target.value })
                        }
                      />
                      <button disabled={busy}>保存提示</button>
                      <button type="button" onClick={() => setPrompt(null)}>
                        取消
                      </button>
                    </form>
                  )}
                </article>
              ))}
            </>
          )}
          {tab === "wrong" && (
            <>
              <p className="muted">
                历史错题不会自动塞入日程。选择需要巩固的题加入复习；答对后仍保留过去的记录。
              </p>
              <div className="review-filters">
                <select
                  aria-label="错题状态"
                  value={wrongStatus}
                  onChange={(e) => setWrongStatus(e.target.value)}
                >
                  <option value="wrong">待巩固</option>
                  <option value="correct">最近已答对</option>
                  <option value="all">全部历史</option>
                </select>
                <button
                  disabled={busy || !selected.length}
                  onClick={() =>
                    void work(async () => {
                      for (const id of selected)
                        await window.study.reviewEnroll(id);
                      setSelected([]);
                      reviewChanged();
                    })
                  }
                >
                  将选中题目的当前版本加入复习（{selected.length}）
                </button>
              </div>
              {!visibleWrong.length && (
                <div className="review-empty">
                  这里还没有符合条件的错题。未判分和评分失败的题目不会算作答错。
                </div>
              )}
              {visibleWrong.map((w) => (
                <article
                  className="learning-card"
                  key={w.item + ":" + w.revision}
                >
                  <label className="review-check">
                    <input
                      type="checkbox"
                      checked={selected.includes(w.item)}
                      disabled={w.currentDisabled}
                      onChange={(e) =>
                        setSelected((v) =>
                          e.target.checked
                            ? [...new Set([...v, w.item])]
                            : v.filter((id) => id !== w.item),
                        )
                      }
                    />
                    <small>
                      {docs.find((d) => d.id === w.doc)?.name} · 修订{" "}
                      {w.revision} · 错误记录 {w.wrongCount} 次 ·{" "}
                      {w.correct ? "最近已答对" : "待巩固"}
                      {w.currentRevision !== w.revision &&
                        ` · 当前修订 ${w.currentRevision}`}
                      {w.currentDisabled && " · 当前来源已停用"}
                    </small>
                  </label>
                  <LearningText
                    item={w.snapshot}
                    locate={(a) => locate(w.doc, a)}
                    text={"### " + (w.snapshot.payload as Question).prompt}
                  />
                  <div className="learning-actions">
                    <button
                      disabled={busy || w.currentDisabled}
                      onClick={() =>
                        void work(async () =>
                          setDrill(
                            await window.study.practiceStart(w.doc, [w.item]),
                          ),
                        )
                      }
                    >
                      练习当前版本
                    </button>
                    {w.snapshot.sources[0] && (
                      <button
                        onClick={() =>
                          locate(w.doc, w.snapshot.sources[0].anchor)
                        }
                      >
                        回原文
                      </button>
                    )}
                    <small>
                      {w.latest.legacy
                        ? "历史练习，未记录精确作答时间"
                        : stamp(w.latest.ordered)}
                    </small>
                  </div>
                  <ReviewActions
                    item={w.snapshot}
                    currentRevision={w.currentRevision}
                    currentDisabled={w.currentDisabled}
                    refreshKey={String(w.wrongCount)}
                  />
                </article>
              ))}
            </>
          )}
          {tab === "questions" && (
            <StudyQuestions
              items={questions}
              locate={locate}
              updated={() => void refresh()}
            />
          )}
          {tab === "history" && (
            <>
              {!history.length && (
                <div className="review-empty">
                  完成复习后会保存内容版本、记忆反馈和时间。
                </div>
              )}
              {history.map((e) => (
                <article className="learning-card history-row" key={e.id}>
                  <div>
                    <small>{stamp(e.created)}</small>
                    <h3>{e.before.prompt}</h3>
                    <p>
                      {e.kind === "undo"
                        ? "撤销记忆反馈"
                        : `反馈：${ratingLabels[e.rating || 0]}`}
                      {undone.has(e.id) ? " · 已撤销" : ""}
                    </p>
                  </div>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void work(async () =>
                        setRun(await window.study.reviewGet(e.session)),
                      )
                    }
                  >
                    查看本轮
                  </button>
                </article>
              ))}
            </>
          )}
        </>
      )}
      {settings && (
        <div className="veil">
          <form
            className="modal question-editor"
            onSubmit={(e) => {
              e.preventDefault();
              void work(async () => {
                await window.study.reviewSettings(settings);
                setSettings(null);
              });
            }}
          >
            <h2>复习设置</h2>
            <label>
              每日建议量
              <input
                aria-label="每日建议量"
                type="number"
                min={1}
                max={500}
                value={settings.dailyLimit}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    dailyLimit: Number(e.target.value),
                  })
                }
              />
            </label>
            <label>
              每日新卡上限
              <input
                aria-label="每日新卡上限"
                type="number"
                min={0}
                max={settings.dailyLimit}
                value={settings.newLimit}
                onChange={(e) =>
                  setSettings({ ...settings, newLimit: Number(e.target.value) })
                }
              />
            </label>
            <label className="review-check">
              <input
                type="checkbox"
                checked={settings.autoWrong}
                onChange={(e) =>
                  setSettings({ ...settings, autoWrong: e.target.checked })
                }
              />
              新错题自动加入复习
            </label>
            <label>
              学习时区
              <input
                aria-label="学习时区"
                value={settings.timezone}
                onChange={(e) =>
                  setSettings({ ...settings, timezone: e.target.value })
                }
              />
            </label>
            <p>
              日程在本机计算。限额适用于全部课程；改变时区不改动已保存的到期时刻。
            </p>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="learning-actions">
              <button type="button" onClick={() => setSettings(null)}>
                取消
              </button>
              <button className="primary" disabled={busy}>
                保存设置
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
