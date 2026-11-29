"use client";

import React from "react";
import { finishTeamFormNavigation } from "./TeamUnsavedChanges";

/** Keep the native forms usable without JS, but retain their values on errors
 * when hydrated. Successful saves keep the established redirect/refresh. */
export function AccessFormsClient({ children }: { children: React.ReactNode }) {
  const [busy, setBusy] = React.useState(false);
  const pending = React.useRef(false);
  const [error, setError] = React.useState<string | null>(null);
  const alertRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (error) alertRef.current?.focus();
  }, [error]);

  async function submit(event: React.FormEvent<HTMLFieldSetElement>) {
    const form = event.target;
    if (
      !(form instanceof HTMLFormElement) ||
      !new URL(form.action).pathname.startsWith("/api/team/access/")
    )
      return;
    event.preventDefault();
    if (pending.current) return;
    const body = new URLSearchParams();
    new FormData(form).forEach((value, name) => {
      if (typeof value === "string") body.append(name, value);
    });
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (submitter instanceof HTMLButtonElement && submitter.name)
      body.append(submitter.name, submitter.value);
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(form.action, {
        method: "POST",
        headers: { Accept: "application/json" },
        body,
        signal: AbortSignal.timeout(30000),
      });
      const result = (await response.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
        redirectTo?: string;
      } | null;
      if (!response.ok || !result?.ok || !result.redirectTo) {
        setError(
          result?.message ??
            (response.status === 401
              ? "Please sign in again before saving. Your changes are still here."
              : response.status === 403
                ? "You do not have permission to save these changes."
                : "The change could not be confirmed. Your entries are still here; review them before retrying."),
        );
        return;
      }
      const destination = new URL(result.redirectTo, location.href);
      if (destination.origin !== location.origin)
        throw new Error("Invalid destination");
      finishTeamFormNavigation(destination.href);
    } catch {
      setError(
        "The save could not be confirmed. Your changes are still here. Check the saved record before retrying.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      {error ? (
        <div
          ref={alertRef}
          tabIndex={-1}
          role="alert"
          className="rounded-xl border border-[color:var(--team-danger-border)] bg-[color:var(--team-danger-surface)] p-4 text-sm text-[color:var(--team-danger-text)]"
        >
          {error}
        </div>
      ) : null}
      {busy ? (
        <p role="status" className="text-sm">
          Saving changes…
        </p>
      ) : null}
      <fieldset
        disabled={busy}
        aria-busy={busy}
        className="contents"
        onSubmitCapture={(event) => {
          void submit(event);
        }}
      >
        {children}
      </fieldset>
    </>
  );
}
