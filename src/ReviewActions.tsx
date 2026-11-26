import { useEffect, useState } from "react";
import type { LearningItem } from "./learning-types";
import type { ReviewCard } from "./review-types";
import { openStudyQuestion, reviewChanged } from "./StudyQuestions";
export function ReviewActions({
  item,
  refreshKey = "",
  currentRevision,
  currentDisabled,
}: {
  item: LearningItem;
  refreshKey?: string;
  currentRevision?: number;
  currentDisabled?: boolean;
}) {
  const [card, setCard] = useState<ReviewCard | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    window.study
      .reviewCards({ doc: item.doc })
      .then((rows) => {
        if (alive) setCard(rows.find((c) => c.item === item.id) || null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [item.id, refreshKey]);
  async function enroll() {
    setBusy(true);
    try {
      const c = card?.paused.length
        ? await window.study.reviewChange(card.id, "resume", card.version)
        : await window.study.reviewEnroll(item.id);
      setCard(c);
      setMessage(
        c.paused.length
          ? "已加入，前往复习中心处理暂停或新版内容"
          : "已加入复习",
      );
      reviewChanged();
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="review-item-actions">
      <button
        disabled={
          busy ||
          (currentDisabled ?? item.disabled) ||
          (!!card &&
            (!card.paused.length ||
              card.paused.includes("revision") ||
              card.paused.includes("disabled")))
        }
        onClick={() => void enroll()}
      >
        {card
          ? card.paused.includes("revision")
            ? "待采用新版"
            : card.paused.includes("disabled")
              ? "来源已停用"
              : card.paused.length
                ? "恢复复习"
                : "已加入复习"
          : currentRevision && currentRevision !== item.revision
            ? "加入当前修订复习"
            : "加入复习"}
      </button>
      <button
        onClick={() =>
          openStudyQuestion({
            title:
              (item.payload as { title?: string; prompt?: string }).title ||
              (item.payload as { prompt: string }).prompt,
            source: { kind: "item", id: item.id, revision: item.revision },
          })
        }
      >
        记录疑问
      </button>
      {card && !card.paused.length && (
        <button
          className="quiet"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              setCard(
                await window.study.reviewChange(card.id, "pause", card.version),
              );
              setMessage("已暂停复习，错题历史仍保留");
              reviewChanged();
            } catch (e) {
              setMessage(String(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          暂停复习
        </button>
      )}
      {message && <small role="status">{message}</small>}
    </div>
  );
}
