import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Modal } from "./Modal";
type Confirmation = {
  title: string;
  message: string;
  detail?: string;
  confirmLabel: string;
  danger?: boolean;
  names?: string[];
};
const Context = createContext<(options: Confirmation) => Promise<boolean>>(() =>
  Promise.resolve(false),
);
export const useConfirmation = () => useContext(Context);
export function ConfirmationProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Confirmation | null>(null);
  const resolve = useRef<((yes: boolean) => void) | null>(null),
    cancel = useRef<HTMLButtonElement>(null);
  const description = useId();
  const ask = useCallback(
    (options: Confirmation) =>
      new Promise<boolean>((done) => {
        if (resolve.current) {
          done(false);
          return;
        }
        resolve.current = done;
        setPending(options);
      }),
    [],
  );
  const finish = (yes: boolean) => {
    const done = resolve.current;
    resolve.current = null;
    setPending(null);
    done?.(yes);
  };
  useEffect(
    () => () => {
      resolve.current?.(false);
      resolve.current = null;
    },
    [],
  );
  return (
    <Context.Provider value={ask}>
      {children}
      {pending && (
        <Modal
          title={pending.title}
          close={() => finish(false)}
          className={
            "confirmation-dialog" +
            (pending.danger ? " confirmation-danger" : "")
          }
          role="alertdialog"
          descriptionId={description}
          initialFocus={cancel}
        >
          <div className="confirmation-body">
            <div className="confirmation-icon" aria-hidden>
              {pending.danger ? "!" : "↗"}
            </div>
            <p id={description} className="confirmation-message">
              {pending.message}
            </p>
            {!!pending.names?.length && (
              <ul className="confirmation-items">
                {pending.names.slice(0, 3).map((name, i) => (
                  <li key={i}>{name}</li>
                ))}
                {pending.names.length > 3 && (
                  <li>另有 {pending.names.length - 3} 项</li>
                )}
              </ul>
            )}
            {pending.detail && (
              <p className="confirmation-detail">{pending.detail}</p>
            )}
          </div>
          <footer className="confirmation-actions">
            <button ref={cancel} onClick={() => finish(false)}>
              取消
            </button>
            <button
              className={pending.danger ? "danger-solid" : "primary"}
              onClick={() => finish(true)}
            >
              {pending.confirmLabel}
            </button>
          </footer>
        </Modal>
      )}
    </Context.Provider>
  );
}
