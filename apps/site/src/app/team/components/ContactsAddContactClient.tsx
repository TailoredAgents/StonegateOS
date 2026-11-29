"use client";

import React from "react";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { PIPELINE_STAGES, labelForPipelineStage } from "./pipeline.stages";
import { TEAM_INPUT, teamButtonClass } from "./team-ui";
import { LeadSourceFields } from "./LeadSourceFields";
import { TeamWorkflowDrawer } from "./TeamWorkflowDrawer";

type Props = {
  teamMembers: Array<{ id: string; name: string }>;
};

export function ContactsAddContactClient({
  teamMembers,
}: Props): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const [showAddress, setShowAddress] = React.useState(false);
  const router = useRouter();
  const [saving, setSaving] = React.useState(false);
  const savingRef = React.useRef(false);
  const formRef = React.useRef<HTMLFormElement>(null);
  const errorRef = React.useRef<HTMLDivElement>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [existingId, setExistingId] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>(
    {},
  );

  React.useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    for (const control of Array.from(
      form.querySelectorAll<HTMLElement>("[name]"),
    )) {
      const invalid = Boolean(fieldErrors[control.getAttribute("name") ?? ""]);
      if (invalid) {
        control.setAttribute("aria-invalid", "true");
        control.setAttribute("aria-describedby", "new-contact-error");
      } else {
        control.removeAttribute("aria-invalid");
        control.removeAttribute("aria-describedby");
      }
    }
    if (error) {
      const first = form.querySelector<HTMLElement>('[aria-invalid="true"]');
      (first ?? errorRef.current)?.focus();
    }
  }, [error, fieldErrors, showAddress]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingRef.current) return;
    const data = new FormData(event.currentTarget);
    const textValue = (name: string) => {
      const value = data.get(name);
      return typeof value === "string" ? value.trim() : "";
    };
    setError(null);
    setExistingId(null);
    const addressNames = ["addressLine1", "city", "state", "postalCode"];
    if (addressNames.some((name) => textValue(name))) {
      const missing = Object.fromEntries(
        addressNames
          .filter((name) => !textValue(name))
          .map((name) => [name, "Complete this address field"]),
      );
      if (Object.keys(missing).length) {
        setShowAddress(true);
        setFieldErrors(missing);
        setError(
          "If you add an address, include street, city, state, and postal code.",
        );
        return;
      }
    }
    setFieldErrors({});
    savingRef.current = true;
    setSaving(true);
    try {
      const response = await fetch("/api/team/contacts", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: data,
        signal: AbortSignal.timeout(30000),
      });
      const result = (await response.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
        fieldErrors?: Record<string, string>;
        existingContactId?: string;
        redirectTo?: string;
      } | null;
      if (!response.ok || !result?.ok) {
        setError(
          result?.message ??
            (response.status === 401
              ? "Please sign in again before saving. Your entries are still here."
              : response.status === 403
                ? "You do not have permission to create contacts."
                : "Unable to save this contact. Your entries are still here; please try again."),
        );
        setFieldErrors(result?.fieldErrors ?? {});
        setExistingId(result?.existingContactId ?? null);
        return;
      }
      const destination = new URL(
        result.redirectTo ?? "/team/contacts",
        window.location.origin,
      );
      setOpen(false);
      setShowAddress(false);
      router.push(
        (destination.origin === window.location.origin
          ? destination.pathname + destination.search
          : "/team/contacts") as Route,
      );
      router.refresh();
    } catch {
      setError(
        "The save could not be confirmed. Your entries are still here. Check Contacts before retrying to avoid a duplicate.",
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={teamButtonClass("primary")}
        onClick={(event) => {
          // Safari does not focus buttons on pointer activation. Preserve a
          // reliable return target for the shared dialog in every browser.
          event.currentTarget.focus();
          setError(null);
          setFieldErrors({});
          setExistingId(null);
          setShowAddress(false);
          setOpen(true);
        }}
      >
        Add contact
      </button>

      {open ? (
        <TeamWorkflowDrawer
          title="New contact"
          description="Add a homeowner lead or a manual contact. Address is optional."
          onClose={() => setOpen(false)}
          busy={saving}
        >
          <form
            action="/api/team/contacts"
            method="post"
            ref={formRef}
            onSubmit={(event) => {
              void submit(event);
            }}
            aria-busy={saving}
            className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2"
          >
            {error ? (
              <div
                id="new-contact-error"
                ref={errorRef}
                tabIndex={-1}
                role="alert"
                className="sm:col-span-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900"
              >
                {error}
                {existingId ? (
                  <a
                    className="mt-2 block underline"
                    href={`/team/contacts?contactId=${encodeURIComponent(existingId)}`}
                  >
                    Open existing contact
                  </a>
                ) : null}
              </div>
            ) : null}
            <fieldset disabled={saving} className="contents">
              <label className="flex flex-col gap-1 text-sm text-slate-600">
                <span>First name</span>
                <input name="firstName" required className={TEAM_INPUT} />
              </label>
              <label className="flex flex-col gap-1 text-sm text-slate-600">
                <span>Last name</span>
                <input name="lastName" required className={TEAM_INPUT} />
              </label>
              <label className="flex flex-col gap-1 text-sm text-slate-600">
                <span>Email</span>
                <input
                  name="email"
                  type="email"
                  placeholder="optional"
                  className={TEAM_INPUT}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm text-slate-600">
                <span>Phone</span>
                <input
                  name="phone"
                  type="tel"
                  placeholder="optional"
                  className={TEAM_INPUT}
                />
              </label>
              <LeadSourceFields
                teamMembers={teamMembers}
                required
                label="Where from?"
                labelClassName="flex flex-col gap-1 text-sm text-slate-600"
                fieldClassName={TEAM_INPUT}
              />
              <label className="flex flex-col gap-1 text-sm text-slate-600">
                <span>Assigned to</span>
                <select
                  name="salespersonMemberId"
                  defaultValue=""
                  className={TEAM_INPUT}
                >
                  <option value="">(Select)</option>
                  {teamMembers.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm text-slate-600">
                <span>Pipeline stage</span>
                <select
                  name="pipelineStage"
                  defaultValue="new"
                  className={TEAM_INPUT}
                >
                  {PIPELINE_STAGES.map((stage) => (
                    <option key={stage} value={stage}>
                      {labelForPipelineStage(stage)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                Capture the original source here so contact reporting stays
                clean from the start.
              </div>
              <label className="flex flex-col gap-1 text-sm text-slate-600 sm:col-span-2">
                <span>Notes</span>
                <textarea
                  name="pipelineNotes"
                  rows={3}
                  placeholder="Optional"
                  className={TEAM_INPUT}
                />
              </label>

              <div className="sm:col-span-2">
                <button
                  type="button"
                  className={teamButtonClass("secondary", "sm")}
                  onClick={() => setShowAddress((prev) => !prev)}
                >
                  {showAddress ? "Hide address" : "Add address (optional)"}
                </button>
              </div>

              <div
                hidden={!showAddress}
                className={showAddress ? "contents" : undefined}
              >
                <label className="flex flex-col gap-1 text-sm text-slate-600 sm:col-span-2">
                  <span>Street address</span>
                  <input
                    name="addressLine1"
                    placeholder="Street address"
                    className={TEAM_INPUT}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm text-slate-600">
                  <span>City</span>
                  <input
                    name="city"
                    placeholder="City"
                    className={TEAM_INPUT}
                  />
                </label>
                <div className="grid grid-cols-2 gap-4">
                  <label className="flex flex-col gap-1 text-sm text-slate-600">
                    <span>State</span>
                    <input
                      name="state"
                      maxLength={2}
                      placeholder="GA"
                      className={`${TEAM_INPUT} uppercase`}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-sm text-slate-600">
                    <span>Postal code</span>
                    <input
                      name="postalCode"
                      placeholder="ZIP"
                      className={TEAM_INPUT}
                    />
                  </label>
                </div>
                <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
                  If you add an address, include street, city, state, and postal
                  code.
                </div>
              </div>

              <div className="sm:col-span-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  className={teamButtonClass("secondary")}
                  onClick={() => setOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" className={teamButtonClass("primary")}>
                  {saving ? "Saving..." : "Save contact"}
                </button>
              </div>
            </fieldset>
          </form>
        </TeamWorkflowDrawer>
      ) : null}
    </>
  );
}
