import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import worker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { ReaderPage } from "./ReaderPage";
import { useLocalFlag } from "./useLocalFlag";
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
import { Settings, type SettingsTab } from "./Settings";
import { useAppearance, WorkspaceCover } from "./Appearance";
import { LibraryView, emptyFilter } from "./LibraryView";
import { SearchDialog } from "./SearchDialog";
import { Modal } from "./Modal";
import { ConfirmationProvider, useConfirmation } from "./Confirmation";
import { useLibraryIndex } from "./library-index";
import type {
  WorkspaceDoc,
  LibraryFilter,
  SavedView,
  SearchResult,
} from "./workspace-types";
import { ReviewCenter } from "./ReviewCenter";
import { QuestionComposer, openStudyQuestion } from "./StudyQuestions";
import "./workbench.css";
type ReaderRequest = {
  key: number;
  anchor?: Anchor;
  text?: string;
  note?: string;
  thread?: string;
  turn?: string;
  view?: "summary" | "exercise";
  item?: string;
};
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
  const confirm = useConfirmation();
  const [toolsCollapsed, setToolsCollapsed] = useLocalFlag(
    "study-reader-tools-collapsed",
  );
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
    if (request.note) {
      setFocus(request.note);
      setAiAnchor(null);
      setTab("notes");
      setPanel(true);
    }
    if (request.view) setView(request.view);
    if (request.text || request.thread) {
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
        {view === "read" && (
          <div className="reader-display-actions">
            <button
              aria-label={toolsCollapsed ? "展开阅读工具" : "收起阅读工具"}
              aria-expanded={!toolsCollapsed}
              aria-controls="reader-tools"
              onClick={() => setToolsCollapsed(!toolsCollapsed)}
            >
              {toolsCollapsed ? "展开工具" : "收起工具"}
            </button>
            {toolsCollapsed && (
              <>
                <small className="muted">
                  {mode === "read"
                    ? "阅读"
                    : mode === "ask-text"
                      ? "选字提问"
                      : mode === "ask-box"
                        ? "框图提问"
                        : labels[mode]}
                </small>
                <button onClick={() => setPanel(!panel)}>
                  笔记 {notes.length}
                </button>
              </>
            )}
          </div>
        )}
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
        id="reader-tools"
        className="tools"
        hidden={toolsCollapsed || view !== "read"}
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
                            if (
                              !(await confirm({
                                title: "删除笔记",
                                message: "删除这条笔记及其页面标记？",
                                names: [n.body || n.anchor.quote || "空白笔记"],
                                detail: "删除后无法撤销，原课件会保留。",
                                confirmLabel: "删除笔记",
                                danger: true,
                              }))
                            )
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
          target={
            request?.view
              ? { key: request.key, id: request.item || "" }
              : undefined
          }
        />
      )}
    </main>
  );
}
function App() {
  const [settings, setSettings] = useState<SettingsTab | null>(null),
    [searchOpen, setSearchOpen] = useState(false);
  const [section, setSection] = useState<"today" | "library" | "review">(
      "today",
    ),
    [readerOpen, setReaderOpen] = useState(false),
    [request, setRequest] = useState<ReaderRequest>(),
    [libraryGeneration, setLibraryGeneration] = useState(0);
  const [docs, setDocs] = useState<WorkspaceDoc[]>([]),
    [doc, setDoc] = useState<Doc | null>(null),
    [filter, setFilter] = useState<LibraryFilter>(emptyFilter),
    [views, setViews] = useState<SavedView[]>([]);
  const [importing, setImporting] = useState(false),
    [course, setCourse] = useState(""),
    [busy, setBusy] = useState(""),
    [message, setMessage] = useState("");
  const appearance = useAppearance(setMessage),
    index = useLibraryIndex(docs, libraryGeneration, !!busy);
  const load = useCallback(async () => {
    const items = await api.workspaceList();
    setDocs(items);
    setDoc((old) => (old ? items.find((d) => d.id === old.id) || null : null));
  }, []);
  const reloadViews = useCallback(
    async () => setViews(await api.workspaceViews()),
    [],
  );
  useEffect(() => {
    Promise.all([load(), reloadViews()]).catch((e) => setMessage(String(e)));
  }, [load, reloadViews]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "k" &&
        !e.isComposing
      ) {
        e.preventDefault();
        if (
          !document.querySelector("dialog[open]") &&
          !document.querySelector(".veil")
        )
          setSearchOpen(true);
      }
    };
    const open = (e: Event) =>
      setSettings((e as CustomEvent<SettingsTab>).detail || "appearance");
    window.addEventListener("keydown", key);
    window.addEventListener("study-settings", open);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("study-settings", open);
    };
  }, []);
  const courses = [...new Set(docs.map((d) => d.course))].sort();
  const navigate = (next: typeof section) => {
    setSection(next);
    setReaderOpen(false);
    void load().catch((e) => setMessage(String(e)));
  };
  const openLibrary = (courseName = "") => {
    setFilter({ ...emptyFilter, course: courseName });
    navigate("library");
  };
  const openImport = () => {
    setCourse(filter.course);
    setImporting(true);
  };
  async function enter() {
    setImporting(false);
    setBusy("正在导入课件…");
    setMessage("");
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
          setFilter(emptyFilter);
          await Promise.all([load(), reloadViews()]);
        }
        setMessage(action === "backup" ? "备份已导出" : "已打开恢复的资料库");
      }
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy("");
    }
  }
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
  async function openResult(r: SearchResult) {
    setSearchOpen(false);
    if (r.kind === "question") {
      try {
        openStudyQuestion(await api.questionGet(r.id));
      } catch (e) {
        setMessage(String(e));
      }
      return;
    }
    if (!r.doc) return;
    openDocument(r.doc, r.anchor || undefined);
    setRequest({
      key: Date.now(),
      anchor: r.anchor || undefined,
      note: r.kind === "note" ? r.id : undefined,
      thread: r.thread,
      turn: r.kind === "chat" ? r.id : undefined,
      view: r.kind === "summary" || r.kind === "exercise" ? r.kind : undefined,
      item: r.item,
    });
  }
  return (
    <div className="workbench">
      <header className="global-toolbar">
        <button
          className="icon-button"
          aria-label={appearance.value.sidebar ? "收起导航" : "展开导航"}
          disabled={appearance.value.scene === "focus"}
          onClick={() =>
            appearance.save({ sidebar: !appearance.value.sidebar })
          }
        >
          ☰
        </button>
        <span className="toolbar-brand">
          学习终端
          <span>
            {" "}
            /{" "}
            {readerOpen
              ? "学习空间"
              : section === "today"
                ? "今日学习"
                : section === "review"
                  ? "复习中心"
                  : filter.course || "全部资料"}
          </span>
        </span>
        <button className="global-search" onClick={() => setSearchOpen(true)}>
          ⌕　搜索学习内容 <kbd>Ctrl K</kbd>
        </button>
        {appearance.value.scene === "focus" ? (
          <button onClick={() => appearance.save({ scene: "desk" })}>
            退出专注
          </button>
        ) : (
          <button onClick={() => appearance.save({ scene: "focus" })}>
            专注
          </button>
        )}
        <button onClick={() => setSettings("appearance")}>设置</button>
      </header>
      <div className="workbench-content">
        {doc && (
          <div style={{ display: readerOpen ? undefined : "none" }}>
            <Workspace
              key={doc.id}
              initial={doc}
              home={() => {
                setReaderOpen(false);
                void load().catch((e) => setMessage(String(e)));
              }}
              notify={setMessage}
              request={request}
              visible={readerOpen}
              homeLabel={
                section === "review"
                  ? "‹ 返回复习"
                  : section === "today"
                    ? "‹ 返回今日学习"
                    : "‹ " + (filter.course || "全部资料")
              }
            />
          </div>
        )}
        <div
          className="library"
          style={{ display: readerOpen ? "none" : undefined }}
        >
          <nav className="study-global-nav" aria-label="主导航">
            <div className="brand">
              <Book />
              学习终端
            </div>
            <div className="nav-title">我的学习空间</div>
            {(
              [
                ["today", "今日学习", "◷"],
                ["review", "复习中心", "↻"],
              ] as const
            ).map(([id, title, icon]) => (
              <button
                key={id}
                className={section === id ? "nav-item chosen" : "nav-item"}
                aria-current={section === id ? "page" : undefined}
                onClick={() => navigate(id)}
              >
                <span className="nav-icon" aria-hidden>
                  {icon}
                </span>
                {title}
              </button>
            ))}
            <div className="nav-title nav-library-title">资料库</div>
            <button
              aria-label="全部资料"
              aria-current={
                section === "library" && !filter.course ? "page" : undefined
              }
              className={
                "nav-item " +
                (section === "library" && !filter.course ? "chosen" : "")
              }
              onClick={() => openLibrary()}
            >
              全部资料<span>{docs.length}</span>
            </button>
            {courses.map((c) => (
              <button
                aria-label={c}
                aria-current={
                  section === "library" && filter.course === c
                    ? "page"
                    : undefined
                }
                className={
                  "nav-item course-nav-item " +
                  (section === "library" && filter.course === c ? "chosen" : "")
                }
                key={c}
                onClick={() => openLibrary(c)}
              >
                {c}
                <span>{docs.filter((d) => d.course === c).length}</span>
              </button>
            ))}
            <div className="archives">
              <small>属于你的本地学习空间</small>
              <small>v0.6.0 · 阅读与积累</small>
            </div>
          </nav>
          <div className="library-section" hidden={section !== "library"}>
            <WorkspaceCover value={appearance.value} />
            <LibraryView
              key={libraryGeneration}
              docs={docs}
              filter={filter}
              setFilter={setFilter}
              views={views}
              reloadViews={reloadViews}
              open={(id) => openDocument(id)}
              importFile={openImport}
              changed={load}
              notify={setMessage}
              busy={!!busy}
            />
          </div>
          <div
            className="library-section"
            style={{
              display: section === "library" ? "none" : undefined,
              minWidth: 0,
            }}
          >
            <ReviewCenter
              cover={<WorkspaceCover value={appearance.value} />}
              key={libraryGeneration}
              today={section === "today"}
              active={!readerOpen && section !== "library"}
              docs={docs}
              locate={openDocument}
              library={() => openLibrary()}
              onReview={() => setSection("review")}
            />
          </div>
        </div>
      </div>
      <QuestionComposer notify={setMessage} />
      {settings && (
        <Settings
          key={libraryGeneration}
          close={() => setSettings(null)}
          initial={settings}
          appearance={appearance}
          archive={archive}
          busy={!!busy}
          message={message}
        />
      )}
      {searchOpen && (
        <SearchDialog
          close={() => setSearchOpen(false)}
          open={(r) => void openResult(r)}
          indexMessage={index.message}
          retry={index.retry}
          commands={[
            {
              label: "今日学习",
              hint: "继续今天的复习任务",
              run: () => navigate("today"),
            },
            {
              label: "全部资料",
              hint: "查找与整理课程资料",
              run: () => openLibrary(),
            },
            { label: "导入课件", hint: "PDF / PowerPoint", run: openImport },
            {
              label: "复习中心",
              hint: "复习、错题与疑问",
              run: () => navigate("review"),
            },
            {
              label: "外观与阅读",
              hint: "主题、封面与专注场景",
              run: () => setSettings("appearance"),
            },
            {
              label: "AI 服务",
              hint: "管理厂商、接口与密钥",
              run: () => setSettings("ai"),
            },
            {
              label: "数据与备份",
              hint: "导出与恢复资料库",
              run: () => setSettings("data"),
            },
          ]}
        />
      )}
      {importing && (
        <Modal title="导入课件" close={() => setImporting(false)}>
          <form
            className="settings-stack"
            onSubmit={(e) => {
              e.preventDefault();
              void enter();
            }}
          >
            <label>
              课程名称
              <input
                autoFocus
                list="courses"
                maxLength={120}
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
            <button className="primary">选择文件…</button>
          </form>
        </Modal>
      )}
      {busy && !settings && (
        <div className="veil">
          <div className="modal">
            {busy}
            {busy.includes("导入") && (
              <button onClick={() => void api.cancel()}>取消导入</button>
            )}
          </div>
        </div>
      )}
      {message && !settings && (
        <div role="status" className="toast">
          {message}
          <button aria-label="关闭提示" onClick={() => setMessage("")}>
            ×
          </button>
        </div>
      )}
    </div>
  );
}
const exportToken = location.hash.startsWith("#export/")
  ? location.hash.slice(8)
  : null;
createRoot(document.getElementById("root")!).render(
  exportToken ? (
    <ExportDocument token={exportToken} />
  ) : (
    <ConfirmationProvider>
      <App />
    </ConfirmationProvider>
  ),
);
