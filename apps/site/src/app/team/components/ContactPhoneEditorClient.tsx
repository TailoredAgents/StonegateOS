"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { TeamWorkflowDrawer } from "./TeamWorkflowDrawer";
import { SubmitButton } from "@/components/SubmitButton";
import { TEAM_INPUT_COMPACT, teamButtonClass } from "./team-ui";

export function ContactPhoneEditorClient({
  contactId,
  phone,
  email,
}: {
  contactId: string;
  phone: string | null;
  email: string | null;
}) {
  const router = useRouter();
  const initialPhone = useMemo(() => phone ?? "", [phone]);
  const initialEmail = useMemo(() => email ?? "", [email]);
  const [open, setOpen] = useState(false);
  const [draftPhone, setDraftPhone] = useState(initialPhone);
  const [draftEmail, setDraftEmail] = useState(initialEmail);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = React.useRef(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);

    try {
      const phoneTrimmed = draftPhone.trim();
      const emailTrimmed = draftEmail.trim();

      const response = await fetch("/api/team/contacts/contact", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({
          contactId,
          phone: phoneTrimmed.length ? phoneTrimmed : null,
          email: emailTrimmed.length ? emailTrimmed : null,
        }),
      });

      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as {
          message?: string;
        } | null;
        const message =
          typeof data?.message === "string" && data.message.trim().length > 0
            ? data.message
            : "Unable to update contact";
        setError(message);
        return;
      }

      setOpen(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to update contact");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="relative inline-flex">
      <button
        type="button"
        onClick={(event) => {
          event.currentTarget.focus();
          setError(null);
          setDraftPhone(initialPhone);
          setDraftEmail(initialEmail);
          setOpen((prev) => !prev);
        }}
        className="cursor-pointer rounded-full border border-slate-200 px-3 py-1 text-[11px] font-semibold text-slate-600 transition hover:border-primary-300 hover:text-primary-700"
      >
        Edit contact
      </button>
      {open ? (
        <TeamWorkflowDrawer
          title="Edit contact"
          onClose={() => setOpen(false)}
          busy={saving}
        >
          <form
            onSubmit={(event) => {
              void onSubmit(event);
            }}
            className="space-y-3"
            aria-busy={saving}
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-xs font-semibold text-slate-600 sm:col-span-1">
                Phone
                <input
                  disabled={saving}
                  value={draftPhone}
                  onChange={(e) => setDraftPhone(e.target.value)}
                  className={`mt-1 w-full ${TEAM_INPUT_COMPACT}`}
                  placeholder="e.g. 6785551234"
                  autoComplete="tel"
                  inputMode="tel"
                />
              </label>
              <label className="text-xs font-semibold text-slate-600 sm:col-span-1">
                Email
                <input
                  disabled={saving}
                  value={draftEmail}
                  onChange={(e) => setDraftEmail(e.target.value)}
                  className={`mt-1 w-full ${TEAM_INPUT_COMPACT}`}
                  placeholder="optional"
                  autoComplete="email"
                  inputMode="email"
                />
              </label>
            </div>
            {error ? (
              <p
                role="alert"
                className="text-sm text-[color:var(--team-danger-text)]"
              >
                {error}
              </p>
            ) : null}
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setOpen(false)}
                className={teamButtonClass("secondary", "sm")}
              >
                Cancel
              </button>
              <SubmitButton
                className={teamButtonClass("primary", "sm")}
                pendingLabel="Saving..."
                disabled={saving}
              >
                {saving ? "Saving..." : "Save"}
              </SubmitButton>
            </div>
            <p className="text-[11px] text-slate-500">
              Use a real mobile number. Invalid numbers will fail SMS and calls.
            </p>
          </form>
        </TeamWorkflowDrawer>
      ) : null}
    </div>
  );
}
