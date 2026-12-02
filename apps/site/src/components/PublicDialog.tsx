"use client";
import { useEffect, useRef, type ReactNode } from "react";

/** Native modal semantics contain focus and make the rest of the page inert. */
export function PublicDialog({
  children,
  onClose,
  labelledBy,
  initialFocus,
  className = "",
  id,
}: {
  children: ReactNode;
  onClose: () => void;
  labelledBy: string;
  initialFocus?: string;
  className?: string;
  id?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const trigger = document.activeElement;
    const overflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    if (initialFocus) dialog.querySelector<HTMLElement>(initialFocus)?.focus();
    return () => {
      dialog.close();
      document.body.style.overflow = overflow;
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus();
    };
  }, [initialFocus]);
  return (
    <dialog
      ref={ref}
      id={id}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        event.preventDefault();
        closeRef.current();
      }}
      className={`public-dialog m-auto w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain rounded-2xl border border-neutral-300 bg-white p-0 text-primary-900 shadow-xl backdrop:bg-neutral-950/40 [&_input]:text-base [&_textarea]:text-base [&_button]:min-h-11 ${className}`}
    >
      {children}
    </dialog>
  );
}
