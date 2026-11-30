import { useEffect, useRef, useState } from "react";
import { type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { type Anchor, type ChatThread, type Turn, type Note } from "./types";
import { extractPage, cropSelection } from "./pdf-context";
import { ChatModelPicker } from "./ChatModelPicker";
import { AnswerContent } from "./AnswerContent";
import { ResizeHandle, useSavedSize } from "./ResizeHandle";
import "./chat.css";
import { AgentEvidence } from "./AgentEvidence";
import { openStudyQuestion } from "./StudyQuestions";
import { mergeQuestionSeed, QUESTION_LIMIT } from "./chat-drafts";

type Draft = {
  question: string;
  scope: string;
  search: boolean;
  threadId: string;
  seedKey?: number;
};
const drafts = new Map<string, Draft>();
export function clearChatDrafts() {
  drafts.clear();
}

type Props = {
  doc: string;
  pdf: PDFDocumentProxy;
  selection: Anchor | null;
  page: number;
  active: boolean;
  readerVisible: boolean;
  locate: (anchor: Anchor) => void;
  saved: (note: Note) => void;
  clear: () => void;
  seed?: { key: number; text?: string; thread?: string; turn?: string };
};
export function AiPanel({
  doc,
  pdf,
  selection,
  page,
  active,
  readerVisible,
  locate,
  saved,
  clear,
  seed,
}: Props) {
  const savedDraft = useRef(drafts.get(doc));
  const seedKey = useRef(savedDraft.current?.seedKey);
  const [threads, setThreads] = useState<ChatThread[]>([]),
    [thread, setThread] = useState<ChatThread | null>(null),
    [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState(savedDraft.current?.question || ""),
    [scope, setScope] = useState(savedDraft.current?.scope || "free"),
    [search, setSearch] = useState(savedDraft.current?.search || false),
    [seedNotice, setSeedNotice] = useState("");
  const [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [index, setIndex] = useState(0),
    [indexError, setIndexError] = useState("");
  const [running, setRunning] = useState(""),
    [pending, setPending] = useState(""),
    [modelBusy, setModelBusy] = useState(false),
    [modelReady, setModelReady] = useState(false);
  const mounted = useRef(true),
    generation = useRef(0),
    activeThread = useRef(""),
    requestId = useRef("");
  const input = useRef<HTMLTextAreaElement>(null),
    messages = useRef<HTMLDivElement>(null),
    stickToBottom = useRef(true);
  const draftVersion = useRef(0);
  const sending = useRef(false);
  const [jumpTarget, setJumpTarget] = useState<{
    id: string;
    key: number;
  } | null>(null);
  useEffect(() => {
    if (seed?.thread) {
      cancelCurrent();
      void open(
        seed.thread,
        true,
        seed.turn ? { id: seed.turn, key: seed.key } : undefined,
      );
    }
  }, [seed?.key]);
  useEffect(() => {
    if (!seed?.text || seedKey.current === seed.key) return;
    seedKey.current = seed.key;
    generation.current++;
    cancelCurrent();
    activeThread.current = "";
    setThread(null);
    setTurns([]);
    setPending("");
    setScope("free");
    const merged = mergeQuestionSeed(question, seed.text);
    setQuestion(merged.question);
    setSeedNotice(
      merged.truncated
        ? "已保留原草稿，并按输入上限截取附加内容；发送前可编辑。"
        : "",
    );
    draftVersion.current++;
    setBusy("");
    setError("");
  }, [seed?.key]);
  useEffect(() => {
    drafts.set(doc, {
      question,
      scope,
      search,
      threadId: thread?.id || "",
      seedKey: seedKey.current,
    });
  }, [doc, question, scope, search, thread]);
  const [inputHeight, setInputHeight] = useSavedSize(
    "study-input-height",
    82,
    64,
    260,
  );
  function cancelCurrent() {
    if (requestId.current) void window.study.chatCancel(requestId.current);
    requestId.current = "";
    sending.current = false;
    setRunning("");
  }
  useEffect(() => {
    if (readerVisible) return;
    generation.current++;
    cancelCurrent();
    setBusy("");
    setPending("");
  }, [readerVisible]);
  useEffect(() => {
    mounted.current = true;
    let stopped = false;
    const cached = savedDraft.current;
    if (
      cached?.threadId &&
      !seed?.thread &&
      (!seed?.text || cached.seedKey === seed.key)
    )
      void open(cached.threadId, true);
    window.study
      .chatThreads(doc)
      .then((rows) => {
        if (!stopped) setThreads(rows);
      })
      .catch((e) => {
        if (!stopped) setError(String(e));
      });
    (async () => {
      const { epoch } = await window.study.workspaceIndexStatus();
      for (let page = 1; page <= pdf.numPages; page++) {
        const blocks = await extractPage(pdf, page);
        if (stopped) return;
        await window.study.workspaceIndexPage(epoch, doc, page, blocks);
        if (stopped) return;
        setIndex(page);
      }
    })().catch((e) => {
      if (!stopped) setIndexError(String(e));
    });
    return () => {
      stopped = true;
      mounted.current = false;
      generation.current++;
      if (requestId.current) void window.study.chatCancel(requestId.current);
    };
  }, [doc, pdf]);
  useEffect(() => {
    if (!thread || !turns.some((t) => t.status === "pending")) return;
    const id = thread.id,
      timer = setInterval(() => {
        window.study
          .chatTurns(id)
          .then((rows) => {
            if (mounted.current && activeThread.current === id) setTurns(rows);
          })
          .catch(() => {});
      }, 800);
    return () => clearInterval(timer);
  }, [thread, turns]);
  useEffect(() => {
    if (active && messages.current && stickToBottom.current)
      messages.current.scrollTop = messages.current.scrollHeight;
  }, [turns, pending, thread?.id, active]);
  useEffect(() => {
    if (!jumpTarget || !active || !turns.some((t) => t.id === jumpTarget.id))
      return;
    const target = document.getElementById("turn-" + jumpTarget.id);
    if (!target) return;
    stickToBottom.current = false;
    target.scrollIntoView({ block: "start" });
    target.focus({ preventScroll: true });
    setJumpTarget(null);
  }, [jumpTarget, turns, active]);
  useEffect(() => {
    if (!selection) return;
    const current = ++generation.current;
    setBusy("正在准备选区…");
    setError("");
    cancelCurrent();
    (async () => {
      const image =
        selection.kind === "box" || selection.kind === "ink"
          ? await cropSelection(pdf, selection)
          : "";
      if (current !== generation.current || !mounted.current) return;
      const next = await window.study.chatCreate(doc, selection, image);
      if (current !== generation.current || !mounted.current) return;
      activeThread.current = next.id;
      stickToBottom.current = true;
      setThread(next);
      setTurns([]);
      setPending("");
      setScope("page");
      input.current?.focus();
      const rows = await window.study.chatThreads(doc);
      if (current === generation.current && mounted.current) setThreads(rows);
    })()
      .catch((e) => {
        if (current === generation.current && mounted.current)
          setError(String(e));
      })
      .finally(() => {
        if (current === generation.current && mounted.current) setBusy("");
      });
  }, [selection, doc, pdf]);
  async function open(
    id: string,
    keepDraft = false,
    target?: { id: string; key: number },
  ) {
    const current = ++generation.current,
      draft = draftVersion.current;
    setError("");
    setJumpTarget(null);
    setBusy("正在读取会话…");
    try {
      const [next, rows] = await Promise.all([
        window.study.chatThread(id),
        window.study.chatTurns(id),
      ]);
      if (current !== generation.current || !mounted.current) return;
      activeThread.current = id;
      stickToBottom.current = !target;
      setThread(next);
      setTurns(rows);
      if (target) setJumpTarget(target);
      setPending("");
      if (!keepDraft && draft === draftVersion.current) setQuestion("");
      const previous = rows.filter((t) => t.status === "complete").at(-1);
      if (!keepDraft)
        setScope(next.anchor || previous?.sources.length ? "page" : "free");
    } catch (e) {
      if (current === generation.current && mounted.current)
        setError(String(e));
    } finally {
      if (current === generation.current && mounted.current) setBusy("");
    }
  }
  function reset(keepDraft = false) {
    generation.current++;
    cancelCurrent();
    setScope("free");
    activeThread.current = "";
    clear();
    setThread(null);
    setTurns([]);
    setPending("");
    setBusy("");
    setError("");
    if (!keepDraft) setQuestion("");
  }
  async function send() {
    if (
      !question.trim() ||
      busy ||
      running ||
      sending.current ||
      modelBusy ||
      !modelReady
    )
      return;
    const current = generation.current,
      draft = draftVersion.current,
      questionSent = question;
    sending.current = true;
    setRunning("preparing");
    setError("");
    setPending(questionSent);
    stickToBottom.current = true;
    try {
      let target = thread;
      if (!target) {
        target = await window.study.chatCreate(doc, null, "");
        if (current !== generation.current || !mounted.current) return;
        activeThread.current = target.id;
        setThread(target);
        setTurns([]);
        const rows = await window.study.chatThreads(doc);
        if (current !== generation.current || !mounted.current) return;
        setThreads(rows);
      }
      const request = await window.study.chatPrepare(
        target.id,
        questionSent,
        scope,
        page,
        search,
      );
      if (current !== generation.current || !mounted.current) return;
      requestId.current = request.id;
      setRunning(request.id);
      const turn = await window.study.chatSend(request.id);
      if (current !== generation.current || !mounted.current) return;
      const rows = await window.study.chatTurns(target.id);
      if (current !== generation.current || !mounted.current) return;
      setTurns(rows);
      setPending("");
      if (turn.status === "complete") {
        if (draftVersion.current === draft) setQuestion("");
      } else setError(turn.error);
    } catch (e) {
      if (current === generation.current && mounted.current) {
        setPending("");
        setError(String(e));
      }
    } finally {
      if (current === generation.current && mounted.current) {
        requestId.current = "";
        sending.current = false;
        setRunning("");
      }
    }
  }
  const blocked = !!busy || !!running;
  return (
    <aside className="ai-panel">
      <header className="chat-header">
        <div className="panel-heading">
          <h2>课件问答</h2>
          <button disabled={blocked} onClick={() => reset()}>
            新会话
          </button>
        </div>
        <p className="muted index-status">
          {index === pdf.numPages
            ? "课件文字已就绪"
            : "正在读取课件文字 " + index + "/" + pdf.numPages}
          {indexError && " · 部分页面无法提取文字，可框图提问"}
        </p>
        {threads.length > 0 && (
          <select
            aria-label="历史会话"
            value={thread?.id || ""}
            disabled={blocked}
            onChange={(e) => void open(e.target.value)}
          >
            <option value="" disabled>
              历史会话
            </option>
            {threads.map((t) => (
              <option key={t.id} value={t.id}>
                {t.anchor
                  ? `第 ${t.anchor.page} 页 · ${t.anchor.quote.slice(0, 22) || "图表选区"}`
                  : "无选区会话"}{" "}
                · {new Date(t.created).toLocaleTimeString()}
              </option>
            ))}
          </select>
        )}
      </header>
      <div className="chat-content">
        <div
          className="chat-messages"
          ref={messages}
          onScroll={(e) => {
            const el = e.currentTarget;
            stickToBottom.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 70;
          }}
        >
          {!thread && (
            <div className="chat-empty">
              <strong>自由交流，也可以结合课件</strong>
              <p>
                直接输入问题即可发送。选择“当前页”或“课件相关内容”可结合文档，也可以拖选文字或框选图表。
              </p>
            </div>
          )}
          {thread && !turns.length && !pending && (
            <p className="muted chat-empty">
              {thread.anchor
                ? `已引用第 ${thread.anchor.page} 页`
                : "会话已就绪"}
              ，在下方输入问题开始讨论。
            </p>
          )}
          <div className="chat-history">
            {turns.map((turn) => (
              <article
                className="chat-turn"
                key={turn.id}
                id={"turn-" + turn.id}
                tabIndex={-1}
              >
                <p className="question">{turn.question}</p>
                <button
                  onClick={() =>
                    openStudyQuestion({
                      title: turn.question.slice(0, 300),
                      source: { kind: "turn", id: turn.id },
                    })
                  }
                >
                  记录疑问
                </button>
                {turn.status === "complete" ? (
                  <>
                    <AnswerContent turn={turn} locate={locate} />
                    <AgentEvidence run={turn.run} />
                    {turn.invalidCitations && (
                      <p className="muted">
                        部分引用无法定位，请结合原页核对。
                      </p>
                    )}
                    {turn.sources.length > 0 && !turn.citations.length && (
                      <p className="muted">回答没有提供有效的课件引用。</p>
                    )}
                    {(thread?.anchor || turn.citations.length > 0) && (
                      <button
                        disabled={!!turn.noteId}
                        onClick={async () => {
                          const target = thread!.id;
                          try {
                            const note = await window.study.chatNote(turn.id);
                            saved(note);
                            const rows = await window.study.chatTurns(target);
                            if (
                              mounted.current &&
                              activeThread.current === target
                            )
                              setTurns(rows);
                          } catch (e) {
                            if (mounted.current) setError(String(e));
                          }
                        }}
                      >
                        {turn.noteId ? "已存入笔记" : "存入笔记"}
                      </button>
                    )}
                  </>
                ) : (
                  <p className="error">
                    {turn.error || "请求处理中"}{" "}
                    <button
                      disabled={blocked}
                      onClick={() => {
                        setQuestion(turn.question);
                        input.current?.focus();
                      }}
                    >
                      再次提问
                    </button>
                  </p>
                )}
              </article>
            ))}
          </div>
          {pending && (
            <article className="chat-turn pending-turn">
              <p className="question">{pending}</p>
              <p className="muted">正在回答…</p>
            </article>
          )}
        </div>
      </div>
      <ResizeHandle
        label="调整输入框高度"
        axis="y"
        value={inputHeight}
        min={64}
        max={260}
        change={setInputHeight}
      />
      <section className="chat-composer" aria-label="提问输入区">
        {thread?.anchor && scope !== "free" ? (
          <details className="source-card" key={thread.id}>
            <summary>
              已引用 · 第 {thread.anchor.page} 页 ·{" "}
              {thread.image ? "图表选区" : thread.anchor.quote.slice(0, 30)}
            </summary>
            <div className="source-content">
              <button onClick={() => thread.anchor && locate(thread.anchor)}>
                第 {thread.anchor.page} 页 · 返回选区 ↗
              </button>
              <button disabled={blocked} onClick={() => reset(true)}>
                移除选区
              </button>
              {thread.image ? (
                <img src={thread.image} alt="本次提问的图表裁剪" />
              ) : (
                <blockquote>{thread.anchor.quote}</blockquote>
              )}
            </div>
          </details>
        ) : (
          <p className="composer-hint">
            {scope === "free"
              ? "自由聊天 · 不发送课件内容"
              : scope === "page"
                ? `结合当前第 ${page} 页`
                : "检索当前课件的相关内容"}
          </p>
        )}
        <textarea
          ref={input}
          aria-label="你的问题"
          placeholder="输入问题，Ctrl + Enter 发送"
          style={{ height: `min(${inputHeight}px, 22vh)` }}
          value={question}
          disabled={!!running}
          maxLength={QUESTION_LIMIT}
          onChange={(e) => {
            draftVersion.current++;
            setQuestion(e.target.value);
          }}
          onKeyDown={(e) => {
            if (
              (e.ctrlKey || e.metaKey) &&
              e.key === "Enter" &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <ChatModelPicker
          active={active}
          disabled={blocked}
          changed={() => {}}
          busy={setModelBusy}
          ready={setModelReady}
        />
        <div className="composer-actions">
          <select
            aria-label="发送范围"
            value={scope}
            disabled={blocked}
            onChange={(e) => {
              if (e.target.value === "free") reset(true);
              setScope(e.target.value);
            }}
          >
            <option value="free">自由聊天</option>
            <option value="selection" disabled={!thread?.anchor}>
              仅选区
            </option>
            <option value="page" disabled={index < page}>
              {thread?.anchor ? "选区与当前页" : "当前页"}
            </option>
            <option value="document" disabled={index < pdf.numPages}>
              课件相关内容
            </option>
          </select>
          <label
            className="search-toggle"
            title="按需使用当前模型服务的联网搜索"
          >
            <input
              aria-label="联网搜索"
              type="checkbox"
              checked={search}
              disabled={blocked}
              onChange={(e) => setSearch(e.target.checked)}
            />
            联网搜索
          </label>
          {running ? (
            <button
              className="primary"
              onClick={() => {
                generation.current++;
                cancelCurrent();
                setPending("");
                setError("已取消请求");
              }}
            >
              停止生成
            </button>
          ) : (
            <button
              className="primary"
              disabled={blocked || modelBusy || !modelReady || !question.trim()}
              onClick={() => void send()}
            >
              发送 ↑
            </button>
          )}
        </div>
        {busy && (
          <p className="composer-status" role="status">
            {busy}
          </p>
        )}
        {running && (
          <p className="composer-status" role="status">
            回答中，离开文档会停止本次请求。
          </p>
        )}
        {error && (
          <p className="error composer-error" role="alert">
            {error}
          </p>
        )}
        {seedNotice && <p className="muted">{seedNotice}</p>}
      </section>
    </aside>
  );
}
