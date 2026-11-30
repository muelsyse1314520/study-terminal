import { useCallback, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Anchor, Doc } from "./types";
import type {
  LearningItem,
  LearningJob,
  PracticeSession,
  Knowledge,
} from "./learning-types";
import { extractPage } from "./pdf-context";
import { StudyDialog } from "./StudyDialog";
import { KnowledgeView, ExerciseSets, GenerationTasks } from "./LearningViews";
import { typeLabels } from "./LearningContent";
import { Practice } from "./Practice";
import { ChatModelPicker } from "./ChatModelPicker";
import "./learning.css";
import { useLocalFlag } from "./useLocalFlag";
type Chapter = { title: string; start: number; end: number };
const api = window.study;
export function LearningPanel({
  doc,
  pdf,
  page,
  kind,
  active,
  locate,
  target,
}: {
  doc: Doc;
  pdf: PDFDocumentProxy;
  page: number;
  kind: "summary" | "exercise";
  active: boolean;
  locate: (a: Anchor) => void;
  target?: { key: number; id: string };
}) {
  const [summaryCollapsed, setSummaryCollapsed] = useLocalFlag(
    "study-summary-title-collapsed",
  );
  const [exerciseCollapsed, setExerciseCollapsed] = useLocalFlag(
    "study-exercise-title-collapsed",
  );
  const titleCollapsed =
    kind === "summary" ? summaryCollapsed : exerciseCollapsed;
  const setTitleCollapsed =
    kind === "summary" ? setSummaryCollapsed : setExerciseCollapsed;
  const [jobs, setJobs] = useState<LearningJob[]>([]),
    [queue, setQueue] = useState<LearningJob[]>([]),
    [knowledge, setKnowledge] = useState<LearningItem[]>([]),
    [questions, setQuestions] = useState<LearningItem[]>([]),
    [sessions, setSessions] = useState<PracticeSession[]>([]);
  const [start, setStart] = useState(page),
    [end, setEnd] = useState(page),
    [title, setTitle] = useState(""),
    [extrapolate, setExtrapolate] = useState(false),
    [searchFlags, setSearchFlags] = useState({
      summary: false,
      exercise: false,
    }),
    [requiredFlags, setRequiredFlags] = useState({
      summary: false,
      exercise: false,
    }),
    [dependencyJob, setDependencyJob] = useState(""),
    [includeNotes, setIncludeNotes] = useState(true),
    [count, setCount] = useState(6),
    [types, setTypes] = useState(["single", "boolean", "short"]),
    [concepts, setConcepts] = useState<string[]>([]),
    [chapters, setChapters] = useState<Chapter[]>([]);
  const [instructionDrafts, setInstructionDrafts] = useState<
    Record<string, string>
  >(() => {
    try {
      const value = JSON.parse(
        localStorage.getItem("study-generation-instructions-" + doc.id) || "{}",
      );
      return {
        summary:
          typeof value.summary === "string" ? value.summary.slice(0, 4000) : "",
        exercise:
          typeof value.exercise === "string"
            ? value.exercise.slice(0, 4000)
            : "",
      };
    } catch {
      return { summary: "", exercise: "" };
    }
  });
  const instructions = instructionDrafts[kind] || "",
    search = searchFlags[kind],
    requiredSearch = requiredFlags[kind];
  const setSearch = (value: boolean) =>
    setSearchFlags((s) => ({ ...s, [kind]: value }));
  useEffect(() => {
    try {
      localStorage.setItem(
        "study-generation-instructions-" + doc.id,
        JSON.stringify(instructionDrafts),
      );
    } catch {
      /* Local draft storage can be unavailable. */
    }
  }, [doc.id, instructionDrafts]);
  const submitting = useRef(false);
  const [error, setError] = useState(""),
    [preparing, setPreparing] = useState(""),
    [working, setWorking] = useState(false),
    [modelBusy, setModelBusy] = useState(false),
    [modelReady, setModelReady] = useState(false),
    [filters, setFilters] = useState({ summary: "", exercise: "" }),
    [showGenerate, setShowGenerate] = useState(false),
    [practice, setPractice] = useState<PracticeSession | null>(null);
  const filter = filters[kind],
    setFilter = (id: string) => setFilters((f) => ({ ...f, [kind]: id }));
  useEffect(() => {
    if (target) {
      setFilters({ summary: "", exercise: "" });
      setPractice(null);
    }
  }, [target?.key]);
  useEffect(() => {
    if (!active || !target?.id) return;
    const timer = setTimeout(
      () =>
        document
          .getElementById("learning-" + target.id)
          ?.scrollIntoView({ block: "center" }),
      100,
    );
    return () => clearTimeout(timer);
  }, [target?.key, active, knowledge, questions]);
  const mounted = useRef(true),
    cancel = useRef(false),
    refreshId = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++refreshId.current;
    try {
      const [j, k, q, p, queued] = await Promise.all([
        api.learningJobs(doc.id),
        api.learningItems(doc.id, "summary"),
        api.learningItems(doc.id, "exercise"),
        api.practiceList(doc.id),
        api.learningQueue(),
      ]);
      if (mounted.current && n === refreshId.current) {
        setJobs(j);
        setQueue(queued);
        setKnowledge(k);
        setConcepts((ids) =>
          ids.filter((id) =>
            k.some((item) => item.id === id && !item.disabled),
          ),
        );
        setQuestions(q);
        setSessions(p);
      }
    } catch (e) {
      if (mounted.current) setError(String(e));
    }
  }, [doc.id]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancel.current = true;
    };
  }, []);
  useEffect(() => {
    if (active) void refresh();
  }, [active, refresh]);
  useEffect(() => {
    const deleted = (event: Event) => {
      const { kind, ids } = (
        event as CustomEvent<{ kind: string; ids: string[] }>
      ).detail;
      if (
        practice &&
        (ids.includes(practice.doc) ||
          practice.questions.some((q) => ids.includes(q.id)))
      )
        setPractice(null);
      if (kind === "items") void refresh();
    };
    window.addEventListener("study-content-deleted", deleted);
    return () => window.removeEventListener("study-content-deleted", deleted);
  }, [practice, refresh]);
  const pendingJobs = queue.some((j) =>
    ["running", "ready", "queued", "waiting"].includes(j.status),
  );
  useEffect(() => {
    if (!active || !pendingJobs) return;
    const timer = window.setInterval(() => void refresh(), 1800);
    return () => clearInterval(timer);
  }, [active, pendingJobs, refresh]);

  useEffect(() => {
    let closed = false;
    (async () => {
      const outline = await pdf.getOutline(),
        result: Chapter[] = [];
      async function visit(
        items: NonNullable<typeof outline>,
        boundary: number,
      ) {
        const pages = await Promise.all(
          items.map(async (item) => {
            try {
              const d =
                typeof item.dest === "string"
                  ? await pdf.getDestination(item.dest)
                  : item.dest;
              return d
                ? typeof d[0] === "number"
                  ? d[0] + 1
                  : (await pdf.getPageIndex(d[0])) + 1
                : null;
            } catch {
              return null;
            }
          }),
        );
        for (let i = 0; i < items.length; i++) {
          const p = pages[i],
            next = pages.slice(i + 1).find((n) => n !== null && n > (p || 0)),
            last = Math.min(boundary, next ? next - 1 : boundary);
          if (p && p <= last)
            result.push({ title: items[i].title, start: p, end: last });
          if (items[i].items.length) await visit(items[i].items, last);
        }
      }
      if (outline) await visit(outline, doc.pages);
      if (!closed) setChapters(result);
    })().catch(() => {});
    return () => {
      closed = true;
    };
  }, [pdf, doc.pages]);
  const running = queue.some((j) => ["running", "queued"].includes(j.status)),
    busy = working;
  async function generate() {
    if (submitting.current) return;
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 1 ||
      end > doc.pages ||
      end < start
    ) {
      setError("请输入有效的起止页码");
      return;
    }
    setWorking(true);
    submitting.current = true;
    setError("");
    cancel.current = false;
    try {
      const { epoch } = await api.workspaceIndexStatus();
      for (let p = start; p <= end; p++) {
        if (cancel.current) return;
        setPreparing(`正在读取第 ${p} / ${end} 页…`);
        let blocks: Awaited<ReturnType<typeof extractPage>> = [];
        try {
          blocks = await extractPage(pdf, p);
        } catch {
          /* Report as uncovered; never reuse an obsolete page index. */
        }
        if (cancel.current) return;
        await api.workspaceIndexPage(epoch, doc.id, p, blocks);
      }
      if (cancel.current) return;
      const created = await api.learningCreate(doc.id, kind, {
        start,
        end,
        title,
        extrapolate,
        search,
        searchMode: search ? (requiredSearch ? "required" : "optional") : "off",
        instructions,
        requestId: crypto.randomUUID(),
        dependencyJob: kind === "exercise" ? dependencyJob : "",
        includeNotes,
        count,
        types,
        conceptIds: kind === "exercise" && !dependencyJob ? concepts : [],
      });
      setFilter(created.id);
      setShowGenerate(false);
      await refresh();
    } catch (e) {
      if (mounted.current) setError(String(e));
    } finally {
      submitting.current = false;
      if (mounted.current) {
        setPreparing("");
        setWorking(false);
      }
    }
  }
  async function action(fn: () => Promise<unknown>) {
    setError("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(String(e));
    }
  }
  const visibleTasks = queue.filter(
    (j) => j.doc === doc.id || j.status !== "complete",
  );
  const common = {
    locate,
    changed: () => void refresh(),
    generate: () => setShowGenerate(true),
  };
  return (
    <section
      className="learning-panel learning-workspace"
      style={{ display: active ? "flex" : "none" }}
      aria-label={kind === "summary" ? "知识点页面" : "练习页面"}
    >
      <header
        className={
          "learning-page-header" + (titleCollapsed ? " collapsed" : "")
        }
      >
        <div hidden={titleCollapsed}>
          <small>
            {doc.course} / {doc.name.replace(/\.[^.]+$/, "")}
          </small>
          <h1>{kind === "summary" ? "知识点" : "练习"}</h1>
        </div>
        {titleCollapsed && (
          <strong>{kind === "summary" ? "知识点" : "练习"}</strong>
        )}
        <div className="learning-header-actions">
          <button className="primary" onClick={() => setShowGenerate(true)}>
            ＋ {kind === "summary" ? "生成总结" : "生成练习"}
          </button>
          <button
            aria-label={titleCollapsed ? "展开页面标题" : "收起页面标题"}
            aria-expanded={!titleCollapsed}
            onClick={() => setTitleCollapsed(!titleCollapsed)}
          >
            {titleCollapsed ? "展开标题" : "收起标题"}
          </button>
        </div>
      </header>
      {error && (
        <div className="error" role="alert">
          {error}
          <button onClick={() => setError("")}>关闭</button>
        </div>
      )}
      {visibleTasks.length > 0 && (
        <div className="task-strip">
          <GenerationTasks
            jobs={visibleTasks}
            busy={busy}
            action={(fn) => void action(fn)}
          />
        </div>
      )}
      {practice && (
        <div
          className="practice-workspace"
          style={{ display: kind === "exercise" ? "flex" : "none" }}
        >
          <Practice
            key={practice.id}
            initial={practice}
            locate={locate}
            close={() => {
              setPractice(null);
              void refresh();
            }}
            updated={(next) =>
              setPractice((current) =>
                current?.id === next.id ? next : current,
              )
            }
            restart={(next) =>
              setPractice((current) =>
                current?.id === practice.id ? next : current,
              )
            }
          />
        </div>
      )}
      <div
        className="learning-view"
        style={{ display: kind === "exercise" && practice ? "none" : "flex" }}
      >
        <div
          className="study-view"
          style={{ display: kind === "summary" ? "flex" : "none" }}
        >
          <KnowledgeView
            {...common}
            jobs={jobs.filter((j) => j.kind === "summary")}
            filter={filters.summary}
            setFilter={(id) => setFilters((f) => ({ ...f, summary: id }))}
            items={knowledge}
          />
        </div>
        <div
          className="study-view"
          style={{ display: kind === "exercise" ? "flex" : "none" }}
        >
          <ExerciseSets
            target={target}
            {...common}
            jobs={jobs.filter((j) => j.kind === "exercise")}
            filter={filters.exercise}
            setFilter={(id) => setFilters((f) => ({ ...f, exercise: id }))}
            items={questions}
            sessions={sessions}
            start={(ids) =>
              void action(async () =>
                setPractice(await api.practiceStart(doc.id, ids)),
              )
            }
            resume={(id) =>
              void action(async () => setPractice(await api.practiceGet(id)))
            }
          />
        </div>
      </div>
      <StudyDialog
        open={showGenerate && active}
        busy={working}
        title={kind === "summary" ? "生成知识点总结" : "生成练习题"}
        close={() => setShowGenerate(false)}
      >
        <div className="generation-form">
          <fieldset disabled={busy}>
            <div className="learning-actions">
              <button
                onClick={() => {
                  setStart(page);
                  setEnd(page);
                }}
              >
                当前页
              </button>
              <button
                onClick={() => {
                  setStart(1);
                  setEnd(doc.pages);
                }}
              >
                整份课件
              </button>
            </div>
            {chapters.length > 0 && (
              <label>
                课件章节
                <select
                  aria-label="课件章节"
                  defaultValue=""
                  onChange={(e) => {
                    const c = chapters[Number(e.target.value)];
                    if (c) {
                      setStart(c.start);
                      setEnd(c.end);
                      setTitle(c.title);
                    }
                  }}
                >
                  <option value="" disabled>
                    选择书签章节
                  </option>
                  {chapters.map((c, i) => (
                    <option key={i} value={i}>
                      {c.title}（{c.start}–{c.end}页）
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="page-range">
              <label>
                从第
                <input
                  aria-label="起始页"
                  type="number"
                  min={1}
                  max={doc.pages}
                  value={start}
                  onChange={(e) => setStart(Number(e.target.value))}
                />
              </label>
              <label>
                到第
                <input
                  aria-label="结束页"
                  type="number"
                  min={start}
                  max={doc.pages}
                  value={end}
                  onChange={(e) => setEnd(Number(e.target.value))}
                />
              </label>
              <span>页</span>
            </div>
            <label>
              名称（可选）
              <input
                aria-label="学习任务名称"
                placeholder="例如：第一章复习"
                maxLength={200}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={includeNotes}
                onChange={(e) => setIncludeNotes(e.target.checked)}
              />
              参考该页段的个人笔记
            </label>
            <label>
              生成要求（可选）
              <textarea
                aria-label="生成要求"
                rows={4}
                maxLength={4000}
                value={instructions}
                placeholder={
                  kind === "summary"
                    ? "例如：重点讲公式推导和适用条件，比较易混概念，面向初学者。"
                    : "例如：重点考查易错点与应用，难度中等，每题给出详细解析。"
                }
                onChange={(e) =>
                  setInstructionDrafts((d) => ({
                    ...d,
                    [kind]: e.target.value,
                  }))
                }
              />
              <small>
                {instructions.length}/4000 ·
                要求会用于检索和生成；题量、题型与页段以此表单为准。
              </small>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={extrapolate}
                onChange={(e) => {
                  setExtrapolate(e.target.checked);
                  if (!e.target.checked) setSearch(false);
                }}
              />
              {kind === "summary"
                ? "包含简单外推，并标明适用条件"
                : "包含外推应用题"}
            </label>
            <label className="check-row">
              <input
                aria-label="联网补充"
                type="checkbox"
                checked={search}
                onChange={(e) => {
                  setSearch(e.target.checked);
                  if (e.target.checked) setExtrapolate(true);
                }}
              />
              联网补充（实际引用网页的内容单独标注）
            </label>
            {search && (
              <div>
                <label className="check-row">
                  <input
                    type="checkbox"
                    aria-label="必须取得网络来源"
                    checked={requiredSearch}
                    onChange={(e) =>
                      setRequiredFlags((s) => ({
                        ...s,
                        [kind]: e.target.checked,
                      }))
                    }
                  />
                  必须取得网络来源，否则暂停
                </label>
                <p className="muted">
                  默认优先完成课件内容；网络补充失败时标明未完成。搜索最多补试一次，可能增加用量。
                </p>
              </div>
            )}
            {kind === "exercise" && (
              <>
                <label>
                  题目数量
                  <input
                    aria-label="题目数量"
                    type="number"
                    min={1}
                    max={30}
                    value={count}
                    onChange={(e) => setCount(Number(e.target.value))}
                  />
                </label>
                <div className="learning-actions">
                  {Object.entries(typeLabels).map(([t, label]) => (
                    <label className="check-row" key={t}>
                      <input
                        type="checkbox"
                        checked={types.includes(t)}
                        onChange={(e) =>
                          setTypes((ts) =>
                            e.target.checked
                              ? [...ts, t]
                              : ts.filter((x) => x !== t),
                          )
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
                <details>
                  <summary>参考已保存知识点（已选 {concepts.length}）</summary>
                  {knowledge
                    .filter((k) => !k.disabled)
                    .map((k) => (
                      <label className="check-row" key={k.id}>
                        <input
                          type="checkbox"
                          disabled={!!dependencyJob}
                          checked={concepts.includes(k.id)}
                          onChange={(e) =>
                            setConcepts((c) =>
                              e.target.checked
                                ? [...c, k.id]
                                : c.filter((id) => id !== k.id),
                            )
                          }
                        />
                        {(k.payload as Knowledge).title}
                      </label>
                    ))}
                  {!knowledge.length && (
                    <p>可以直接从课件出题，也可以先生成知识点。</p>
                  )}
                </details>
                <label>
                  等待总结任务后出题
                  <select
                    aria-label="依赖总结任务"
                    value={dependencyJob}
                    onChange={(e) => {
                      setDependencyJob(e.target.value);
                      if (e.target.value) setConcepts([]);
                    }}
                  >
                    <option value="">不等待，直接使用课件或已选知识点</option>
                    {jobs
                      .filter(
                        (j) => j.kind === "summary" && j.status !== "cancelled",
                      )
                      .map((j) => (
                        <option key={j.id} value={j.id}>
                          {j.input.options.title || "知识点总结"} ·{" "}
                          {new Date(j.created).toLocaleString("zh-CN")}
                        </option>
                      ))}
                  </select>
                  {dependencyJob && (
                    <small>
                      总结完成后选取本页段内的知识点，最多参考 {count}{" "}
                      项；失败时可先重试总结。网络延伸需勾选允许外推。
                    </small>
                  )}
                </label>
              </>
            )}
          </fieldset>
          {active && showGenerate && (
            <ChatModelPicker
              active={active && showGenerate}
              disabled={busy}
              changed={() => {}}
              busy={setModelBusy}
              ready={setModelReady}
            />
          )}
          <p className="muted">
            只发送所选页段的文字及勾选内容。扫描页、未提取的图表不计入总结；生成结果请结合原文核对。
            {kind === "exercise" &&
              "出题会优先使用所选知识点；未选时从页段抽取考点，不保证覆盖全部内容。"}
          </p>
          <button
            className="primary"
            disabled={
              busy ||
              modelBusy ||
              !modelReady ||
              (kind === "exercise" && !types.length)
            }
            onClick={() => void generate()}
          >
            {running
              ? "加入队列"
              : kind === "summary"
                ? "生成知识点"
                : "生成练习题"}
          </button>
          {preparing && (
            <p role="status">
              {preparing}
              <button
                onClick={() => {
                  cancel.current = true;
                }}
              >
                停止读取
              </button>
            </p>
          )}
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </StudyDialog>
    </section>
  );
}
