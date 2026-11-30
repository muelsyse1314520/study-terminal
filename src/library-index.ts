import { useEffect, useState } from "react";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { extractPage } from "./pdf-context";
import type { WorkspaceDoc } from "./workspace-types";
export function useLibraryIndex(
  docs: WorkspaceDoc[],
  generation: number,
  paused: boolean,
) {
  const [message, setMessage] = useState(""),
    [retry, setRetry] = useState(0);
  const ids = docs.map((d) => d.id).join("|");
  useEffect(() => {
    if (paused || !docs.length) {
      setMessage("");
      return;
    }
    let stopped = false,
      task: ReturnType<typeof getDocument> | undefined;
    (async () => {
      const state = await window.study.workspaceIndexStatus();
      if (stopped) return;
      let failed = 0;
      for (const row of state.documents) {
        if (stopped) return;
        if (row.complete) continue;
        if (row.error && !retry) {
          failed++;
          continue;
        }
        const doc = docs.find((d) => d.id === row.doc);
        if (!doc) continue;
        try {
          const bytes = await window.study.pdf(doc.id);
          if (stopped) return;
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
          const pdf = await task.promise;
          for (let page = 1; page <= pdf.numPages; page++) {
            if (stopped) return;
            setMessage(
              `正在建立搜索索引 · ${doc.name} ${page}/${pdf.numPages}`,
            );
            const blocks = await extractPage(pdf, page);
            if (stopped) return;
            await window.study.workspaceIndexPage(
              state.epoch,
              doc.id,
              page,
              blocks,
            );
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
          if (stopped) return;
          await window.study.workspaceIndexDone(state.epoch, doc.id, "");
        } catch (e) {
          if (stopped) return;
          failed++;
          await window.study.workspaceIndexDone(
            state.epoch,
            doc.id,
            String(e).slice(0, 500),
          );
        } finally {
          await task?.destroy();
          task = undefined;
        }
      }
      if (!stopped)
        setMessage(
          failed ? `${failed} 份资料索引未完成，可重试` : "本地搜索已就绪",
        );
    })().catch((e) => {
      if (!stopped) setMessage("索引暂不可用：" + String(e));
    });
    return () => {
      stopped = true;
      void task?.destroy();
    };
  }, [ids, generation, paused, retry]);
  return { message, retry: () => setRetry((n) => n + 1) };
}
