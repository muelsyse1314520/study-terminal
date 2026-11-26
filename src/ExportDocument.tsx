import { useEffect, useState } from "react";
import { AnswerContent } from "./AnswerContent";
import type { SummarySnapshot } from "./learning-types";
import { kindLabels } from "./LearningContent";
export function ExportDocument({ token }: { token: string }) {
  const [snapshot, setSnapshot] = useState<SummarySnapshot | null>(null);
  useEffect(() => {
    window.study
      .exportRead(token)
      .then(setSnapshot)
      .catch(() => window.study.exportReady(token, "读取失败"));
  }, [token]);
  useEffect(() => {
    if (!snapshot) return;
    let stop = false;
    (async () => {
      await document.fonts.ready;
      await new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      );
      // Use the same content width on screen and A4 before measuring wide math.
      for (const element of document.querySelectorAll<HTMLElement>(
        ".export-document .katex-display > .katex",
      )) {
        const available = element.parentElement!.clientWidth;
        if (element.scrollWidth > available && available > 0)
          element.style.fontSize = `${(parseFloat(getComputedStyle(element).fontSize) * available) / element.scrollWidth}px`;
      }
      if (!stop) await window.study.exportReady(token);
    })().catch(() => window.study.exportReady(token, "排版失败"));
    return () => {
      stop = true;
    };
  }, [snapshot, token]);
  if (!snapshot) return <p>正在排版…</p>;
  return (
    <main className="export-document">
      <h1>{snapshot.title}</h1>
      <p>
        {snapshot.course} · 来源：{snapshot.document}
      </p>
      {snapshot.coverage.map((c, i) => (
        <p key={i}>
          未覆盖页：{c.missing.join("、")}（{c.title}）
        </p>
      ))}
      {snapshot.items.map((item, i) => {
        const k = item.payload;
        return (
          <section key={item.id}>
            <AnswerContent
              print
              turn={{
                answer: `## ${i + 1}. ${k.title}`,
                citations: item.sources,
              }}
              locate={() => {}}
            />
            <small>
              {item.webSources?.length ? "网络延伸" : kindLabels[k.kind]} · 修订{" "}
              {item.revision}
            </small>
            <AnswerContent
              print
              turn={{
                answer:
                  k.body +
                  "\n\n" +
                  (k.conditions
                    ? "### 前提与适用范围\n\n" + k.conditions
                    : "") +
                  "\n\n" +
                  (k.confusions ? "### 易混点\n\n" + k.confusions : ""),
                citations: item.sources,
              }}
              locate={() => {}}
            />
            <p className="export-sources">
              来源：
              {item.sources
                .map((s) => `[${s.id}] 第 ${s.anchor.page} 页`)
                .join("；")}
            </p>
            {item.webSources?.map((s) => (
              <p className="export-sources" key={s.id}>
                [{s.id}] 网络补充：{s.title} — {s.url}
              </p>
            ))}
          </section>
        );
      })}
    </main>
  );
}
