"use client";

import { useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLanguage } from "./language";

export function ConfirmButton({
  children,
  label,
  question,
  onConfirm,
  className = "secondary",
  destructive = false,
}: {
  children?: ReactNode;
  label: string;
  question?: string;
  onConfirm: () => void;
  className?: string;
  destructive?: boolean;
}) {
  const { t } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const description = useId();

  return (
    <>
      <button type="button" className={destructive ? className + " destructive" : className} onClick={() => {
        if (question) dialog.current?.showModal();
        else onConfirm();
      }}>
        {children ?? t(label)}
      </button>
      {question && typeof document !== "undefined" && createPortal(
        <dialog ref={dialog} className="dose-dialog" aria-labelledby={title} aria-describedby={description}>
          <div className="dialog-body">
            <h2 id={title}>{t(label)}</h2>
            <p id={description}>{question}</p>
            <div className="confirm-actions">
              <button type="button" className="secondary" autoFocus onClick={() => dialog.current?.close()}>
                {t("Cancel")}
              </button>
              <button type="button" className={destructive ? "primary danger" : "primary"} onClick={() => {
                dialog.current?.close();
                onConfirm();
              }}>
                {t(label)}
              </button>
            </div>
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}
