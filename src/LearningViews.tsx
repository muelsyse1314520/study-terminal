import { useEffect, useState } from "react";
import type { Anchor } from "./types";
import type {
  LearningItem,
  LearningJob,
  PracticeSession,
  Knowledge,
} from "./learning-types";
import { LearningCard } from "./LearningContent";
import { ItemSelection } from "./DeleteContent";
import { useLocalFlag } from "./useLocalFlag";
const title = (j?: LearningJob) =>
  j
    ? j.input.options.title ||
      `${j.input.options.start}–${j.input.options.end} 页`
    : "知识点总结";
type Common = {
  items: LearningItem[];
  jobs: LearningJob[];
  filter: string;
  setFilter: (id: string) => void;
  locate: (a: Anchor) => void;
  changed: () => void;
  generate: () => void;
};
export function KnowledgeView({
  items,
  jobs,
  filter,
  setFilter,
  locate,
  changed,
  generate,
}: Common) {
  const [outlineCollapsed, setOutlineCollapsed] = useLocalFlag(
    "study-knowledge-outline-collapsed",
  );
  const [exporting, setExporting] = useState(false),
    [message, setMessage] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => setSelected([]), [filter, items]);
  const visible = items.filter((i) => !filter || i.job === filter);
  const enabled = visible.filter((i) => !i.disabled);
  async function download(format: "pdf" | "md") {
    setExporting(true);
    setMessage("");
    try {
      if (
        await window.study.learningExport(
          enabled[0].doc,
          enabled.map((i) => i.id),
          format,
        )
      )
        setMessage("导出完成");
    } catch (e) {
      setMessage(String(e));
    } finally {
      setExporting(false);
    }
  }
  return (
    <div className="knowledge-layout">
      <nav
        className="knowledge-outline"
        aria-label="知识点目录"
        hidden={outlineCollapsed}
      >
        <button
          onClick={() => setOutlineCollapsed(true)}
          aria-expanded={!outlineCollapsed}
        >
          收起目录
        </button>
        <small>总结目录</small>
        <button
          className={!filter ? "chosen" : ""}
          onClick={() => setFilter("")}
        >
          全部知识点
        </button>
        {jobs
          .filter((j) => j.status === "complete")
          .map((j) => (
            <button
              key={j.id}
              className={filter === j.id ? "chosen" : ""}
              onClick={() => setFilter(j.id)}
            >
              {title(j)}
              <small>{new Date(j.created).toLocaleDateString()}</small>
            </button>
          ))}
        <hr />
        <small>本页提纲</small>
        {visible.map((i, n) => (
          <button
            className="outline-item"
            key={i.id}
            onClick={() =>
              document
                .getElementById("knowledge-" + i.id)
                ?.scrollIntoView({ block: "start", behavior: "smooth" })
            }
          >
            <span>{String(n + 1).padStart(2, "0")}</span>
            {(i.payload as Knowledge).title}
          </button>
        ))}
      </nav>
      <div className="knowledge-scroll">
        <div className="knowledge-document">
          {outlineCollapsed && (
            <button
              className="outline-toggle"
              aria-expanded={false}
              onClick={() => setOutlineCollapsed(false)}
            >
              展开目录
            </button>
          )}
          <header className="document-heading">
            <div>
              <small>复习提纲 · {visible.length} 个知识点</small>
              <h2>
                {filter
                  ? title(jobs.find((j) => j.id === filter)!)
                  : "知识点总览"}
              </h2>
              <p>把课件内容整理成可以反复阅读的笔记。</p>
            </div>
            <div className="export-actions">
              <button
                disabled={!enabled.length || exporting}
                onClick={() => void download("pdf")}
              >
                {exporting ? "正在导出…" : "导出 PDF"}
              </button>
              <button
                disabled={!enabled.length || exporting}
                onClick={() => void download("md")}
              >
                导出 Markdown
              </button>
            </div>
          </header>
          <ItemSelection
            ids={visible.map((i) => i.id)}
            selected={selected}
            setSelected={setSelected}
            done={changed}
          />
          {message && (
            <p role="status" className="learning-notice">
              {message}
            </p>
          )}
          {jobs
            .filter(
              (j) =>
                j.status === "complete" &&
                (!filter || j.id === filter) &&
                j.input.missing.length,
            )
            .map((j) => (
              <p key={j.id} className="learning-notice coverage">
                {title(j)} · 未覆盖的页面：{j.input.missing.join("、")}
                （未提取到文字）
              </p>
            ))}
          {!visible.length && (
            <div className="study-empty">
              <span>01 / 整理</span>
              <h3>让知识形成清晰的脉络</h3>
              <p>
                选择课件页段，生成带原文出处的总结。你可以继续编辑，也可以导出用于复习。
              </p>
              <button className="primary" onClick={generate}>
                生成第一份总结
              </button>
            </div>
          )}
          {items.map((item) => (
            <section
              id={"knowledge-" + item.id}
              key={item.id}
              style={{
                display: !filter || item.job === filter ? "block" : "none",
              }}
            >
              <label className="item-select">
                <input
                  type="checkbox"
                  aria-label={"选择知识点 " + (item.payload as Knowledge).title}
                  checked={selected.includes(item.id)}
                  onChange={(e) =>
                    setSelected((s) =>
                      e.target.checked
                        ? [...s, item.id]
                        : s.filter((id) => id !== item.id),
                    )
                  }
                />
                选择
              </label>
              <LearningCard item={item} locate={locate} changed={changed} />
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
export function ExerciseSets({
  items,
  jobs,
  filter,
  setFilter,
  locate,
  changed,
  generate,
  sessions,
  start,
  resume,
  target,
}: {
  sessions: PracticeSession[];
  start: (ids: string[]) => void;
  resume: (id: string) => void;
  target?: { key: number; id: string };
} & Common) {
  const [section, setSection] = useState<"sets" | "history" | "manage">("sets");
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => setSelected([]), [filter, items]);
  useEffect(() => {
    if (target) setSection("manage");
  }, [target?.key]);
  const active = sessions.filter((s) => s.status !== "complete"),
    completed = sessions.filter((s) => s.status === "complete");
  return (
    <div className="exercise-home">
      <div className="exercise-intro">
        <div>
          <small>02 / 巩固</small>
          <h2>把理解变成掌握</h2>
          <p>选择一组练习，专心作答。提交后查看判断、解析与原文。</p>
        </div>
        <div className="study-stat">
          <strong>{items.filter((i) => !i.disabled).length}</strong>
          <span>可用题目</span>
        </div>
        <div className="study-stat">
          <strong>{completed.length}</strong>
          <span>已完成练习</span>
        </div>
      </div>
      <nav className="exercise-subnav" aria-label="练习内容">
        <button
          className={section === "sets" ? "chosen" : ""}
          onClick={() => setSection("sets")}
        >
          练习集
        </button>
        <button
          className={section === "history" ? "chosen" : ""}
          onClick={() => setSection("history")}
        >
          作答记录 {sessions.length}
        </button>
        <button
          className={section === "manage" ? "chosen" : ""}
          onClick={() => setSection("manage")}
        >
          管理题目
        </button>
      </nav>
      {section === "sets" && (
        <>
          {active.length > 0 && (
            <section className="resume-block">
              <div>
                <small>继续上次练习</small>
                <h3>
                  还有{" "}
                  {active[0].questions.length -
                    Object.values(active[0].answers).filter((a) => a.graded)
                      .length}{" "}
                  题待完成
                </h3>
              </div>
              <button className="primary" onClick={() => resume(active[0].id)}>
                继续练习
              </button>
            </section>
          )}
          <div className="exercise-set-grid">
            {jobs
              .filter((j) => j.status === "complete")
              .map((j) => {
                const qs = items.filter((q) => q.job === j.id && !q.disabled);
                return (
                  <article className="exercise-set" key={j.id}>
                    <small>
                      第 {j.input.options.start}–{j.input.options.end} 页
                    </small>
                    <h3>{j.input.options.title || "课件练习"}</h3>
                    <p>
                      {qs.length} 道题 ·{" "}
                      {j.input.options.types
                        .map(
                          (t) =>
                            ({
                              single: "单选",
                              boolean: "判断",
                              short: "简答",
                            })[t],
                        )
                        .join(" / ")}
                    </p>
                    <footer>
                      <span>{new Date(j.created).toLocaleDateString()}</span>
                      <button
                        className="primary"
                        disabled={!qs.length}
                        onClick={() => start(qs.map((q) => q.id))}
                      >
                        开始练习
                      </button>
                    </footer>
                  </article>
                );
              })}
            {!jobs.some((j) => j.status === "complete") && (
              <div className="study-empty">
                <h3>开始第一组练习</h3>
                <p>从课件或已保存知识点生成题目，作答进度会自动保存。</p>
                <button className="primary" onClick={generate}>
                  生成练习题
                </button>
              </div>
            )}
          </div>
        </>
      )}
      {section === "history" && (
        <div className="session-list">
          {sessions.length ? (
            sessions.map((s) => {
              const answers = Object.values(s.answers).filter((a) => a.graded);
              return (
                <button key={s.id} onClick={() => resume(s.id)}>
                  <div>
                    <strong>
                      {s.status === "complete" ? "查看结果" : "继续练习"}
                    </strong>
                    <span>{new Date(s.created).toLocaleString()}</span>
                  </div>
                  <span>
                    {answers.length} / {s.questions.length} 题 · 正确{" "}
                    {answers.filter((a) => a.correct).length} 题　→
                  </span>
                </button>
              );
            })
          ) : (
            <p className="study-empty">完成一次练习后，这里会显示作答记录。</p>
          )}
        </div>
      )}
      <div
        className="question-management"
        style={{ display: section === "manage" ? "block" : "none" }}
      >
        <label>
          练习批次
          <select
            aria-label="生成批次"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">全部</option>
            {jobs
              .filter((j) => j.status === "complete")
              .map((j) => (
                <option value={j.id} key={j.id}>
                  {title(j)}
                </option>
              ))}
          </select>
        </label>
        <ItemSelection
          ids={items
            .filter((i) => !filter || i.job === filter)
            .map((i) => i.id)}
          selected={selected}
          setSelected={setSelected}
          done={changed}
        />
        {items.map((item) => (
          <div
            key={item.id}
            style={{
              display: !filter || item.job === filter ? "block" : "none",
            }}
          >
            <label className="item-select">
              <input
                type="checkbox"
                aria-label={"选择题目 " + item.id}
                checked={selected.includes(item.id)}
                onChange={(e) =>
                  setSelected((s) =>
                    e.target.checked
                      ? [...s, item.id]
                      : s.filter((id) => id !== item.id),
                  )
                }
              />
              选择题目
            </label>
            <LearningCard item={item} locate={locate} changed={changed} />
          </div>
        ))}
      </div>
    </div>
  );
}
export function GenerationTasks({
  jobs,
  busy,
  action,
}: {
  jobs: LearningJob[];
  busy: boolean;
  action: (fn: () => Promise<unknown>) => void;
}) {
  const [open, setOpen] = useState(false);
  const pending = jobs.filter(
    (j) => j.status === "failed" || j.status === "paused",
  ).length;
  const queueIds = jobs
    .filter((j) => ["queued", "waiting"].includes(j.status))
    .sort((a, b) => (a.state.queuedAt || 0) - (b.state.queuedAt || 0))
    .map((j) => j.id);
  const ordered = [...jobs].sort((a, b) => {
    const rank = (j: LearningJob) =>
      j.status === "running"
        ? 0
        : ["queued", "waiting"].includes(j.status)
          ? 1
          : 2;
    return (
      rank(a) - rank(b) ||
      (rank(a) === 1 ? (a.state.queuedAt || 0) - (b.state.queuedAt || 0) : 0)
    );
  });
  return (
    <details
      className="learning-tasks"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        生成任务 {jobs.length}
        {jobs.some((j) => j.status === "running") ? " · 正在生成" : ""}
        {pending > 0 ? ` · ${pending} 项待处理` : ""}
        {queueIds.length > 0 ? ` · ${queueIds.length} 项排队` : ""}
      </summary>
      <div>
        {ordered.map((j) => (
          <article className="learning-task" key={j.id}>
            <div className="learning-task-info">
              <strong>{title(j)}</strong>
              <small>{j.config.model}</small>
              {j.documentName && (
                <small>
                  {j.documentName} · {j.kind === "summary" ? "知识点" : "练习"}
                </small>
              )}
              <p role="status">
                {
                  {
                    ready: "等待生成",
                    running: "正在生成",
                    paused: "已暂停",
                    failed: "需要重试",
                    complete: "已保存",
                    queued: "排队中",
                    waiting: "等待总结",
                    cancelled: "已取消",
                  }[j.status]
                }{" "}
                · {j.state.batch}/
                {j.kind === "summary"
                  ? j.input.batches.length
                  : Math.ceil(j.input.options.count / 3)}{" "}
                批
              </p>
              {j.error && <p>{j.error}</p>}
              {queueIds.includes(j.id) && (
                <small>队列第 {queueIds.indexOf(j.id) + 1} 项</small>
              )}
              {j.input.options.instructions && (
                <details className="task-instructions">
                  <summary>生成要求</summary>
                  <p>{j.input.options.instructions}</p>
                </details>
              )}
              {Object.values(j.state.searchReports || {}).some(
                (r) => r.status === "unavailable",
              ) && (
                <p className="task-warning">
                  {j.status === "complete"
                    ? "课件内容已完成，网络补充未完成"
                    : "网络补充暂不可用"}
                </p>
              )}
              {j.status === "running" &&
                j.state.searchReports?.[String(j.state.batch)] && (
                  <small>
                    {j.state.searchReports[String(j.state.batch)].message}
                  </small>
                )}
            </div>
            {j.status === "running" ? (
              <button
                onClick={() => action(() => window.study.learningPause(j.id))}
              >
                暂停生成
              </button>
            ) : ["queued", "waiting"].includes(j.status) ? (
              <button
                onClick={() => action(() => window.study.learningCancel(j.id))}
              >
                取消排队
              </button>
            ) : (
              j.status !== "complete" && (
                <div className="learning-task-actions">
                  <small>
                    优先复核已保存草稿；需要重新请求时，沿用任务原模型并可能计费。
                  </small>
                  <button
                    disabled={busy}
                    onClick={() =>
                      action(() => window.study.learningResume(j.id))
                    }
                  >
                    继续 / 重试
                  </button>
                  {j.input.options.search && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        action(() => window.study.learningCourseOnly(j.id))
                      }
                    >
                      仅按课件继续
                    </button>
                  )}
                  {j.error.includes("当前凭据") && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        action(() => window.study.learningReauthorize(j.id))
                      }
                    >
                      使用当前凭据继续
                    </button>
                  )}
                </div>
              )
            )}
            {j.status === "failed" && j.state.raw && (
              <details className="learning-task-draft">
                <summary>未通过校验的草稿</summary>
                <pre>{j.state.raw}</pre>
              </details>
            )}
          </article>
        ))}
      </div>
    </details>
  );
}
