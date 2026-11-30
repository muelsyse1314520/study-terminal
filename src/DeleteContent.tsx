import { useState } from "react";
import { reviewChanged } from "./StudyQuestions";
import { useConfirmation } from "./Confirmation";
export function DeleteContentButton({
  kind,
  ids,
  label = "删除",
  ariaLabel,
  names,
  disabled = false,
  done,
}: {
  kind: "documents" | "items";
  ids: string[];
  label?: string;
  ariaLabel?: string;
  names?: string[];
  disabled?: boolean;
  done: () => void | Promise<void>;
}) {
  const confirm = useConfirmation();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <span className="delete-control">
      <button
        className="danger-text"
        aria-label={ariaLabel}
        disabled={disabled || busy || !ids.length}
        onClick={async () => {
          const message =
            kind === "documents"
              ? `永久删除这 ${ids.length} 份资料及关联的笔记、问答、知识点、题目、疑问与复习记录？本地原始文件不受影响。`
              : `永久删除这 ${ids.length} 个知识点或题目，以及它们的修订、作答、疑问与复习记录？原课件和其他条目会保留。`;
          if (
            !(await confirm({
              title: kind === "documents" ? "删除资料" : "删除学习内容",
              message,
              names,
              danger: true,
              confirmLabel: kind === "documents" ? "删除资料" : "删除内容",
              detail:
                "删除后无法撤销。需要保留时，可先在“设置 → 数据与备份”中导出备份。",
            }))
          )
            return;
          setBusy(true);
          setError("");
          try {
            await window.study.contentDelete(kind, ids);
            window.dispatchEvent(
              new CustomEvent("study-content-deleted", {
                detail: { kind, ids },
              }),
            );
            reviewChanged();
            await done();
          } catch (e) {
            setError(String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "正在删除…" : label}
      </button>
      {error && <span role="alert">{error}</span>}
    </span>
  );
}
export function ItemSelection({
  ids,
  selected,
  setSelected,
  done,
}: {
  ids: string[];
  selected: string[];
  setSelected: (ids: string[]) => void;
  done: () => void;
}) {
  return (
    <div className="selection-bar">
      <label className="check-row">
        <input
          type="checkbox"
          aria-label="选择当前列表全部条目"
          checked={ids.length > 0 && ids.every((id) => selected.includes(id))}
          onChange={(e) => setSelected(e.target.checked ? ids : [])}
        />
        已选 {selected.length} 项
      </label>
      <DeleteContentButton
        kind="items"
        ids={selected}
        label="删除所选条目"
        done={() => {
          setSelected([]);
          done();
        }}
      />
      {selected.length > 0 && (
        <button onClick={() => setSelected([])}>取消选择</button>
      )}
    </div>
  );
}
