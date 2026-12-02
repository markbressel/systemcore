import { useEffect, useRef, type ReactNode } from "react";
import { t } from "../../lib/i18n";

/** A modal question with Cancel and a confirm button. Open while mounted; Esc or Cancel calls onCancel. */
export function ConfirmDialog({ title, children, confirm, danger, onConfirm, onCancel }: { title: string; children?: ReactNode; confirm: string; danger?: boolean; onConfirm: () => void; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} className="confirm-dialog" aria-labelledby="confirm-title" onCancel={onCancel} onClose={onCancel}>
      <h2 id="confirm-title" className="confirm-dialog__title">{title}</h2>
      {children && <div className="confirm-dialog__text">{children}</div>}
      <div className="confirm-dialog__actions">
        <button type="button" className="button button--secondary" autoFocus onClick={onCancel}>
          {t("Cancel")}
        </button>
        <button type="button" className={`button ${danger ? "button--danger" : "button--primary"}`} onClick={onConfirm}>
          {confirm}
        </button>
      </div>
    </dialog>
  );
}
