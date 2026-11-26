import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import worker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { ReaderPage } from "./ReaderPage";
import {
  labels,
  type Doc,
  type Note,
  type Anchor,
  type Kind,
  type Mode,
} from "./types";
import "./style.css";
import { ExportDocument } from "./ExportDocument";
import { LearningPanel } from "./LearningPanel";
import { AiPanel, clearChatDrafts } from "./AiPanel";
import { ResizeHandle, useSavedSize } from "./ResizeHandle";
import { ModelSettings } from "./ModelSettings";
import { ReviewCenter } from "./ReviewCenter";
import { QuestionComposer, openStudyQuestion } from "./StudyQuestions";
type ReaderRequest = { key: number; anchor?: Anchor; text?: string };
// Keep the display API and worker on the same compatibility build. Embedded
// TrueType fonts require the matching compatibility polyfills in the worker.
GlobalWorkerOptions.workerSrc = worker;
const api = window.study;
const stem = (name: string) => name.replace(/\.[^.]+$/, "");
function Book({ large = false }: { large?: boolean }) {
  return (
    <svg
      width={large ? 94 : 26}
      height={large ? 94 : 26}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M10 15q10-3 21 4v33q-10-7-21-4z"
        fill="currentColor"
        opacity=".22"
      />
      <path
        d="M32 19q11-8 22-6v34q-12-1-22 6M32 19q-10-7-22-5v33q11-2 22 6V19Z"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path
        d="M38 24l10-4m-10 12 10-4m-32-6 9 3m-9 6 9 3"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
function Workspace({
  initial,
  home,
  notify,
  request,
  visible = true,
  homeLabel = "‹ 资料库",
}: {
  initial: Doc;
  home: () => void;
  notify: (s: string) => void;
  request?: ReaderRequest;
  visible?: boolean;
  homeLabel?: string;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null),
    [notes, setNotes] = useState<Note[]>([]);
  const [page, setPage] = useState(initial.page),
    [zoom, setZoom] = useState(initial.zoom),
    [rotation, setRotation] = useState(initial.rotation);
  const [mode, setMode] = useState<Mode>("read"),
    [panel, setPanel] = useState(true),
    [focus, setFocus] = useState<string | null>(null),
    [jump, setJump] = useState(0);
  const [state, setState] = useState(""),
    [error, setError] = useState(""),
    edits = useRef(0);
  const [tab, setTab] = useState<"notes" | "ai" | "summary" | "exercise">(
    "notes",
  );
  const [view, setView] = useState<"read" | "summary" | "exercise">("read"),
    [returnView, setReturnView] = useState<"summary" | "exercise" | null>(null);
  const [selection, setSelection] = useState<Anchor | null>(null);
  const [aiAnchor, setAiAnchor] = useState<Anchor | null>(null);
  const [sidebarWidth, setSidebarWidth] = useSavedSize(
    "study-sidebar-width",
    360,
    280,
    760,
  );
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  useEffect(() => {
    const resize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const sidebarMax = Math.max(280, Math.min(760, windowWidth - 360));
  const sideWidth = Math.min(sidebarWidth, sidebarMax);
  const selected =
    notes.find((n) => n.id === focus) ??
    (aiAnchor
      ? {
          id: "ai-source",
          doc: initial.id,
          anchor: aiAnchor,
          body: "",
          created: "",
        }
      : null);
  function ask(anchor: Anchor) {
    setView("read");
    setSelection(anchor);
    setAiAnchor(anchor);
    setFocus(null);
    setTab("ai");
    setPanel(true);
  }
  const clearLocation = useCallback(() => {
    setAiAnchor(null);
    const range = window.getSelection();
    if (
      range?.rangeCount &&
      document
        .querySelector(".viewer")
        ?.contains(range.getRangeAt(0).commonAncestorContainer)
    )
      range.removeAllRanges();
  }, []);
  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.isComposing &&
        !event.defaultPrevented
      )
        clearLocation();
    };
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [clearLocation]);
  function aiLocate(anchor: Anchor) {
    if (view !== "read") setReturnView(view);
    setView("read");
    setAiAnchor(anchor);
    setFocus(null);
    setPage(anchor.page);
    setJump((j) => j + 1);
  }
  useEffect(() => {
    if (!request) return;
    setView("read");
    if (request.anchor) aiLocate(request.anchor);
    if (request.text) {
      setTab("ai");
      setPanel(true);
    }
  }, [request?.key]);

  useEffect(() => {
    let closed = false,
      task: ReturnType<typeof getDocument> | undefined;
    (async () => {
      const [bytes, items] = await Promise.all([
        api.pdf(initial.id),
        api.notes(initial.id),
      ]);
      if (closed) return;
      setNotes(items);
      const asset = (name: string) =>
        new URL("./pdf/" + name + "/", document.baseURI).href;
      task = getDocument({
        data: bytes,
        cMapUrl: asset("cmaps"),
        cMapPacked: true,
        standardFontDataUrl: asset("standard_fonts"),
        wasmUrl: asset("wasm"),
        iccUrl: asset("iccs"),
      });
      const file = await task.promise;
      if (!closed) setPdf(file);
    })().catch((e) => {
      if (!closed) setError(String(e));
    });
    return () => {
      closed = true;
      void task?.destroy();
    };
  }, [initial.id]);
  useEffect(() => {
    api
      .progress(initial.id, page, zoom, rotation)
      .catch((e) => setError(String(e)));
  }, [initial.id, page, zoom, rotation]);
  async function add(anchor: Anchor) {
    try {
      const note = await api.annotate(initial.id, anchor, "");
      setNotes((items) => [...items, note]);
      setFocus(note.id);
      setTab("notes");
      setPanel(true);
      setState("已保存");
    } catch (e) {
      setError(String(e));
    }
  }
  function edit(note: Note, body: string) {
    const sequence = ++edits.current;
    setNotes((items) =>
      items.map((n) => (n.id === note.id ? { ...n, body } : n)),
    );
    setState("保存中…");
    api
      .edit(note.id, body)
      .then(() => {
        if (sequence === edits.current) setState("已保存");
      })
      .catch((e) => {
        setState("保存失败");
        setError(String(e));
      });
  }
  function locate(note: Note) {
    setPage(note.anchor.page);
    setFocus(note.id);
    setJump((j) => j + 1);
  }
  const current = notes.filter((n) => n.anchor.page === page).length;
  return (
    <main className="reader">
      <header className="reader-head">
        <button onClick={home}>{homeLabel}</button>
        <div>
          <small>{initial.course}</small>
          <strong>{stem(initial.name)}</strong>
        </div>
        <nav className="workspace-nav" aria-label="学习模式">
          <button
            className={view === "read" ? "chosen" : ""}
            onClick={() => setView("read")}
          >
            阅读
          </button>
          <button
            className={view === "summary" ? "chosen" : ""}
            onClick={() => setView("summary")}
          >
            知识点
          </button>
          <button
            className={view === "exercise" ? "chosen" : ""}
            onClick={() => setView("exercise")}
          >
            练习
          </button>
        </nav>
        <button
          className="right"
          onClick={() =>
            api.original(initial.id).catch((e) => notify(String(e)))
          }
        >
          打开原件 ↗
        </button>
      </header>
      <section
        className="tools"
        style={{ display: view === "read" ? undefined : "none" }}
      >
        {returnView && (
          <button className="return-study" onClick={() => setView(returnView)}>
            ‹ 返回{returnView === "summary" ? "知识点" : "练习"}
          </button>
        )}
        <div className="tool-group">
          {(
            [
              "read",
              "highlight",
              "underline",
              "box",
              "ink",
              "ask-text",
              "ask-box",
            ] as const
          ).map((k) => (
            <button
              className={k === mode ? "active" : ""}
              key={k}
              aria-label={k === "read" ? "阅读工具" : undefined}
              onClick={() => {
                setMode(k);
                if (k.startsWith("ask")) {
                  setTab("ai");
                  setPanel(true);
                }
              }}
            >
              {k === "read"
                ? "阅读"
                : k === "ask-text"
                  ? "选字提问"
                  : k === "ask-box"
                    ? "框图提问"
                    : labels[k]}
            </button>
          ))}
        </div>
        <select
          aria-label="缩放"
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
        >
          {[0.5, 0.75, 1, 1.25, 1.5, 2, 3].map((v) => (
            <option key={v} value={v}>
              {v === 1 ? "适合宽度" : v * 100 + "%"}
            </option>
          ))}
        </select>
        <button onClick={() => setRotation((rotation + 90) % 360)}>
          旋转 ↻
        </button>
        <button
          onClick={clearLocation}
          title="取消临时引用高光和阅读器文字选区（Esc）"
        >
          取消定位
        </button>
        <button
          disabled={!selected?.anchor}
          onClick={() =>
            selected &&
            openStudyQuestion({
              title: selected.anchor.quote.slice(0, 100) || "这处内容还不理解",
              source: {
                kind: "selection",
                doc: initial.id,
                anchor: selected.anchor,
              },
            })
          }
        >
          记录本处疑问
        </button>
        <button className="right" onClick={() => setPanel(!panel)}>
          笔记 {notes.length}
        </button>
      </section>
      {error && (
        <div className="error" role="alert">
          {error} <button onClick={() => setError("")}>关闭</button>
        </div>
      )}
      <div
        className="reader-body"
        style={
          {
            "--sidebar-width": sideWidth + "px",
            display: view === "read" ? "flex" : "none",
          } as React.CSSProperties
        }
      >
        <section className="viewer">
          {pdf ? (
            <ReaderPage
              pdf={pdf}
              page={page}
              navigate={setPage}
              zoom={zoom}
              rotation={rotation}
              mode={mode}
              captureSelection={panel && tab === "ai"}
              notes={notes}
              focus={selected}
              jump={jump}
              save={add}
              ask={ask}
              fail={setError}
            />
          ) : (
            <p className="empty">正在读取课件…</p>
          )}
          <footer>
            <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              ‹ 上一页
            </button>
            <label>
              第{" "}
              <input
                key={page}
                aria-label="页码"
                type="number"
                min={1}
                max={initial.pages}
                defaultValue={page}
                onBlur={(e) => {
                  const p = Number(e.target.value);
                  if (Number.isInteger(p) && p >= 1 && p <= initial.pages)
                    setPage(p);
                  else e.target.value = String(page);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />{" "}
              / {initial.pages} 页
            </label>
            <button
              disabled={page >= initial.pages}
              onClick={() => setPage((p) => p + 1)}
            >
              下一页 ›
            </button>
          </footer>
        </section>
        {panel && (
          <ResizeHandle
            label="调整阅读区与侧栏宽度"
            axis="x"
            value={sideWidth}
            min={280}
            max={sidebarMax}
            change={setSidebarWidth}
          />
        )}
        <section
          className="reader-sidebar"
          style={{ display: panel ? "flex" : "none" }}
        >
          {panel && (
            <div className="side-tabs">
              <button onClick={() => setTab("notes")}>笔记</button>
              <button onClick={() => setTab("ai")}>AI 问答</button>
            </div>
          )}
          {pdf && (
            <div
              className="ai-container"
              style={{ display: panel && tab === "ai" ? "block" : "none" }}
            >
              <AiPanel
                doc={initial.id}
                pdf={pdf}
                selection={selection}
                page={page}
                active={visible && view === "read" && panel && tab === "ai"}
                readerVisible={visible}
                seed={request}
                clear={() => setAiAnchor(null)}
                locate={aiLocate}
                saved={(note) =>
                  setNotes((items) =>
                    items.some((n) => n.id === note.id)
                      ? items
                      : [...items, note],
                  )
                }
              />
            </div>
          )}
          {panel && tab === "notes" && (
            <aside className="notes">
              <small>课件批注</small>
              <h2>我的笔记</h2>
              <p className="muted">
                共 {notes.length} 条 · 本页 {current} 条
              </p>
              {!notes.length && (
                <div className="note-hint">
                  使用上方的高亮、下划线或圈画工具，在原页标记后即可写笔记。
                </div>
              )}
              {[...notes].reverse().map((n) => (
                <article
                  key={n.id}
                  className={focus === n.id ? "note selected" : "note"}
                >
                  <button className="anchor" onClick={() => locate(n)}>
                    第 {n.anchor.page} 页 · {labels[n.anchor.kind]} ↗
                  </button>
                  <button className="ask-note" onClick={() => ask(n.anchor)}>
                    问 AI
                  </button>
                  <button
                    onClick={() =>
                      openStudyQuestion({
                        title:
                          n.body.slice(0, 100) ||
                          n.anchor.quote.slice(0, 100) ||
                          "这处内容还不理解",
                        source: { kind: "note", id: n.id },
                      })
                    }
                  >
                    记录疑问
                  </button>
                  {n.anchor.quote && <blockquote>{n.anchor.quote}</blockquote>}
                  {focus === n.id ? (
                    <>
                      <textarea
                        aria-label="笔记正文"
                        placeholder="写下你的想法…"
                        value={n.body}
                        onChange={(e) => edit(n, e.target.value)}
                      />
                      <div className="note-actions">
                        <small>{state}</small>
                        <button
                          onClick={async () => {
                            if (!window.confirm("删除这条笔记及其标记？"))
                              return;
                            try {
                              await api.remove(n.id);
                              setNotes((items) =>
                                items.filter((i) => i.id !== n.id),
                              );
                              setFocus(null);
                            } catch (e) {
                              setError(String(e));
                            }
                          }}
                        >
                          删除
                        </button>
                      </div>
                    </>
                  ) : (
                    <button className="body-preview" onClick={() => locate(n)}>
                      {n.body || "添加笔记…"}
                    </button>
                  )}
                </article>
              ))}
            </aside>
          )}
        </section>
      </div>
      {pdf && (
        <LearningPanel
          doc={initial}
          pdf={pdf}
          page={page}
          kind={view === "exercise" ? "exercise" : "summary"}
          active={view !== "read"}
          locate={aiLocate}
        />
      )}
    </main>
  );
}
function App() {
  const [showSettings, setShowSettings] = useState(false);
  const [section, setSection] = useState<"today" | "library" | "review">(
      "today",
    ),
    [readerOpen, setReaderOpen] = useState(false),
    [request, setRequest] = useState<ReaderRequest>(),
    [libraryGeneration, setLibraryGeneration] = useState(0);
  const [docs, setDocs] = useState<Doc[]>([]),
    [doc, setDoc] = useState<Doc | null>(null),
    [filter, setFilter] = useState(""),
    [query, setQuery] = useState("");
  const [importing, setImporting] = useState(false),
    [course, setCourse] = useState(""),
    [busy, setBusy] = useState(""),
    [message, setMessage] = useState("");
  const load = useCallback(async () => setDocs(await api.list()), []);
  useEffect(() => {
    load().catch((e) => setMessage(String(e)));
  }, [load]);
  async function enter() {
    setImporting(false);
    setMessage("");
    setBusy("正在导入课件…");
    try {
      const added = await api.import(course.trim() || "未分类");
      if (added) {
        await load();
        setDoc(added);
        setReaderOpen(true);
        setSection("library");
        setRequest(undefined);
      }
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy("");
    }
  }
  async function archive(action: "backup" | "restore") {
    setBusy(action === "backup" ? "正在备份…" : "正在校验备份…");
    try {
      if (await api[action]()) {
        if (action === "restore") {
          clearChatDrafts();
          setDoc(null);
          setReaderOpen(false);
          setRequest(undefined);
          setLibraryGeneration((n) => n + 1);
          setFilter("");
          setQuery("");
          await load();
        }
        setMessage(action === "backup" ? "备份已导出" : "已打开恢复的资料库");
      }
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy("");
    }
  }
  const courses = [...new Set(docs.map((d) => d.course))];
  const visible = docs.filter(
    (d) =>
      (!filter || d.course === filter) &&
      d.name.toLowerCase().includes(query.toLowerCase()),
  );
  const recent = docs.find((d) => d.lastRead > 0);
  const openImport = () => {
    setCourse(filter);
    setImporting(true);
  };
  function openDocument(id: string, anchor?: Anchor, text?: string) {
    const target = docs.find((d) => d.id === id);
    if (!target) {
      setMessage("来源课件已不可用，原有学习记录仍保留");
      return;
    }
    setDoc(target);
    setReaderOpen(true);
    setRequest({ key: Date.now(), anchor, text });
  }
  return (
    <>
      {doc && (
        <div style={{ display: readerOpen ? undefined : "none" }}>
          <Workspace
            key={doc.id}
            initial={doc}
            home={() => {
              setReaderOpen(false);
              load().catch((e) => setMessage(String(e)));
            }}
            notify={setMessage}
            request={request}
            visible={readerOpen}
            homeLabel={
              section === "review"
                ? "‹ 返回复习"
                : section === "today"
                  ? "‹ 返回今日学习"
                  : "‹ 资料库"
            }
          />
        </div>
      )}
      <div
        className="library"
        style={{ display: readerOpen ? "none" : undefined }}
      >
        <nav className="study-global-nav">
          <div className="brand">
            <Book />
            学习终端
          </div>
          <div className="nav-title">我的空间</div>
          <button
            className={section === "today" ? "nav-item chosen" : "nav-item"}
            onClick={() => setSection("today")}
          >
            今日学习
          </button>
          <button
            className={section === "library" ? "nav-item chosen" : "nav-item"}
            onClick={() => setSection("library")}
          >
            资料库
          </button>
          <button
            className={section === "review" ? "nav-item chosen" : "nav-item"}
            onClick={() => setSection("review")}
          >
            复习中心
          </button>
          {section === "library" && (
            <>
              <button
                className={!filter ? "nav-item chosen" : "nav-item"}
                onClick={() => setFilter("")}
              >
                ▤　全部资料 <span>{docs.length}</span>
              </button>
              <div className="nav-title">课程</div>
              {courses.map((c) => (
                <button
                  className={filter === c ? "nav-item chosen" : "nav-item"}
                  key={c}
                  onClick={() => setFilter(c)}
                >
                  {c}
                  <span>{docs.filter((d) => d.course === c).length}</span>
                </button>
              ))}
            </>
          )}
          <div className="archives">
            <button onClick={() => setShowSettings(true)}>AI 模型设置</button>
            <button disabled={!!busy} onClick={() => archive("backup")}>
              导出资料库备份
            </button>
            <button disabled={!!busy} onClick={() => archive("restore")}>
              从备份恢复
            </button>
          </div>
        </nav>
        <div
          className="library-main"
          style={{ display: section === "library" ? undefined : "none" }}
        >
          <header className="heading">
            <div>
              <small>个人资料库</small>
              <h1>{filter || "全部资料"}</h1>
            </div>
            <button className="primary" disabled={!!busy} onClick={openImport}>
              ＋ 导入课件
            </button>
          </header>
          {recent && !filter && (
            <section className="recent">
              <Book large />
              <div>
                <small>继续上次阅读</small>
                <h2>{stem(recent.name)}</h2>
                <p>
                  {recent.course}　·　第 {recent.page} / {recent.pages} 页
                </p>
              </div>
              <button onClick={() => openDocument(recent.id)}>
                继续阅读 →
              </button>
            </section>
          )}
          <div className="section-title">
            <h2>
              课件 <em>{visible.length}</em>
            </h2>
            <input
              aria-label="搜索课件"
              placeholder="按文件名搜索"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {!visible.length ? (
            <section className="empty-library">
              <Book large />
              <h2>{docs.length ? "没有匹配的课件" : "导入第一份课件"}</h2>
              <p>
                {docs.length
                  ? "调整课程或搜索词后再试。"
                  : "支持 PDF 和 PowerPoint (.pptx)，导入后即可离线阅读与批注。"}
              </p>
              {!docs.length && (
                <button disabled={!!busy} onClick={openImport}>
                  选择本地文件
                </button>
              )}
            </section>
          ) : (
            <div className="doc-list">
              {visible.map((d) => (
                <button
                  className="doc"
                  key={d.id}
                  onClick={() => openDocument(d.id)}
                >
                  <span className="file-type">
                    {d.name.toLowerCase().endsWith("pptx") ? "PPTX" : "PDF"}
                  </span>
                  <div>
                    <strong>{stem(d.name)}</strong>
                    <p>
                      {d.course}　·　{d.pages} 页　·　导入于{" "}
                      {new Date(d.created).toLocaleString("zh-CN")}
                    </p>
                  </div>
                  <span className="doc-page">第 {d.page} 页 ›</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div
          style={{
            display: section === "library" ? "none" : undefined,
            minWidth: 0,
          }}
        >
          <ReviewCenter
            key={libraryGeneration}
            today={section === "today"}
            active={!readerOpen && section !== "library"}
            docs={docs}
            locate={openDocument}
            library={() => setSection("library")}
            onReview={() => setSection("review")}
          />
        </div>
      </div>
      <QuestionComposer notify={setMessage} />
      {showSettings && <ModelSettings close={() => setShowSettings(false)} />}
      {importing && (
        <div className="veil">
          <form
            className="modal"
            onSubmit={(e) => {
              e.preventDefault();
              enter();
            }}
          >
            <small>本地资料</small>
            <h2>导入课件</h2>
            <label>
              课程名称
              <input
                autoFocus
                list="courses"
                value={course}
                placeholder="未分类"
                onChange={(e) => setCourse(e.target.value)}
              />
            </label>
            <datalist id="courses">
              {courses.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </datalist>
            <p>选择 PDF 或 PPTX，原件会一并保存在资料库中。</p>
            <div>
              <button type="button" onClick={() => setImporting(false)}>
                取消
              </button>
              <button className="primary">选择文件…</button>
            </div>
          </form>
        </div>
      )}
      {busy && (
        <div className="veil">
          <div className="modal">
            {busy}{" "}
            {busy.includes("导入") && (
              <button onClick={() => api.cancel()}>取消导入</button>
            )}
          </div>
        </div>
      )}
      {message && (
        <div role="status" className="toast">
          {message}
          <button aria-label="关闭提示" onClick={() => setMessage("")}>
            ×
          </button>
        </div>
      )}
    </>
  );
}
const exportToken = location.hash.startsWith("#export/")
  ? location.hash.slice(8)
  : null;
createRoot(document.getElementById("root")!).render(
  exportToken ? <ExportDocument token={exportToken} /> : <App />,
);
