import { useEffect, useRef, useState } from "react";
import {
  TextLayer,
  type PDFDocumentProxy,
  type PageViewport,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import "pdfjs-dist/web/pdf_viewer.css";
import {
  type Anchor,
  type Kind,
  type Note,
  type Point,
  type Mode,
} from "./types";

type Props = {
  pdf: PDFDocumentProxy;
  page: number;
  zoom: number;
  rotation: number;
  mode: Mode;
  captureSelection: boolean;
  ask: (anchor: Anchor) => void;
  notes: Note[];
  focus: Note | null;
  jump: number;
  save: (anchor: Anchor) => void;
  fail: (message: string) => void;
  navigate: (page: number) => void;
};
type PageLink = { id: string; rect: number[]; page: number };
type View = { vp: PageViewport; width: number; height: number };
export function ReaderPage({
  pdf,
  page,
  zoom,
  rotation,
  mode,
  captureSelection,
  notes,
  focus,
  jump,
  save,
  ask,
  fail,
  navigate,
}: Props) {
  const scroller = useRef<HTMLDivElement>(null),
    sheet = useRef<HTMLDivElement>(null),
    layers = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0),
    [view, setView] = useState<View | null>(null);
  const [drawing, setDrawing] = useState<Point[]>([]),
    stroke = useRef<Point[]>([]);
  const [textReady, setTextReady] = useState(false);
  const [resolved, setResolved] = useState<Point[] | null>(null);
  const [review, setReview] = useState(false);
  const [links, setLinks] = useState<PageLink[]>([]);

  useEffect(() => {
    let active = true;
    setLinks([]);
    scroller.current?.scrollTo(0, 0);
    (async () => {
      const source = await pdf.getPage(page);
      const annotations = await source.getAnnotations({ intent: "display" });
      const internal = annotations.filter(
        (a) =>
          a.subtype === "Link" &&
          a.dest &&
          !a.url &&
          !a.unsafeUrl &&
          !a.action &&
          Array.isArray(a.rect) &&
          a.rect.length === 4 &&
          a.rect.every(Number.isFinite),
      );
      const results = await Promise.allSettled(
        internal.map(async (a) => {
          const dest =
            typeof a.dest === "string"
              ? await pdf.getDestination(a.dest)
              : a.dest;
          if (!Array.isArray(dest) || dest[0] == null) return null;
          const index =
            typeof dest[0] === "number"
              ? dest[0]
              : await pdf.getPageIndex(dest[0]);
          if (!Number.isInteger(index) || index < 0 || index >= pdf.numPages)
            return null;
          return {
            id: String(a.id),
            rect: a.rect as number[],
            page: index + 1,
          };
        }),
      );
      if (active)
        setLinks(
          results.flatMap((r) =>
            r.status === "fulfilled" && r.value ? [r.value] : [],
          ),
        );
    })().catch(() => {
      /* A broken link dictionary should not interrupt page rendering. */
    });
    return () => {
      active = false;
    };
  }, [pdf, page]);
  useEffect(() => {
    const element = scroller.current!;
    const measure = () => {
      // The reader stays mounted while another workspace is visible.
      // Ignore its hidden size rather than rendering a miniature page.
      if (!element.clientWidth) return;
      const style = getComputedStyle(element);
      const padding =
        parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      setAvailable(Math.max(1, Math.floor(element.clientWidth - padding - 2)));
    };
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!available) return;
    let disposed = false,
      render:
        | ReturnType<Awaited<ReturnType<typeof pdf.getPage>>["render"]>
        | undefined,
      textLayer: TextLayer | undefined;
    const host = layers.current!;
    setView(null);
    setTextReady(false);
    setResolved(null);
    setReview(false);
    setDrawing([]);
    stroke.current = [];
    host.replaceChildren();
    (async () => {
      const p = await pdf.getPage(page);
      if (disposed) return;
      const angle = (p.rotate + rotation) % 360;
      const base = p.getViewport({ scale: 1, rotation: angle });
      const vp = p.getViewport({
        scale: (available / base.width) * zoom,
        rotation: angle,
      });
      const canvas = document.createElement("canvas"),
        text = document.createElement("div");
      text.className = "textLayer";
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        2,
        Math.sqrt(24000000 / (vp.width * vp.height)),
      );
      canvas.width = Math.max(1, Math.round(vp.width * ratio));
      canvas.height = Math.max(1, Math.round(vp.height * ratio));
      canvas.style.width = vp.width + "px";
      canvas.style.height = vp.height + "px";
      host.replaceChildren(canvas, text);
      sheet.current!.style.setProperty(
        "--total-scale-factor",
        String(vp.scale * p.userUnit),
      );
      sheet.current!.style.setProperty("--scale-factor", String(vp.scale));
      sheet.current!.style.setProperty("--user-unit", String(p.userUnit));
      setView({ vp, width: vp.width, height: vp.height });
      render = p.render({
        canvas,
        viewport: vp,
        transform: [ratio, 0, 0, ratio, 0, 0],
      });
      textLayer = new TextLayer({
        textContentSource: p.streamTextContent(),
        container: text,
        viewport: vp,
      });
      await Promise.all([render.promise, textLayer.render()]);
      if (!disposed) {
        text.dataset.ready = "true";
        setTextReady(true);
      }
    })().catch((e) => {
      if (!disposed) fail(String(e));
    });
    return () => {
      disposed = true;
      render?.cancel();
      textLayer?.cancel();
    };
  }, [pdf, page, available, zoom, rotation, fail]);
  const target = focus?.anchor;
  useEffect(() => {
    setReview(false);
    setResolved(null);
    if (!view || !target || target.page !== page || !textReady) return;
    let points = target.points;
    if (target.quote) {
      const text = layers.current?.querySelector<HTMLElement>(".textLayer");
      if (!text || text.dataset.ready !== "true") return;
      const full = text.textContent || "",
        quote = target.quote;
      let offset = target.offset ?? -1;
      const exact =
        offset >= 0 &&
        full.slice(offset, offset + quote.length) === quote &&
        full.slice(0, offset).endsWith(target.before || "") &&
        full.slice(offset + quote.length).startsWith(target.after || "");
      if (!exact) {
        offset = full.indexOf(quote);
        if (offset < 0 || full.indexOf(quote, offset + 1) >= 0) {
          setReview(true);
          return;
        }
        const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        let pos = 0,
          started = false,
          ended = false;
        while (walker.nextNode()) {
          const node = walker.currentNode as Text,
            next = pos + node.length;
          if (!started && offset < next) {
            range.setStart(node, offset - pos);
            started = true;
          }
          if (started && offset + quote.length <= next) {
            range.setEnd(node, offset + quote.length - pos);
            ended = true;
            break;
          }
          pos = next;
        }
        if (!ended) {
          setReview(true);
          return;
        }
        const origin = sheet.current!.getBoundingClientRect();
        points = [];
        for (const rect of range.getClientRects())
          if (rect.width > 0.5 && rect.height > 0.5) {
            points.push(
              view.vp.convertToPdfPoint(
                rect.left - origin.left,
                rect.top - origin.top,
              ) as Point,
              view.vp.convertToPdfPoint(
                rect.right - origin.left,
                rect.bottom - origin.top,
              ) as Point,
            );
          }
        if (!points.length) {
          setReview(true);
          return;
        }
        setResolved(points);
      }
    }
    const point = view.vp.convertToViewportPoint(...points[0]);
    const area = scroller.current!,
      paper = sheet.current!;
    area.scrollTo({
      left: paper.offsetLeft + point[0] - area.clientWidth / 2,
      top: paper.offsetTop + point[1] - area.clientHeight / 2,
    });
  }, [jump, view, target, page, textReady]);
  function point(x: number, y: number): Point {
    const rect = sheet.current!.getBoundingClientRect();
    return view!.vp.convertToPdfPoint(
      Math.max(0, Math.min(rect.width, x - rect.left)),
      Math.max(0, Math.min(rect.height, y - rect.top)),
    ) as Point;
  }
  function textSelection() {
    if (
      !view ||
      (mode !== "highlight" &&
        mode !== "underline" &&
        mode !== "ask-text" &&
        !(captureSelection && mode === "read"))
    )
      return;
    const sel = window.getSelection();
    if (!sel?.rangeCount || sel.isCollapsed) return;
    const range = sel.getRangeAt(0),
      text = layers.current?.querySelector(".textLayer");
    if (!text?.contains(range.commonAncestorContainer)) return;
    const quote = range.toString();
    if (!quote.trim()) return;
    const beforeRange = range.cloneRange();
    beforeRange.selectNodeContents(text);
    beforeRange.setEnd(range.startContainer, range.startOffset);
    const prefix = beforeRange.toString(),
      full = text.textContent || "";
    const points: Point[] = [];
    for (const rect of range.getClientRects())
      if (rect.width > 0.5 && rect.height > 0.5)
        points.push(point(rect.left, rect.top), point(rect.right, rect.bottom));
    if (points.length)
      (mode === "ask-text" || mode === "read" ? ask : save)({
        kind: mode === "ask-text" || mode === "read" ? "highlight" : mode,
        page,
        points,
        quote,
        before: prefix.slice(-48),
        after: full.slice(
          prefix.length + quote.length,
          prefix.length + quote.length + 48,
        ),
        offset: prefix.length,
      });
    sel.removeAllRanges();
  }
  function shape(kind: Kind, points: Point[], selected: boolean) {
    if (!view) return null;
    const screen = points.map((p) => view.vp.convertToViewportPoint(...p));
    const color = selected ? "#b85d13" : "#147a62";
    if (kind === "ink")
      return (
        <polyline
          points={screen.map((p) => p.join(",")).join(" ")}
          fill="none"
          stroke={color}
          strokeWidth="3"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      );
    return screen.map((a, i) => {
      if (i % 2) return null;
      const b = screen[i + 1];
      if (!b) return null;
      const x = Math.min(a[0], b[0]),
        y = Math.min(a[1], b[1]),
        w = Math.abs(a[0] - b[0]),
        h = Math.abs(a[1] - b[1]);
      if (kind === "underline") {
        const p = points[i],
          q = points[i + 1],
          bottom = Math.min(p[1], q[1]);
        const l = view.vp.convertToViewportPoint(p[0], bottom),
          r = view.vp.convertToViewportPoint(q[0], bottom);
        return (
          <line
            key={i}
            x1={l[0]}
            y1={l[1]}
            x2={r[0]}
            y2={r[1]}
            stroke={color}
            strokeWidth="2"
          />
        );
      }
      return (
        <rect
          key={i}
          x={x}
          y={y}
          width={w}
          height={h}
          fill={kind === "highlight" ? "#ffd36a" : color}
          fillOpacity={kind === "highlight" ? 0.48 : 0.09}
          stroke={kind === "box" || selected ? color : "none"}
          strokeWidth="2"
        />
      );
    });
  }
  const draw = mode === "box" || mode === "ask-box" || mode === "ink";
  return (
    <div className="paper-scroll" ref={scroller}>
      {review && (
        <div role="status" className="error">
          已打开原页，文字位置需复核。
        </div>
      )}
      <div
        className="paper"
        data-ready={textReady && !!view}
        ref={sheet}
        style={{ width: view?.width, height: view?.height }}
        onMouseUp={textSelection}
      >
        <div ref={layers} />
        {mode === "read" &&
          view &&
          links.map((link) => {
            const [x1, y1] = view.vp.convertToViewportPoint(
              link.rect[0],
              link.rect[1],
            );
            const [x2, y2] = view.vp.convertToViewportPoint(
              link.rect[2],
              link.rect[3],
            );
            return (
              <button
                key={link.id}
                type="button"
                className="page-link"
                aria-label={`跳至第 ${link.page} 页`}
                title={`跳至第 ${link.page} 页`}
                style={{
                  left: Math.min(x1, x2),
                  top: Math.min(y1, y2),
                  width: Math.abs(x2 - x1),
                  height: Math.abs(y2 - y1),
                }}
                onClick={() => navigate(link.page)}
              />
            );
          })}
        {view && (
          <svg
            className={"overlay " + (draw ? "draw" : "")}
            width={view.width}
            height={view.height}
            onPointerDown={(e) => {
              if (!draw || e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              const p = point(e.clientX, e.clientY);
              stroke.current = [p, p];
              setDrawing(stroke.current);
            }}
            onPointerMove={(e) => {
              if (!draw || !stroke.current.length) return;
              const p = point(e.clientX, e.clientY);
              stroke.current =
                mode === "box" || mode === "ask-box"
                  ? [stroke.current[0], p]
                  : [...stroke.current, p];
              setDrawing(stroke.current);
            }}
            onPointerCancel={() => {
              stroke.current = [];
              setDrawing([]);
            }}
            onPointerUp={(e) => {
              if (!draw || !stroke.current.length) return;
              const last = point(e.clientX, e.clientY);
              const points =
                mode === "box" || mode === "ask-box"
                  ? [stroke.current[0], last]
                  : [...stroke.current, last];
              if (
                points.some(
                  (p) =>
                    Math.hypot(p[0] - points[0][0], p[1] - points[0][1]) > 1,
                )
              )
                (mode === "ask-box" ? ask : save)({
                  kind: mode === "ask-box" ? "box" : (mode as Kind),
                  page,
                  points,
                  quote: "",
                });
              stroke.current = [];
              setDrawing([]);
            }}
          >
            {(focus && !notes.some((n) => n.id === focus.id)
              ? [...notes, focus]
              : notes
            )
              .filter(
                (n) =>
                  n.anchor.page === page && !(n.id === focus?.id && review),
              )
              .map((n) => (
                <g key={n.id}>
                  {shape(
                    n.anchor.kind,
                    n.id === focus?.id && resolved ? resolved : n.anchor.points,
                    n.id === focus?.id,
                  )}
                </g>
              ))}
            {draw &&
              drawing.length > 0 &&
              shape(
                mode === "ask-box" ? "box" : (mode as Kind),
                drawing,
                false,
              )}
          </svg>
        )}
      </div>
    </div>
  );
}
