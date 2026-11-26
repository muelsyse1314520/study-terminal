import { type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { type Anchor, type Point } from "./types";

export async function extractPage(pdf: PDFDocumentProxy, pageNumber: number) {
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  const blocks: { text: string; anchor: Anchor }[] = [];
  let text = "",
    quote = "",
    offset = 0,
    start = 0,
    points: Point[] = [];
  function finish() {
    if (text.trim() && points.length)
      blocks.push({
        text: text.trim(),
        anchor: {
          kind: "highlight",
          page: pageNumber,
          points,
          quote,
          offset: start,
        },
      });
    text = "";
    quote = "";
    points = [];
    start = offset;
  }
  for (const item of content.items) {
    if (!("str" in item)) continue;
    if (text.length + item.str.length > 1200 && text) finish();
    quote += item.str;
    offset += item.str.length;
    if (!item.str.trim()) {
      text += item.str;
      continue;
    }
    const [a, b, c, d, e, f] = item.transform;
    const height = Math.max(Math.hypot(c, d), item.height, 1);
    const width = Math.max(item.width, 1);
    const angle = Math.atan2(b, a);
    const dx = width * Math.cos(angle),
      dy = width * Math.sin(angle);
    const hx = -height * Math.sin(angle),
      hy = height * Math.cos(angle);
    const corners = [
      [e, f],
      [e + dx, f + dy],
      [e + hx, f + hy],
      [e + dx + hx, f + dy + hy],
    ];
    points.push(
      [
        Math.min(...corners.map((p) => p[0])),
        Math.min(...corners.map((p) => p[1])),
      ],
      [
        Math.max(...corners.map((p) => p[0])),
        Math.max(...corners.map((p) => p[1])),
      ],
    );
    text += item.str + (item.hasEOL ? "\n" : " ");
  }
  finish();
  return blocks;
}
export async function cropSelection(pdf: PDFDocumentProxy, anchor: Anchor) {
  const page = await pdf.getPage(anchor.page);
  const initial = page.getViewport({ scale: 1 });
  const xs = anchor.points.map((p) => p[0]),
    ys = anchor.points.map((p) => p[1]);
  const bounds = [
    Math.min(...xs),
    Math.min(...ys),
    Math.max(...xs),
    Math.max(...ys),
  ];
  const box = [
    ...initial.convertToViewportPoint(bounds[0], bounds[1]),
    ...initial.convertToViewportPoint(bounds[2], bounds[3]),
  ];
  const x = Math.max(0, Math.min(box[0], box[2])),
    y = Math.max(0, Math.min(box[1], box[3]));
  const width = Math.min(initial.width, Math.max(box[0], box[2])) - x;
  const height = Math.min(initial.height, Math.max(box[1], box[3])) - y;
  if (width < 1 || height < 1) throw Error("图表选区过小，请重新框选");
  const scale = Math.min(2, 1200 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  await page.render({
    canvas,
    viewport: page.getViewport({ scale }),
    transform: [1, 0, 0, 1, -x * scale, -y * scale],
  }).promise;
  const result = canvas.toDataURL("image/png");
  canvas.width = 0;
  canvas.height = 0;
  return result;
}
