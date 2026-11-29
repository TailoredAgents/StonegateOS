"use client";

import React from "react";
import { z } from "zod";
import {
  finishTeamFormNavigation,
  useTeamDirtyForms,
} from "./TeamUnsavedChanges";

const saveResponse = z.object({
  ok: z.boolean(),
  message: z.string().optional(),
  fieldErrors: z.record(z.string()).optional(),
  redirectTo: z.string().optional(),
});

export function ExpenseFormClient({
  children,
  ...props
}: Omit<React.FormHTMLAttributes<HTMLFormElement>, "action" | "onSubmit"> & {
  action: string;
}) {
  const root = React.useRef<HTMLDivElement>(null);
  const alert = React.useRef<HTMLDivElement>(null);
  const pending = React.useRef(false);
  const errorId = React.useId();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>(
    {},
  );
  useTeamDirtyForms(root);

  React.useEffect(() => {
    if (!error) return;
    const name = Object.keys(fieldErrors)[0];
    const field = name
      ? root.current?.querySelector<HTMLElement>(`[name="${CSS.escape(name)}"]`)
      : null;
    (field ?? alert.current)?.focus();
  }, [error, fieldErrors]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = event.currentTarget;
    const body = new FormData(form);
    pending.current = true;
    setBusy(true);
    setError("");
    setFieldErrors({});
    try {
      const response = await fetch(props.action, {
        method: "POST",
        headers: { Accept: "application/json" },
        body,
        signal: AbortSignal.timeout(30000),
      });
      const parsed = saveResponse.safeParse(
        await response.json().catch(() => null),
      );
      const result = parsed.success ? parsed.data : null;
      if (!response.ok || !result?.ok || !result.redirectTo) {
        const fields = result?.fieldErrors ?? {};
        setFieldErrors(fields);
        for (const name of Object.keys(fields)) {
          const field = form.elements.namedItem(name);
          if (field instanceof HTMLElement) {
            field.setAttribute("aria-invalid", "true");
            field.setAttribute("aria-describedby", errorId);
          }
        }
        setError(
          result?.message ??
            "The save could not be confirmed. Your entries and receipt are still here. Check the saved expense before retrying.",
        );
        return;
      }
      const destination = new URL(result.redirectTo, location.href);
      if (destination.origin !== location.origin)
        throw new Error("Invalid destination");
      finishTeamFormNavigation(destination.href);
    } catch {
      setError(
        "The save could not be confirmed. Your entries and receipt are still here. Check the saved expense before retrying.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <div ref={root}>
      <form
        {...props}
        onSubmit={(event) => {
          void submit(event);
        }}
        onInput={(event) => {
          const field = event.target;
          if (
            field instanceof HTMLElement &&
            field.getAttribute("aria-describedby") === errorId
          ) {
            field.removeAttribute("aria-invalid");
            field.removeAttribute("aria-describedby");
          }
        }}
        aria-busy={busy}
      >
        {error && (
          <div
            id={errorId}
            ref={alert}
            tabIndex={-1}
            role="alert"
            className="rounded-xl border border-[color:var(--team-danger-border)] bg-[color:var(--team-danger-surface)] p-3 text-sm text-[color:var(--team-danger-text)]"
          >
            {error}
          </div>
        )}
        {busy && (
          <p role="status" className="text-sm">
            Saving expense…
          </p>
        )}
        <fieldset disabled={busy} className="contents">
          {children}
        </fieldset>
      </form>
    </div>
  );
}
