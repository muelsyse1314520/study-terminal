import { useEffect, useRef, type ReactNode } from "react";
export function StudyDialog({
  open,
  title,
  busy = false,
  close,
  children,
}: {
  open: boolean;
  title: string;
  busy?: boolean;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (open && !d?.open) d?.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="study-dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button aria-label="关闭生成设置" disabled={busy} onClick={close}>
          ×
        </button>
      </header>
      {open && children}
    </dialog>
  );
}
