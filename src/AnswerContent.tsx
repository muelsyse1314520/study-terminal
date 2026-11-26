import Markdown from "react-markdown";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { type Anchor, type Turn } from "./types";

// Protect code examples while supporting the delimiters commonly emitted by models.
type Tree = {
  type: string;
  value?: string;
  children?: Tree[];
  url?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
};
const parser = unified().use(remarkParse);
function normalizeMath(value: string) {
  const protectedRanges: [number, number][] = [];
  function collect(node: Tree) {
    if (["code", "inlineCode", "html"].includes(node.type)) {
      const start = node.position?.start.offset,
        end = node.position?.end.offset;
      if (start !== undefined && end !== undefined)
        protectedRanges.push([start, end]);
    } else node.children?.forEach(collect);
  }
  collect(parser.parse(value));
  protectedRanges.sort((a, b) => a[0] - b[0]);
  const convert = (part: string) =>
    part
      .replace(/\\\[([\s\S]*?)\\\]/g, (_, v) => "\n\n$$\n" + v + "\n$$\n\n")
      .replace(/\\\(([\s\S]*?)\\\)/g, (_, v) => "$" + v + "$");
  let result = "",
    cursor = 0;
  for (const [start, end] of protectedRanges) {
    result += convert(value.slice(cursor, start)) + value.slice(start, end);
    cursor = end;
  }
  return result + convert(value.slice(cursor));
}
function citationLinks() {
  return (tree: Tree) => {
    function walk(node: Tree) {
      if (
        ["link", "code", "inlineCode", "math", "inlineMath"].includes(
          node.type,
        ) ||
        !node.children
      )
        return;
      node.children = node.children.flatMap((child) => {
        if (child.type !== "text") {
          walk(child);
          return [child];
        }
        return (child.value || "")
          .split(/(\[S\d+\])/g)
          .filter(Boolean)
          .map((value) =>
            /^\[S\d+\]$/.test(value)
              ? {
                  type: "link",
                  url: "#source-" + value.slice(1, -1),
                  children: [{ type: "text", value }],
                }
              : { type: "text", value },
          );
      });
    }
    walk(tree);
  };
}
export function AnswerContent({
  turn,
  locate,
  print = false,
}: {
  turn: Pick<Turn, "answer" | "citations">;
  print?: boolean;
  locate: (anchor: Anchor) => void;
}) {
  return (
    <div className="answer">
      <Markdown
        remarkPlugins={[remarkGfm, remarkMath, citationLinks]}
        rehypePlugins={[
          [rehypeKatex, { strict: false, throwOnError: false, trust: false }],
        ]}
        skipHtml
        components={{
          a: ({ href, children }) => {
            const source = turn.citations.find(
              (s) => "#source-" + s.id === href,
            );
            if (print && source)
              return (
                <span className="print-citation">
                  {children} 第 {source.anchor.page} 页
                </span>
              );
            return source ? (
              <button
                className="citation"
                onClick={() => locate(source.anchor)}
              >
                {children} 第 {source.anchor.page} 页
              </button>
            ) : (
              <span>{children}</span>
            );
          },
          img: ({ alt }) => <span>{alt || "图片"}</span>,
        }}
      >
        {normalizeMath(turn.answer)}
      </Markdown>
    </div>
  );
}
