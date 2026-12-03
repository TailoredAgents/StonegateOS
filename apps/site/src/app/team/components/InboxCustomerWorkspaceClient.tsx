"use client";

import React, { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { formatCalendarDayKey } from "../lib/calendar-time";
import { mobileBookingHref } from "../../mobile/lib/booking-presentation";
import type { Route } from "next";
import { InboxTriageActions } from "./InboxTriageActions";
import { Checklist, StaffQuoteForm } from "./StaffQuoteForm";
import { StaffBookingForm } from "./StaffBookingForm";
import { CalendarClock, FileText, MapPin, NotebookPen } from "lucide-react";
import {
  formatPropertyAddress,
  formatPropertyStreet,
} from "@/lib/property-address";
import {
  addPropertyAction,
  createInboxQuoteAction,
  rescheduleInboxAppointmentAction,
} from "../actions";
import { quoteWorkspaceHref } from "../quotes-workspace";
import {
  type CustomerWorkspace,
  type CustomerWorkspaceAppointment,
  type CustomerWorkspaceProperty,
} from "../lib/customer-workspace";
import { insertInboxComposerDraft } from "../inbox-composer-drafts";
import { TeamWorkflowDrawer } from "./TeamWorkflowDrawer";
import { ContactNameEditorClient } from "./ContactNameEditorClient";
import { TEAM_INPUT_COMPACT, TEAM_SELECT, teamButtonClass } from "./team-ui";

type QuoteServiceOption = {
  id: string;
  label: string;
  description?: string | null;
  allowCustomPrice: boolean;
};

type QuoteZoneOption = {
  id: string;
  name: string;
};

type TeamMemberOption = {
  id: string;
  name: string;
};

type Props = {
  contactId: string;
  employeeId?: string;
  threadId?: string | null;
  activeChannel: string;
  details?: React.ReactNode;
  primaryActions?: React.ReactNode;
  compactActions?: boolean;
  actionsTargetId?: string;
  mobile?: boolean;
  canCreateQuote?: boolean;
  canBook?: boolean;
  canEditContact?: boolean;
  canManageConversation?: boolean;
  canEditAddress?: boolean;
  canReschedule?: boolean;
  latestInboundBody?: string | null;
  aiActionType?: string | null;
  services: QuoteServiceOption[];
  zones: QuoteZoneOption[];
  teamMembers: TeamMemberOption[];
};

type Drawer =
  | "details"
  | "quote"
  | "booking"
  | "reschedule"
  | "contact"
  | "address"
  | "note"
  | null;

const moneyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

function formatDateTime(value: string | null): string {
  if (!value) return "Time TBD";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function propertyLabel(
  property: CustomerWorkspaceProperty | null | undefined,
): string {
  return formatPropertyAddress(property);
}

function formString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export function InboxCustomerWorkspaceClient({
  contactId,
  employeeId,
  threadId,
  activeChannel,
  details,
  primaryActions,
  actionsTargetId,
  mobile = false,
  canCreateQuote = false,
  canBook = false,
  canEditContact = false,
  canManageConversation = false,
  canEditAddress = false,
  canReschedule = false,
  services,
  zones,
}: Props): React.ReactElement {
  const [workspace, setWorkspace] = useState<CustomerWorkspace | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<Drawer>(null);
  const [selectedAppointmentId, setSelectedAppointmentId] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [scheduleWarning, setScheduleWarning] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const requestRef = React.useRef<AbortController | null>(null);
  const [actionsTarget, setActionsTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setActionsTarget(
      actionsTargetId ? document.getElementById(actionsTargetId) : null,
    );
  }, [actionsTargetId]);

  const loadWorkspace = React.useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/team/contacts/workspace?contactId=${encodeURIComponent(contactId)}`,
        { cache: "no-store", signal: controller.signal },
      );
      const data = (await response.json().catch(() => null)) as
        | CustomerWorkspace
        | { ok?: false; message?: string }
        | null;
      if (controller.signal.aborted) return;
      if (!response.ok || !data?.ok || data.contact.id !== contactId) {
        setError(
          data && "message" in data && data.message
            ? data.message
            : "Customer details could not load.",
        );
        return;
      }
      setWorkspace(data);
      setSelectedAppointmentId(
        (current) => current || data.upcomingAppointments[0]?.id || "",
      );
    } catch {
      if (!controller.signal.aborted)
        setError("Customer details could not load.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [contactId]);

  useEffect(() => {
    setWorkspace(null);
    setDrawer(null);
    setLoading(false);
    setError(null);
    setNotice(null);
    setScheduleWarning(null);
    setSelectedAppointmentId("");
    void loadWorkspace();
    return () => requestRef.current?.abort();
  }, [contactId, loadWorkspace]);

  function openDrawer(next: Exclude<Drawer, null>): void {
    setDrawer(next);
    if (!workspace && !loading && !error) void loadWorkspace();
  }

  const selectedAppointment =
    workspace?.upcomingAppointments.find(
      (appointment) => appointment.id === selectedAppointmentId,
    ) ??
    (selectedAppointmentId ? null : workspace?.upcomingAppointments[0]) ??
    null;

  function handleActionResult(result: {
    ok: boolean;
    error?: string;
    warning?: string;
    draftText?: string;
  }): void {
    setScheduleWarning(result.ok ? (result.warning ?? null) : null);
    if (!result.ok) {
      setNotice(result.error ?? "Unable to save. Your entries are still here.");
      return;
    }
    if (result.draftText) {
      const channel =
        activeChannel === "sms" ||
        activeChannel === "email" ||
        activeChannel === "dm"
          ? activeChannel
          : "web";
      insertInboxComposerDraft({
        employeeId,
        contactId,
        threadId,
        channel,
        body: result.draftText,
      });
      setNotice("Saved. Review the prepared reply before sending.");
    } else {
      setNotice("Saved.");
    }
    setDrawer(null);
    void loadWorkspace();
  }

  const disclosureClass =
    "rounded-xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)] p-3";
  const summaryClass =
    "cursor-pointer text-sm font-semibold text-[color:var(--team-text)]";
  const detailsLoading = loading ? (
    <p
      className="py-3 text-sm text-[color:var(--team-text-muted)]"
      role="status"
    >
      Loading customer details…
    </p>
  ) : error ? (
    <div
      className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
      role="alert"
    >
      <p>{error}</p>
      <button
        type="button"
        className={teamButtonClass("secondary", "sm")}
        onClick={() => void loadWorkspace()}
      >
        Retry details
      </button>
    </div>
  ) : null;

  const actions = (
    <div
      className="flex flex-wrap items-center gap-1 sm:gap-2"
      aria-label="Customer actions"
    >
      {canBook ? (
        <button
          type="button"
          className={teamButtonClass("primary", "sm") + " max-sm:px-2"}
          onClick={() => openDrawer("booking")}
          aria-haspopup="dialog"
        >
          <CalendarClock
            className="mr-1 hidden h-4 w-4 sm:block"
            aria-hidden="true"
          />
          Book job
        </button>
      ) : null}
      {primaryActions}
      <button
        type="button"
        className={teamButtonClass("secondary", "sm") + " max-sm:px-2"}
        onClick={() => openDrawer("details")}
        aria-haspopup="dialog"
        aria-label="Customer details"
      >
        <span className="text-xs sm:hidden">More</span>
        <span className="hidden text-xs sm:inline">More</span>
      </button>
    </div>
  );
  return (
    <div data-inbox-customer-workspace className="min-w-0">
      {actionsTarget
        ? createPortal(actions, actionsTarget)
        : !actionsTargetId
          ? actions
          : null}
      {workspace?.upcomingAppointments[0] ? (
        <div
          className="my-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color:var(--team-border)] p-3 text-sm"
          data-upcoming-job
        >
          <div>
            <p className="font-semibold">Upcoming appointment</p>
            <p>{formatDateTime(workspace.upcomingAppointments[0].startAt)}</p>
          </div>
          <Link
            className={teamButtonClass("secondary", "sm")}
            href={appointmentHref(workspace.upcomingAppointments[0], mobile)}
          >
            View job
          </Link>
          {canReschedule ? (
            <button
              type="button"
              className={teamButtonClass("secondary", "sm")}
              onClick={() => {
                setSelectedAppointmentId(workspace.upcomingAppointments[0]!.id);
                openDrawer("reschedule");
              }}
            >
              Reschedule
            </button>
          ) : null}
        </div>
      ) : null}
      {notice && !drawer ? (
        <p
          role="status"
          className="mt-2 text-xs text-[color:var(--team-text-muted)]"
        >
          {notice}
        </p>
      ) : null}
      {scheduleWarning && !drawer ? (
        <p
          role="status"
          className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
        >
          Warning: {scheduleWarning}
        </p>
      ) : null}
      {drawer ? (
        <TeamWorkflowDrawer
          title={drawerTitle(drawer)}
          onClose={() => setDrawer(null)}
        >
          {notice ? (
            <p
              role="status"
              className="mb-3 text-sm text-[color:var(--team-text-muted)]"
            >
              {notice}
            </p>
          ) : null}
          {detailsLoading}
          {drawer === "booking" && canBook && workspace && employeeId ? (
            <StaffBookingForm
              employeeId={employeeId}
              contactId={contactId}
              threadId={threadId}
              properties={workspace.properties}
              mobile={mobile}
              onBooked={() => void loadWorkspace()}
              onReschedule={
                canReschedule
                  ? (id) => {
                      setSelectedAppointmentId(id);
                      openDrawer("reschedule");
                    }
                  : undefined
              }
            />
          ) : null}
          {drawer === "details" ? (
            <div className="space-y-3">
              {threadId && canManageConversation ? (
                <InboxTriageActions threadId={threadId} />
              ) : null}
              {canCreateQuote ? (
                <button
                  type="button"
                  className={
                    teamButtonClass("secondary", "sm") + " max-sm:px-2"
                  }
                  onClick={() => openDrawer("quote")}
                  aria-label="Create quote"
                >
                  <FileText
                    className="mr-1 hidden h-4 w-4 sm:block"
                    aria-hidden="true"
                  />
                  <span className="text-xs sm:hidden">Quote</span>
                  <span className="hidden text-xs sm:inline">Create quote</span>
                </button>
              ) : null}

              {workspace ? (
                <>
                  <details className={disclosureClass}>
                    <summary className={summaryClass}>
                      Contact information
                    </summary>
                    <div className="mt-3 space-y-2 text-sm text-[color:var(--team-text-muted)]">
                      <p>
                        {workspace.contact.name ||
                          workspace.contact.phoneE164 ||
                          workspace.contact.phone ||
                          "Customer"}
                      </p>
                      {canEditContact ? (
                        <ContactNameEditorClient
                          contactId={contactId}
                          contactName={workspace.contact.name}
                          onSaved={() => void loadWorkspace()}
                        />
                      ) : null}
                      {workspace.contact.phoneE164 ||
                      workspace.contact.phone ? (
                        <p>
                          {workspace.contact.phoneE164 ||
                            workspace.contact.phone}
                        </p>
                      ) : null}
                      {workspace.contact.email ? (
                        <p>{workspace.contact.email}</p>
                      ) : null}
                      {canEditContact ? (
                        <button
                          type="button"
                          className={teamButtonClass("secondary", "sm")}
                          onClick={() => openDrawer("contact")}
                        >
                          Edit contact
                        </button>
                      ) : null}
                    </div>
                  </details>
                  <details className={disclosureClass}>
                    <summary className={summaryClass}>Addresses</summary>
                    <div className="mt-3 space-y-3 text-sm text-[color:var(--team-text-muted)]">
                      {workspace.properties.map((property) => (
                        <p key={property.id}>{propertyLabel(property)}</p>
                      ))}
                      {canEditAddress ? (
                        <button
                          type="button"
                          className={teamButtonClass("secondary", "sm")}
                          onClick={() => openDrawer("address")}
                        >
                          <MapPin className="mr-1 h-4 w-4" aria-hidden="true" />
                          Add address
                        </button>
                      ) : null}
                    </div>
                  </details>
                  {workspace.upcomingAppointments.length ? (
                    <details className={disclosureClass}>
                      <summary className={summaryClass}>
                        Appointments ({workspace.upcomingAppointments.length})
                      </summary>
                      <div className="mt-3 space-y-3">
                        {workspace.upcomingAppointments.map((appointment) => (
                          <div
                            key={appointment.id}
                            className="flex flex-wrap items-center justify-between gap-3 text-sm"
                          >
                            <div>
                              <p className="font-medium">
                                {formatDateTime(appointment.startAt)}
                              </p>
                              {appointment.property ? (
                                <p className="text-xs text-[color:var(--team-text-muted)]">
                                  {propertyLabel(appointment.property)}
                                </p>
                              ) : null}
                            </div>
                            <Link
                              className={teamButtonClass("secondary", "sm")}
                              href={appointmentHref(appointment, mobile)}
                            >
                              View job
                            </Link>
                            {canReschedule ? (
                              <button
                                type="button"
                                className={teamButtonClass("secondary", "sm")}
                                onClick={() => {
                                  setSelectedAppointmentId(appointment.id);
                                  openDrawer("reschedule");
                                }}
                              >
                                Reschedule
                              </button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    </details>
                  ) : null}
                  {workspace.quotes.length ? (
                    <details className={disclosureClass}>
                      <summary className={summaryClass}>
                        Quotes ({workspace.quotes.length})
                      </summary>
                      <div className="mt-3 space-y-3 text-sm">
                        {workspace.quotes.map((quote) => (
                          <div
                            key={quote.id}
                            className="rounded-lg border border-[color:var(--team-border)] p-3"
                          >
                            <div className="flex flex-wrap justify-between gap-2">
                              <span className="font-semibold">
                                {quote.quoteNumber ?? "Quote"}
                              </span>
                              {typeof quote.total === "number" ? (
                                <span>
                                  {moneyFormatter.format(quote.total)}
                                </span>
                              ) : null}
                            </div>
                            {quote.latestChangeRequest ? (
                              <p className="mt-2 text-xs text-amber-700">
                                {quote.latestChangeRequest.reason ??
                                  "Customer requested a change"}
                              </p>
                            ) : null}
                            <Link
                              href={
                                quote.shareToken
                                  ? `/quote/${quote.shareToken}?preview=1`
                                  : quoteWorkspaceHref("manage")
                              }
                              target={quote.shareToken ? "_blank" : undefined}
                              rel={quote.shareToken ? "noreferrer" : undefined}
                              className="mt-2 inline-flex min-h-11 items-center font-semibold text-primary-700"
                            >
                              {quote.shareToken
                                ? "Preview quote"
                                : "Open in Quotes"}
                            </Link>
                          </div>
                        ))}
                      </div>
                    </details>
                  ) : null}
                  {!details && canEditContact ? (
                    <details className={disclosureClass}>
                      <summary className={summaryClass}>Add a note</summary>
                      <button
                        type="button"
                        className={`${teamButtonClass("secondary", "sm")} mt-3`}
                        onClick={() => openDrawer("note")}
                      >
                        <NotebookPen
                          className="mr-1 h-4 w-4"
                          aria-hidden="true"
                        />
                        Add note
                      </button>
                    </details>
                  ) : null}
                </>
              ) : null}
              {details}
            </div>
          ) : null}
          {workspace && !loading && !error ? (
            <>
              {drawer === "quote" ? (
                <StaffQuoteForm
                  workspace={workspace}
                  services={services}
                  zones={zones}
                  isPending={isPending}
                  onSubmit={(formData) => {
                    startTransition(async () => {
                      handleActionResult(
                        await createInboxQuoteAction(formData),
                      );
                    });
                  }}
                />
              ) : null}
              {drawer === "reschedule" ? (
                <RescheduleDrawer
                  appointments={workspace.upcomingAppointments}
                  selectedAppointment={selectedAppointment}
                  selectedAppointmentId={selectedAppointmentId}
                  setSelectedAppointmentId={setSelectedAppointmentId}
                  isPending={isPending}
                  onSubmit={(formData) => {
                    startTransition(async () => {
                      handleActionResult(
                        await rescheduleInboxAppointmentAction(formData),
                      );
                    });
                  }}
                />
              ) : null}
              {drawer === "contact" ? (
                <ContactDrawer
                  workspace={workspace}
                  isPending={isPending}
                  onSaved={() => {
                    setDrawer(null);
                    void loadWorkspace();
                  }}
                />
              ) : null}
              {drawer === "address" ? (
                <AddressDrawer
                  contactId={workspace.contact.id}
                  isPending={isPending}
                  onSubmit={(formData) => {
                    startTransition(async () => {
                      const result = await addPropertyAction(formData);
                      if (!result.ok) {
                        setNotice(result.message);
                        return;
                      }
                      setDrawer(null);
                      setNotice("Address saved.");
                      void loadWorkspace();
                    });
                  }}
                />
              ) : null}
              {drawer === "note" ? (
                <NoteDrawer
                  contactId={workspace.contact.id}
                  onSaved={() => {
                    setDrawer(null);
                    setNotice("Note saved.");
                    void loadWorkspace();
                  }}
                />
              ) : null}
            </>
          ) : null}
        </TeamWorkflowDrawer>
      ) : null}
    </div>
  );
}

function drawerTitle(drawer: Exclude<Drawer, null>): string {
  if (drawer === "details") return "Customer details";
  if (drawer === "quote") return "Create quote";
  if (drawer === "booking") return "Book job";
  if (drawer === "reschedule") return "Reschedule appointment";
  if (drawer === "address") return "Add address";
  if (drawer === "note") return "Add note";
  return "Edit contact";
}

function RescheduleDrawer({
  appointments,
  selectedAppointment,
  selectedAppointmentId,
  setSelectedAppointmentId,
  isPending,
  onSubmit,
}: {
  appointments: CustomerWorkspaceAppointment[];
  selectedAppointment: CustomerWorkspaceAppointment | null;
  selectedAppointmentId: string;
  setSelectedAppointmentId: (value: string) => void;
  isPending: boolean;
  onSubmit: (formData: FormData) => void;
}): React.ReactElement {
  if (!selectedAppointment || !appointments.length) {
    return (
      <p className="text-sm text-slate-600">
        This appointment is not in the refreshed schedule yet. Close this panel
        and reopen Reschedule after the details finish loading.
      </p>
    );
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(new FormData(event.currentTarget));
      }}
    >
      <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
        <span>Appointment</span>
        <select
          name="appointmentId"
          value={selectedAppointmentId}
          onChange={(event) => setSelectedAppointmentId(event.target.value)}
          className={TEAM_SELECT}
        >
          {appointments.map((appointment) => (
            <option key={appointment.id} value={appointment.id}>
              {formatDateTime(appointment.startAt)}{" "}
              {appointment.property
                ? `| ${formatPropertyStreet(appointment.property)}`
                : ""}
            </option>
          ))}
        </select>
      </label>
      {selectedAppointment ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
          Current time:{" "}
          <span className="font-semibold text-slate-900">
            {formatDateTime(selectedAppointment.startAt)}
          </span>
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
          <span>New date</span>
          <input
            name="preferredDate"
            type="date"
            required
            className={TEAM_INPUT_COMPACT}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
          <span>New time</span>
          <input
            name="startTime"
            type="time"
            required
            step={900}
            className={TEAM_INPUT_COMPACT}
          />
        </label>
      </div>
      <button
        type="submit"
        disabled={isPending}
        className={teamButtonClass("primary", "md")}
      >
        {isPending ? "Rescheduling..." : "Reschedule and draft confirmation"}
      </button>
    </form>
  );
}

function ContactDrawer({
  workspace,
  isPending,
  onSaved,
}: {
  workspace: CustomerWorkspace;
  isPending: boolean;
  onSaved: () => void;
}): React.ReactElement {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = event.currentTarget;
    void (async () => {
      setSaving(true);
      setError(null);
      const formData = new FormData(form);
      const response = await fetch("/api/team/contacts/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contactId: workspace.contact.id,
          phone: formString(formData, "phone"),
          email: formString(formData, "email"),
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        message?: string;
      } | null;
      setSaving(false);
      if (!response.ok) {
        setError(data?.message ?? "Unable to update contact.");
        return;
      }
      onSaved();
    })();
  }

  return (
    <form className="space-y-4" onSubmit={handleSubmit}>
      <Checklist
        items={[
          {
            label: "phone or email",
            done: Boolean(workspace.contact.phone || workspace.contact.email),
          },
          { label: "address", done: workspace.properties.length > 0 },
        ]}
      />
      <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
        <span>Phone</span>
        <input
          name="phone"
          defaultValue={
            workspace.contact.phone ?? workspace.contact.phoneE164 ?? ""
          }
          className={TEAM_INPUT_COMPACT}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
        <span>Email</span>
        <input
          name="email"
          type="email"
          defaultValue={workspace.contact.email ?? ""}
          className={TEAM_INPUT_COMPACT}
        />
      </label>
      {error ? <p className="text-sm text-rose-600">{error}</p> : null}
      <button
        type="submit"
        disabled={saving || isPending}
        className={teamButtonClass("primary", "md")}
      >
        {saving ? "Saving..." : "Save contact"}
      </button>
    </form>
  );
}

function AddressDrawer({
  contactId,
  isPending,
  onSubmit,
}: {
  contactId: string;
  isPending: boolean;
  onSubmit: (formData: FormData) => void;
}): React.ReactElement {
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        formData.set("contactId", contactId);
        onSubmit(formData);
      }}
    >
      <input type="hidden" name="contactId" value={contactId} />
      <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
        <span>Address line 1</span>
        <input name="addressLine1" required className={TEAM_INPUT_COMPACT} />
      </label>
      <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
        <span>Address line 2</span>
        <input name="addressLine2" className={TEAM_INPUT_COMPACT} />
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
          <span>City</span>
          <input name="city" required className={TEAM_INPUT_COMPACT} />
        </label>
        <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
          <span>State</span>
          <input
            name="state"
            required
            defaultValue="GA"
            className={TEAM_INPUT_COMPACT}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
          <span>ZIP</span>
          <input name="postalCode" required className={TEAM_INPUT_COMPACT} />
        </label>
      </div>
      <button
        type="submit"
        disabled={isPending}
        className={teamButtonClass("primary", "md")}
      >
        {isPending ? "Saving..." : "Save address"}
      </button>
    </form>
  );
}

function NoteDrawer({
  contactId,
  onSaved,
}: {
  contactId: string;
  onSaved: () => void;
}): React.ReactElement {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = event.currentTarget;
    void (async () => {
      setSaving(true);
      setError(null);
      const formData = new FormData(form);
      const response = await fetch("/api/team/contacts/notes", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          contactId,
          body: formString(formData, "body"),
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      setSaving(false);
      if (!response.ok) {
        setError(data?.error?.replace(/_/g, " ") ?? "Unable to save note.");
        return;
      }
      onSaved();
    })();
  }

  return (
    <form className="space-y-4" onSubmit={handleSubmit}>
      <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
        <span>Note</span>
        <textarea
          name="body"
          rows={4}
          required
          className={TEAM_INPUT_COMPACT}
        />
      </label>
      {error ? <p className="text-sm text-rose-600">{error}</p> : null}
      <button
        type="submit"
        disabled={saving}
        className={teamButtonClass("primary", "md")}
      >
        {saving ? "Saving..." : "Save note"}
      </button>
    </form>
  );
}

function appointmentHref(
  appointment: CustomerWorkspaceAppointment,
  mobile: boolean,
): Route {
  const day = appointment.startAt
    ? formatCalendarDayKey(new Date(appointment.startAt))
    : formatCalendarDayKey(new Date());
  return (
    mobile
      ? mobileBookingHref("calendar", day, appointment.id)
      : `/team/calendar?calView=day&cal=${day}&eventId=db%3A${appointment.id}`
  ) as Route;
}
