"use client";

import React from "react";
import { useRouter } from "next/navigation";
import type { TeamMutationFeedback } from "../lib/mutation-feedback";
import { useTeamDirtyForms } from "./TeamUnsavedChanges";

export function PropertyFormClient({
  save,
  onSaved,
  children,
  className,
}: {
  save: (data: FormData) => Promise<TeamMutationFeedback>;
  onSaved: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  const root = React.useRef<HTMLDivElement>(null);
  const alert = React.useRef<HTMLParagraphElement>(null);
  const pending = React.useRef(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const router = useRouter();
  const { rebase } = useTeamDirtyForms(root);
  React.useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const data = new FormData(event.currentTarget);
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await save(data);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      rebase();
      onSaved();
      router.refresh();
    } catch {
      setError(
        "The address save could not be confirmed. Your entries are still here. Check the saved addresses before retrying.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <div ref={root} className="contents">
      <form
        className={className}
        onSubmit={(event) => {
          void submit(event);
        }}
        aria-busy={busy}
      >
        {error && (
          <p
            ref={alert}
            role="alert"
            tabIndex={-1}
            className="rounded-xl border border-[color:var(--team-danger-border)] bg-[color:var(--team-danger-surface)] p-3 text-sm text-[color:var(--team-danger-text)] sm:col-span-2"
          >
            {error}
          </p>
        )}
        {busy && (
          <p role="status" className="sm:col-span-2">
            Saving address…
          </p>
        )}
        <fieldset className="contents" disabled={busy}>
          {children}
        </fieldset>
      </form>
    </div>
  );
}
