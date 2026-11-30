import { useEffect, useRef, type ReactNode, type RefObject } from "react";
export function Modal({
  title,
  close,
  children,
  className = "",
  busy = false,
  role = "dialog",
  descriptionId,
  initialFocus,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  className?: string;
  busy?: boolean;
  role?: "dialog" | "alertdialog";
  descriptionId?: string;
  initialFocus?: RefObject<HTMLElement | null>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    const previous = document.activeElement as HTMLElement | null;
    d.showModal();
    initialFocus?.current?.focus();
    return () => {
      d.close();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={"workspace-dialog " + className}
      aria-label={title}
      role={role}
      aria-describedby={descriptionId}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
      }}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) close();
      }}
    >
      <header className="dialog-heading">
        <h2>{title}</h2>
        <button aria-label={"关闭" + title} disabled={busy} onClick={close}>
          ×
        </button>
      </header>
      {children}
    </dialog>
  );
}
