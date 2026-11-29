"use client";
import { PropertyFormClient } from "./PropertyFormClient";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarPlus,
  ClipboardList,
  FileText,
  MapPin,
  MessageSquareText,
  Pencil,
  Phone,
  Trash2,
} from "lucide-react";
import { SubmitButton } from "@/components/SubmitButton";
import { formatPropertyAddress } from "@/lib/property-address";
import { TEAM_TIME_ZONE } from "../lib/timezone";
import {
  PIPELINE_STAGES,
  badgeClassForPipelineStage,
  labelForPipelineStage,
} from "./pipeline.stages";
import { teamButtonClass } from "./team-ui";
import {
  addPropertyAction,
  bookAppointmentAction,
  deleteContactAction,
  deletePropertyAction,
  startContactCallAction,
  updateContactAction,
  updatePipelineStageAction,
  updatePropertyAction,
} from "../actions";
import type {
  ContactNoteSummary,
  ContactReminderSummary,
  ContactSummary,
  PropertySummary,
} from "./contacts.types";
import { AppointmentBookingDetailsFields } from "./AppointmentBookingDetailsFields";
import {
  APPOINTMENT_BOOKING_SELECTION_OPTIONS,
  resolveBookingSelection,
  type AppointmentBookingSelection,
} from "../lib/booking-details";
import { teamSurfaceHref, type TeamSurfaceId } from "../surface-registry";
import { quoteWorkspaceHref } from "../quotes-workspace";
import { pipelineExpectedVersion } from "../lib/pipeline-stage-mutation";
import {
  parseReminderMutationSuccess,
  stableReminderMutationAttempt,
  type ReminderMutationAttempt,
} from "../lib/reminder-mutation";
import {
  readTeamMutationError,
  readTeamMutationException,
} from "../lib/mutation-feedback";

function formatDateTime(iso: string | null): string {
  if (!iso) return "N/A";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "N/A";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TEAM_TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function mapsUrl(property: PropertySummary | undefined): string | null {
  if (!property) return null;
  const parts = [
    property.addressLine1,
    property.addressLine2 ?? "",
    `${property.city}, ${property.state} ${property.postalCode}`,
  ]
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (parts.length === 0) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parts.join(", "))}`;
}

function normalizePhoneLink(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const cleaned = phone.replace(/[^\d+]/g, "");
  return cleaned.length ? cleaned : null;
}

function toLocalDateTimeInputValue(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function teamLink(
  surfaceId: TeamSurfaceId,
  params?: Record<string, string | null | undefined>,
): string {
  const query: Record<string, string> = {};
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (typeof value === "string" && value.trim().length > 0) {
        query[key] = value.trim();
      }
    }
  }
  return teamSurfaceHref(surfaceId, { query });
}

type ContactCardProps = {
  contact: ContactSummary;
  teamMembers: Array<{ id: string; name: string }>;
  canPlaceCalls: boolean;
};

function ContactCard({
  contact,
  teamMembers,
  canPlaceCalls,
}: ContactCardProps) {
  const [contactState, setContactState] = useState<ContactSummary>(contact);
  const [editingContact, setEditingContact] = useState(false);
  const [assigneeSaving, setAssigneeSaving] = useState(false);
  const [assigneeError, setAssigneeError] = useState<string | null>(null);
  const [showBookingForm, setShowBookingForm] = useState(false);
  const [bookingAppointmentType, setBookingAppointmentType] =
    useState<AppointmentBookingSelection>("junk_removal");
  const [addingProperty, setAddingProperty] = useState(false);
  const [editingPropertyId, setEditingPropertyId] = useState<string | null>(
    null,
  );
  const [showNoteForm, setShowNoteForm] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteDeletingId, setNoteDeletingId] = useState<string | null>(null);
  const [noteEditingId, setNoteEditingId] = useState<string | null>(null);
  const [noteEditDraft, setNoteEditDraft] = useState("");
  const [noteEditSavingId, setNoteEditSavingId] = useState<string | null>(null);
  const [showReminderForm, setShowReminderForm] = useState(false);
  const [reminderTitleDraft, setReminderTitleDraft] = useState("Call back");
  const [reminderDueDraft, setReminderDueDraft] = useState("");
  const [reminderNotesDraft, setReminderNotesDraft] = useState("");
  const [reminderError, setReminderError] = useState<string | null>(null);
  const [reminderNotice, setReminderNotice] = useState<string | null>(null);
  const [reminderSaving, setReminderSaving] = useState(false);
  const [reminderCompletingId, setReminderCompletingId] = useState<
    string | null
  >(null);
  const [reminderEditingId, setReminderEditingId] = useState<string | null>(
    null,
  );
  const [reminderEditTitleDraft, setReminderEditTitleDraft] = useState("");
  const [reminderEditDueDraft, setReminderEditDueDraft] = useState("");
  const [reminderEditNotesDraft, setReminderEditNotesDraft] = useState("");
  const [reminderEditSavingId, setReminderEditSavingId] = useState<
    string | null
  >(null);
  const reminderCreateAttemptRef = useRef<ReminderMutationAttempt | null>(null);
  const reminderEditAttemptRef = useRef<ReminderMutationAttempt | null>(null);
  const reminderCompletionAttemptsRef = useRef(
    new Map<string, ReminderMutationAttempt>(),
  );
  const [callAttemptKey, setCallAttemptKey] = useState<string | null>(null);
  const [pipelineStageDraft, setPipelineStageDraft] = useState(
    contact.pipeline.stage,
  );
  const contactIdRef = useRef(contact.id);

  useEffect(() => {
    setCallAttemptKey(
      `team-call:${contact.id}:${globalThis.crypto.randomUUID()}`,
    );
  }, [contact.id]);

  useEffect(() => {
    setPipelineStageDraft(contact.pipeline.stage);
  }, [contact.id, contact.pipeline.stage, contact.pipeline.updatedAt]);

  useEffect(() => {
    setContactState(contact);
    if (contactIdRef.current !== contact.id) {
      contactIdRef.current = contact.id;
      setAssigneeSaving(false);
      setAssigneeError(null);
      setBookingAppointmentType("junk_removal");
      setShowNoteForm(false);
      setNoteDraft("");
      setNoteError(null);
      setNoteSaving(false);
      setNoteDeletingId(null);
      setNoteEditingId(null);
      setNoteEditDraft("");
      setNoteEditSavingId(null);
      setShowReminderForm(false);
      setReminderTitleDraft("Call back");
      setReminderDueDraft("");
      setReminderNotesDraft("");
      setReminderError(null);
      setReminderNotice(null);
      setReminderSaving(false);
      setReminderCompletingId(null);
      setReminderEditingId(null);
      setReminderEditTitleDraft("");
      setReminderEditDueDraft("");
      setReminderEditNotesDraft("");
      setReminderEditSavingId(null);
      reminderCreateAttemptRef.current = null;
      reminderEditAttemptRef.current = null;
      reminderCompletionAttemptsRef.current.clear();
    }
  }, [contact]);

  const primaryProperty = contactState.properties[0];
  const mapsLink = mapsUrl(primaryProperty);
  const phoneLink = normalizePhoneLink(contactState.phone);
  const canCall = canPlaceCalls && Boolean(phoneLink);
  const hasBookingName = contactState.name.trim().length > 0;
  const hasBookingPhone = Boolean(
    (contactState.phoneE164 ?? contactState.phone ?? "").trim(),
  );
  const hasBookingProperty = contactState.properties.length > 0;
  const isInPersonQuoteBooking = bookingAppointmentType === "in_person_quote";
  const canSubmitQuoteBooking = hasBookingName && hasBookingProperty;
  const quoteBookingBlockers = [
    !hasBookingName ? "contact name" : null,
    !hasBookingProperty ? "saved address" : null,
  ].filter((value): value is string => value !== null);
  const quoteBookingBlockedMessage =
    isInPersonQuoteBooking && quoteBookingBlockers.length > 0
      ? `Add ${quoteBookingBlockers.join(", ")} before booking an in-person quote.`
      : null;
  const inboxLink = teamLink("inbox", { contactId: contactState.id });
  const disabledLinkClass = "pointer-events-none opacity-50";
  const salespersonLabel =
    contactState.salespersonMemberId && teamMembers.length
      ? (teamMembers.find((m) => m.id === contactState.salespersonMemberId)
          ?.name ?? null)
      : null;

  async function setAssignee(nextMemberId: string | null) {
    if (assigneeSaving) return;
    setAssigneeSaving(true);
    setAssigneeError(null);
    try {
      const response = await fetch("/api/team/contacts/assignee", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          contactId: contactState.id,
          salespersonMemberId: nextMemberId,
        }),
      });

      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as unknown;
        const message =
          data &&
          typeof data === "object" &&
          typeof (data as Record<string, unknown>)["message"] === "string"
            ? String((data as Record<string, unknown>)["message"])
            : "Unable to update assignment. Please try again.";
        setAssigneeError(message);
        return;
      }

      setContactState((prev) => ({
        ...prev,
        salespersonMemberId: nextMemberId,
      }));
    } finally {
      setAssigneeSaving(false);
    }
  }

  const sortedNotes = useMemo(() => {
    return [...(contactState.notes ?? [])].sort(
      (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
    );
  }, [contactState.notes]);

  const sortedReminders = useMemo(() => {
    return [...(contactState.reminders ?? [])].sort((a, b) => {
      const ax = a.dueAt ? Date.parse(a.dueAt) : Number.POSITIVE_INFINITY;
      const bx = b.dueAt ? Date.parse(b.dueAt) : Number.POSITIVE_INFINITY;
      return ax - bx;
    });
  }, [contactState.reminders]);

  async function submitNote(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (noteSaving) return;

    const body = noteDraft.trim();
    if (!body) {
      setNoteError("Please type a note first.");
      return;
    }

    setNoteSaving(true);
    setNoteError(null);

    try {
      const response = await fetch("/api/team/contacts/notes", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ contactId: contactState.id, body }),
      });

      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as unknown;
        const message =
          data &&
          typeof data === "object" &&
          typeof (data as Record<string, unknown>)["message"] === "string"
            ? String((data as Record<string, unknown>)["message"])
            : "Unable to save note. Please try again.";
        setNoteError(message);
        return;
      }

      const data = (await response.json().catch(() => null)) as unknown;
      const note =
        data && typeof data === "object"
          ? (data as Record<string, unknown>)["note"]
          : null;
      if (!note || typeof note !== "object") {
        setNoteError("Unable to save note. Please try again.");
        return;
      }

      const noteRecord = note as Record<string, unknown>;
      if (
        typeof noteRecord["id"] !== "string" ||
        typeof noteRecord["body"] !== "string" ||
        typeof noteRecord["createdAt"] !== "string" ||
        typeof noteRecord["updatedAt"] !== "string"
      ) {
        setNoteError("Unable to save note. Please try again.");
        return;
      }

      const created = {
        id: noteRecord["id"],
        body: noteRecord["body"],
        createdAt: noteRecord["createdAt"],
        updatedAt: noteRecord["updatedAt"],
      } satisfies ContactNoteSummary;

      setContactState((prev) => {
        const nextNotes = [created, ...(prev.notes ?? [])];
        const previousCount = prev.notesCount ?? prev.notes?.length ?? 0;
        const nextLastActivity =
          prev.lastActivityAt &&
          Date.parse(prev.lastActivityAt) > Date.parse(created.updatedAt)
            ? prev.lastActivityAt
            : created.updatedAt;
        return {
          ...prev,
          notes: nextNotes,
          notesCount: previousCount + 1,
          lastActivityAt: nextLastActivity,
        };
      });

      setNoteDraft("");
      setShowNoteForm(false);
    } finally {
      setNoteSaving(false);
    }
  }

  async function deleteNote(noteId: string) {
    if (noteDeletingId) return;
    if (!window.confirm("Delete this note?")) return;

    setNoteDeletingId(noteId);
    setNoteError(null);

    try {
      const response = await fetch(`/api/team/contacts/notes/${noteId}`, {
        method: "POST",
        headers: { Accept: "application/json" },
      });

      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as unknown;
        const message =
          data &&
          typeof data === "object" &&
          typeof (data as Record<string, unknown>)["message"] === "string"
            ? String((data as Record<string, unknown>)["message"])
            : "Unable to delete note. Please try again.";
        setNoteError(message);
        return;
      }

      setContactState((prev) => {
        const nextNotes = (prev.notes ?? []).filter(
          (existing) => existing.id !== noteId,
        );
        const previousCount = prev.notesCount ?? prev.notes?.length ?? 0;
        return {
          ...prev,
          notes: nextNotes,
          notesCount: Math.max(0, previousCount - 1),
        };
      });
    } finally {
      setNoteDeletingId(null);
    }
  }

  function startEditNote(note: ContactNoteSummary) {
    setNoteEditingId(note.id);
    setNoteEditDraft(note.body);
    setNoteError(null);
  }

  async function saveEditedNote(noteId: string) {
    if (noteEditSavingId) return;
    const body = noteEditDraft.trim();
    if (!body) {
      setNoteError("Please type a note first.");
      return;
    }

    setNoteEditSavingId(noteId);
    setNoteError(null);

    try {
      const response = await fetch(`/api/team/contacts/notes/${noteId}`, {
        method: "PATCH",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ body }),
      });

      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as unknown;
        const message =
          data &&
          typeof data === "object" &&
          typeof (data as Record<string, unknown>)["message"] === "string"
            ? String((data as Record<string, unknown>)["message"])
            : "Unable to update note. Please try again.";
        setNoteError(message);
        return;
      }

      const data = (await response.json().catch(() => null)) as unknown;
      const note =
        data && typeof data === "object"
          ? (data as Record<string, unknown>)["note"]
          : null;
      const noteRecord =
        note && typeof note === "object"
          ? (note as Record<string, unknown>)
          : null;
      const updatedAt =
        typeof noteRecord?.["updatedAt"] === "string"
          ? noteRecord["updatedAt"]
          : null;

      setContactState((prev) => ({
        ...prev,
        notes: (prev.notes ?? []).map((existing) =>
          existing.id === noteId
            ? {
                ...existing,
                body,
                updatedAt: updatedAt ?? existing.updatedAt,
              }
            : existing,
        ),
      }));

      setNoteEditingId(null);
      setNoteEditDraft("");
    } finally {
      setNoteEditSavingId(null);
    }
  }

  function isSystemReminder(reminder: ContactReminderSummary): boolean {
    const title = reminder.title.toLowerCase();
    if (title.startsWith("auto:")) return true;
    const notes = (reminder.notes ?? "").toLowerCase();
    return (
      notes.includes("kind=speed_to_lead") ||
      notes.includes("kind=follow_up") ||
      notes.includes("[auto]")
    );
  }

  function startEditReminder(reminder: ContactReminderSummary) {
    if (isSystemReminder(reminder)) return;
    setReminderEditingId(reminder.id);
    setReminderEditTitleDraft(reminder.title);
    setReminderEditDueDraft(toLocalDateTimeInputValue(reminder.dueAt));
    setReminderEditNotesDraft(reminder.notes ?? "");
    setReminderError(null);
    setReminderNotice(null);
  }

  async function saveEditedReminder(taskId: string) {
    if (reminderEditSavingId) return;
    const current = (contactState.reminders ?? []).find(
      (reminder) => reminder.id === taskId,
    );
    if (!current) {
      setReminderError(
        "This reminder is no longer available. Refresh and try again.",
      );
      return;
    }

    const title = reminderEditTitleDraft.trim().length
      ? reminderEditTitleDraft.trim()
      : "Call back";
    const dueRaw = reminderEditDueDraft.trim();
    if (!dueRaw) {
      setReminderError("Pick a date/time for the reminder.");
      return;
    }

    const dueDate = new Date(dueRaw);
    if (Number.isNaN(dueDate.getTime())) {
      setReminderError("Invalid reminder time.");
      return;
    }

    const dueAt = dueDate.toISOString();
    const notes = reminderEditNotesDraft.trim();

    setReminderEditSavingId(taskId);
    setReminderError(null);
    setReminderNotice(null);
    const fingerprint = JSON.stringify({
      dueAt,
      notes,
      taskId,
      title,
      version: current.updatedAt,
    });
    const attempt = stableReminderMutationAttempt(
      reminderEditAttemptRef.current,
      fingerprint,
      `crm-reminder-update:${taskId}`,
    );
    reminderEditAttemptRef.current = attempt;

    try {
      const response = await fetch(`/api/team/contacts/reminders/${taskId}`, {
        method: "PATCH",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "Idempotency-Key": attempt.idempotencyKey,
          "If-Match": `"${current.updatedAt}"`,
        },
        body: JSON.stringify({
          title,
          dueAt,
          notes,
        }),
      });

      if (!response.ok) {
        setReminderError(
          await readTeamMutationError(response, "Unable to update reminder"),
        );
        return;
      }

      const data = (await response.json().catch(() => null)) as unknown;
      const success = parseReminderMutationSuccess(data, {
        status: "open",
        taskId,
      });
      if (!success) {
        setReminderError(
          "The reminder service returned an unreadable update receipt. No success is being claimed; your changes remain available. Refresh before retrying.",
        );
        return;
      }
      const updated = success.data.reminder;

      setContactState((prev) => ({
        ...prev,
        reminders: (prev.reminders ?? []).map((existing) =>
          existing.id === taskId ? updated : existing,
        ),
      }));

      reminderEditAttemptRef.current = null;
      setReminderEditingId(null);
      setReminderEditTitleDraft("");
      setReminderEditDueDraft("");
      setReminderEditNotesDraft("");
      setReminderNotice("Reminder updated.");
    } catch (caught) {
      setReminderError(
        readTeamMutationException(
          caught,
          "The reminder service could not be reached. Your changes were not confirmed and remain available to retry",
        ),
      );
    } finally {
      setReminderEditSavingId(null);
    }
  }

  async function submitReminder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (reminderSaving) return;

    const dueRaw = reminderDueDraft.trim();
    if (!dueRaw) {
      setReminderError("Pick a date/time for the reminder.");
      return;
    }

    const dueDate = new Date(dueRaw);
    if (Number.isNaN(dueDate.getTime())) {
      setReminderError("Invalid reminder time.");
      return;
    }

    const dueAt = dueDate.toISOString();
    const title = reminderTitleDraft.trim().length
      ? reminderTitleDraft.trim()
      : "Call back";
    const notes = reminderNotesDraft.trim();

    setReminderSaving(true);
    setReminderError(null);
    setReminderNotice(null);
    const fingerprint = JSON.stringify({
      contactId: contactState.id,
      dueAt,
      notes,
      title,
    });
    const attempt = stableReminderMutationAttempt(
      reminderCreateAttemptRef.current,
      fingerprint,
      `crm-reminder-create:${contactState.id}`,
    );
    reminderCreateAttemptRef.current = attempt;

    try {
      const response = await fetch("/api/team/contacts/reminders", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "Idempotency-Key": attempt.idempotencyKey,
        },
        body: JSON.stringify({
          contactId: contactState.id,
          dueAt,
          title,
          notes: notes.length ? notes : undefined,
        }),
      });

      if (!response.ok) {
        setReminderError(
          await readTeamMutationError(response, "Unable to create reminder"),
        );
        return;
      }

      const data = (await response.json().catch(() => null)) as unknown;
      const success = parseReminderMutationSuccess(data, {
        contactId: contactState.id,
        status: "open",
      });
      if (!success) {
        setReminderError(
          "The reminder service returned an unreadable receipt. No success is being claimed; your input remains available. Refresh before retrying.",
        );
        return;
      }
      const created: ContactReminderSummary = success.data.reminder;

      setContactState((prev) => ({
        ...prev,
        reminders: [created, ...(prev.reminders ?? [])],
        remindersCount:
          (prev.remindersCount ?? prev.reminders?.length ?? 0) + 1,
      }));

      setReminderTitleDraft("Call back");
      setReminderDueDraft("");
      setReminderNotesDraft("");
      setShowReminderForm(false);
      reminderCreateAttemptRef.current = null;
      setReminderNotice("Reminder created and notification scheduled.");
    } catch (caught) {
      setReminderError(
        readTeamMutationException(
          caught,
          "The reminder service could not be reached. Your reminder was not confirmed and your input remains available to retry",
        ),
      );
    } finally {
      setReminderSaving(false);
    }
  }

  async function completeReminder(taskId: string) {
    if (reminderCompletingId) return;
    const reminder = (contactState.reminders ?? []).find(
      (item) => item.id === taskId,
    );
    if (!reminder) {
      setReminderError(
        "This reminder is no longer available. Refresh and try again.",
      );
      return;
    }
    setReminderCompletingId(taskId);
    setReminderError(null);
    setReminderNotice(null);
    const fingerprint = JSON.stringify({
      status: "completed",
      taskId,
      version: reminder.updatedAt,
    });
    const attempt = stableReminderMutationAttempt(
      reminderCompletionAttemptsRef.current.get(taskId) ?? null,
      fingerprint,
      `crm-reminder-complete:${taskId}`,
    );
    reminderCompletionAttemptsRef.current.set(taskId, attempt);

    try {
      const response = await fetch(`/api/team/contacts/reminders/${taskId}`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Idempotency-Key": attempt.idempotencyKey,
          "If-Match": `"${reminder.updatedAt}"`,
        },
      });

      if (!response.ok) {
        setReminderError(
          await readTeamMutationError(response, "Unable to complete reminder"),
        );
        return;
      }
      const data = (await response.json().catch(() => null)) as unknown;
      const success = parseReminderMutationSuccess(data, {
        status: "completed",
        taskId,
      });
      if (!success) {
        setReminderError(
          "The reminder service returned an unreadable completion receipt. No success is being claimed; refresh before retrying.",
        );
        return;
      }

      setContactState((prev) => {
        const next = (prev.reminders ?? []).filter(
          (reminder) => reminder.id !== taskId,
        );
        const previousCount =
          prev.remindersCount ?? prev.reminders?.length ?? 0;
        return {
          ...prev,
          reminders: next,
          remindersCount: Math.max(0, previousCount - 1),
        };
      });
      reminderCompletionAttemptsRef.current.delete(taskId);
      setReminderNotice("Reminder completed.");
    } catch (caught) {
      setReminderError(
        readTeamMutationException(
          caught,
          "The reminder service could not be reached. Completion was not confirmed; refresh before retrying",
        ),
      );
    } finally {
      setReminderCompletingId(null);
    }
  }

  return (
    <li className="rounded-3xl border border-slate-200 bg-white/90 p-6 shadow-xl shadow-slate-200/60">
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
              <h3 className="text-lg font-semibold text-slate-900">
                {contactState.name}
              </h3>
              <span
                className={`inline-flex items-center rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-wide ${badgeClassForPipelineStage(
                  contactState.pipeline.stage,
                )}`}
              >
                {labelForPipelineStage(contactState.pipeline.stage)}
              </span>
            </div>
            <form
              action={updatePipelineStageAction}
              className="flex flex-wrap items-center gap-2 text-xs text-slate-600"
            >
              <input type="hidden" name="contactId" value={contactState.id} />
              <input
                type="hidden"
                name="previousStage"
                value={contactState.pipeline.stage}
              />
              <input
                type="hidden"
                name="expectedVersion"
                value={pipelineExpectedVersion(contactState.pipeline.updatedAt)}
              />
              <input
                type="hidden"
                name="idempotencyKey"
                value={`pipeline-stage:${contactState.id}:${pipelineExpectedVersion(
                  contactState.pipeline.updatedAt,
                )}:${pipelineStageDraft}`}
              />
              <label className="flex items-center gap-2">
                <span className="text-[11px] font-medium text-slate-500">
                  Stage
                </span>
                <select
                  name="stage"
                  value={pipelineStageDraft}
                  onChange={(event) =>
                    setPipelineStageDraft(event.target.value)
                  }
                  className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 shadow-sm focus:border-primary-400 focus:outline-none focus:ring-1 focus:ring-primary-200"
                >
                  {PIPELINE_STAGES.map((value) => (
                    <option key={value} value={value}>
                      {labelForPipelineStage(value)}
                    </option>
                  ))}
                </select>
              </label>
              <SubmitButton
                className="rounded-full border border-slate-200 px-3 py-1.5 font-medium text-slate-600 hover:border-primary-300 hover:text-primary-700"
                pendingLabel="Saving..."
                disabled={pipelineStageDraft === contactState.pipeline.stage}
              >
                Update
              </SubmitButton>
            </form>
            <div className="flex flex-wrap gap-3 text-xs text-slate-500">
              {contactState.email ? (
                <span className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1">
                  {contactState.email}
                </span>
              ) : null}
              {contactState.phone ? (
                <span className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1">
                  {contactState.phone}
                </span>
              ) : null}
              <span className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1">
                Assigned to: {salespersonLabel ?? "Unassigned"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="text-[11px] font-medium text-slate-500">
                Assigned to
              </span>
              <select
                value={contactState.salespersonMemberId ?? ""}
                disabled={assigneeSaving}
                className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 shadow-sm focus:border-primary-400 focus:outline-none focus:ring-1 focus:ring-primary-200 disabled:cursor-not-allowed disabled:opacity-70"
                onChange={(event) => {
                  const value = event.target.value;
                  void setAssignee(value.trim().length > 0 ? value : null);
                }}
              >
                <option value="">(Unassigned)</option>
                {teamMembers.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
              {assigneeSaving ? (
                <span className="text-[11px] text-slate-500">Saving...</span>
              ) : null}
            </div>
            {assigneeError ? (
              <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {assigneeError}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-3 text-xs text-slate-500">
              <span className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1">
                Appointments: {contactState.stats.appointments}
              </span>
              <span className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1">
                Quotes: {contactState.stats.quotes}
              </span>
              <span className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1">
                Notes: {contactState.notesCount ?? contactState.notes.length}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Last activity: {formatDateTime(contactState.lastActivityAt)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <button
              type="button"
              className={`${teamButtonClass("secondary", "sm")} gap-2`}
              onClick={() => setEditingContact((prev) => !prev)}
            >
              <Pencil className="h-4 w-4" aria-hidden="true" />
              {editingContact ? "Close edit" : "Edit contact"}
            </button>
            <button
              type="button"
              className={`${teamButtonClass("secondary", "sm")} gap-2`}
              onClick={() => setShowBookingForm((prev) => !prev)}
            >
              <CalendarPlus className="h-4 w-4" aria-hidden="true" />
              {showBookingForm ? "Close booking" : "Book appointment"}
            </button>
            <form
              action={deleteContactAction}
              className="inline"
              onSubmit={(event) => {
                if (
                  !window.confirm(
                    `Move ${contactState.name} to recovery? They will be hidden from active CRM views for 30 days. Automation will pause and queued operations will be quarantined for review.`,
                  )
                ) {
                  event.preventDefault();
                }
              }}
            >
              <input type="hidden" name="contactId" value={contactState.id} />
              <input
                type="hidden"
                name="expectedVersion"
                value={contactState.updatedAt}
              />
              <input
                type="hidden"
                name="idempotencyKey"
                value={`contact-delete:${contactState.id}:${contactState.updatedAt}`}
              />
              <SubmitButton
                className={`${teamButtonClass("danger", "sm")} gap-2`}
                pendingLabel="Moving..."
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Move to recovery
              </SubmitButton>
            </form>
            {canPlaceCalls ? (
              <form
                action={startContactCallAction}
                className="inline"
                onSubmit={(event) => {
                  if (!canCall) {
                    event.preventDefault();
                    return;
                  }
                  const label = contactState.phone ?? "this contact";
                  if (
                    !window.confirm(
                      `Call ${contactState.name} (${label}) from the Stonegate number?`,
                    )
                  ) {
                    event.preventDefault();
                  }
                }}
              >
                <input type="hidden" name="contactId" value={contactState.id} />
                <input
                  type="hidden"
                  name="idempotencyKey"
                  value={callAttemptKey ?? ""}
                />
                <input
                  type="hidden"
                  name="explicitNewAttempt"
                  value="START NEW CALL"
                />
                <SubmitButton
                  className={`${teamButtonClass("primary", "sm")} gap-2`}
                  pendingLabel="Calling..."
                  disabled={!canCall || !callAttemptKey}
                >
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  Call
                </SubmitButton>
              </form>
            ) : null}
            <a
              className={`${teamButtonClass("secondary", "sm")} gap-2`}
              href={inboxLink}
            >
              <MessageSquareText className="h-4 w-4" aria-hidden="true" />
              Message
            </a>
            <a
              className={`${teamButtonClass("secondary", "sm")} gap-2`}
              href={quoteWorkspaceHref("create", {
                query: { contactId: contactState.id },
                returnTo: teamSurfaceHref("contacts", {
                  query: { contactId: contactState.id },
                }),
              })}
            >
              <FileText className="h-4 w-4" aria-hidden="true" />
              Create quote
            </a>
            <a
              className={`${teamButtonClass("secondary", "sm")} gap-2`}
              href={teamLink("calendar", { contactId: contactState.id })}
            >
              <ClipboardList className="h-4 w-4" aria-hidden="true" />
              Schedule visit
            </a>
            <a
              className={`${teamButtonClass("secondary", "sm")} gap-2 ${mapsLink ? "" : disabledLinkClass}`}
              href={mapsLink ?? "#"}
              target="_blank"
              rel="noreferrer"
            >
              <MapPin className="h-4 w-4" aria-hidden="true" />
              Open in Maps
            </a>
          </div>
        </div>

        {editingContact ? (
          <form
            action={updateContactAction}
            className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 text-xs text-slate-600 shadow-inner"
            onSubmit={() => setEditingContact(false)}
          >
            <input type="hidden" name="contactId" value={contactState.id} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span>First name</span>
                <input
                  name="firstName"
                  defaultValue={contactState.firstName}
                  required
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span>Last name</span>
                <input
                  name="lastName"
                  defaultValue={contactState.lastName}
                  required
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span>Email</span>
                <input
                  name="email"
                  defaultValue={contactState.email ?? ""}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span>Phone</span>
                <input
                  name="phone"
                  defaultValue={contactState.phone ?? ""}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                />
              </label>
              <label className="flex flex-col gap-1 sm:col-span-2">
                <span>Assigned to</span>
                <select
                  name="salespersonMemberId"
                  defaultValue={contactState.salespersonMemberId ?? ""}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                >
                  <option value="">(Unassigned)</option>
                  {teamMembers.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex gap-2">
              <SubmitButton
                className="rounded-full bg-primary-600 px-4 py-2 font-semibold text-white shadow hover:bg-primary-700"
                pendingLabel="Saving..."
              >
                Save changes
              </SubmitButton>
              <button
                type="button"
                className="rounded-full border border-slate-200 px-4 py-2 font-medium text-slate-600 hover:border-slate-300 hover:text-slate-800"
                onClick={() => setEditingContact(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : null}

        {showBookingForm ? (
          <form
            action={bookAppointmentAction}
            className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 text-xs text-slate-600 shadow-inner"
          >
            <input type="hidden" name="contactId" value={contactState.id} />
            <input
              type="hidden"
              name="currentAssignedAssociateMemberId"
              value={contactState.salespersonMemberId ?? ""}
            />
            {isInPersonQuoteBooking ? (
              <input
                type="hidden"
                name="assignedAssociateMemberId"
                value={contactState.salespersonMemberId ?? ""}
              />
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Scheduling
              </div>
              <label className="flex flex-col gap-1">
                <span>What are we booking?</span>
                <select
                  name="appointmentType"
                  value={bookingAppointmentType}
                  onChange={(event) =>
                    setBookingAppointmentType(
                      resolveBookingSelection(event.target.value),
                    )
                  }
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                >
                  {APPOINTMENT_BOOKING_SELECTION_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span>Property</span>
                <select
                  name="propertyId"
                  defaultValue={primaryProperty?.id ?? ""}
                  required={isInPersonQuoteBooking}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                >
                  <option value="">
                    {isInPersonQuoteBooking
                      ? "Select saved address"
                      : "No address yet (create placeholder)"}
                  </option>
                  {contactState.properties.map((property) => (
                    <option key={property.id} value={property.id}>
                      {formatPropertyAddress(property)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span>Start time</span>
                <input
                  type="datetime-local"
                  name="startAt"
                  required
                  step={300}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                />
              </label>
              {isInPersonQuoteBooking ? (
                <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-[11px] text-slate-600">
                  In-person quote only uses the saved contact details plus a
                  saved address, date, and time.
                  {!hasBookingName ? " Add the contact name first." : ""}
                  {!hasBookingProperty ? " Add a property address first." : ""}
                </div>
              ) : (
                <>
                  <label className="flex flex-col gap-1">
                    <span>Duration (minutes)</span>
                    <input
                      name="durationMinutes"
                      type="number"
                      min={15}
                      step={5}
                      defaultValue={60}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span>Travel buffer (minutes)</span>
                    <input
                      name="travelBufferMinutes"
                      type="number"
                      min={0}
                      step={5}
                      defaultValue={30}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                    />
                  </label>
                  <div className="sm:col-span-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Ownership
                  </div>
                  <label className="flex flex-col gap-1">
                    <span>Assigned Associate</span>
                    <select
                      name="assignedAssociateMemberId"
                      defaultValue={contactState.salespersonMemberId ?? ""}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                    >
                      <option value="">(Unassigned)</option>
                      {teamMembers.map((member) => (
                        <option key={member.id} value={member.id}>
                          {member.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span>Who sold the job?</span>
                    <select
                      name="soldByMemberId"
                      defaultValue={contactState.salespersonMemberId ?? ""}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                    >
                      <option value="">(Select seller)</option>
                      {teamMembers.map((member) => (
                        <option key={member.id} value={member.id}>
                          {member.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span>Seller override code</span>
                    <input
                      name="soldByOverrideCode"
                      type="password"
                      autoComplete="off"
                      placeholder="Only needed if changing seller"
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                    />
                  </label>
                  <p className="sm:col-span-2 text-[11px] text-slate-500">
                    Assigned Associate controls call routing and follow-up
                    ownership. Who sold the job is kept for attribution only,
                    and changing it later requires the secret code.
                  </p>
                  <AppointmentBookingDetailsFields
                    teamMembers={teamMembers}
                    serviceType={bookingAppointmentType}
                    labelClassName="flex flex-col gap-1"
                    fieldClassName="rounded-xl border border-slate-200 bg-white px-3 py-2"
                  />
                  <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-[11px] text-slate-600">
                    Range-only jobs stay out of exact revenue projections until
                    a final job total or exact quote is saved.
                  </div>
                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span>Appointment notes (optional)</span>
                    <textarea
                      name="notes"
                      rows={3}
                      placeholder="What did they say? Parking/gate notes? Items? Time constraints?"
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                    />
                  </label>
                </>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SubmitButton
                className="rounded-full bg-primary-600 px-4 py-2 font-semibold text-white shadow hover:bg-primary-700"
                pendingLabel="Booking..."
                disabled={isInPersonQuoteBooking && !canSubmitQuoteBooking}
              >
                Confirm booking (adds to calendar)
              </SubmitButton>
              <button
                type="button"
                className="rounded-full border border-slate-200 px-4 py-2 font-medium text-slate-600 hover:border-slate-300 hover:text-slate-800"
                onClick={() => {
                  setShowBookingForm(false);
                }}
              >
                Cancel
              </button>
              <span className="text-[11px] text-slate-500">
                Calendar sync runs via the outbox worker.
              </span>
              {quoteBookingBlockedMessage ? (
                <span className="text-[11px] font-medium text-rose-600">
                  {quoteBookingBlockedMessage}
                </span>
              ) : null}
              {!hasBookingPhone ? (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-[11px] font-medium text-amber-800">
                  Need&apos;s phone number
                </span>
              ) : null}
            </div>
          </form>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-5">
          <div className="space-y-4 lg:col-span-3">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 shadow-inner">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-800">
                  Properties
                </h4>
                {addingProperty ? null : (
                  <button
                    type="button"
                    className="rounded-full border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-primary-300 hover:text-primary-700"
                    onClick={() => {
                      setAddingProperty(true);
                      setEditingPropertyId(null);
                    }}
                  >
                    Add property
                  </button>
                )}
              </div>
              <div className="mt-3 space-y-3">
                {contactState.properties.map((property) => (
                  <div
                    key={property.id}
                    className="rounded-2xl border border-white/60 bg-white/90 p-4 shadow-sm shadow-slate-200/40"
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1 text-sm text-slate-600">
                        <p className="font-medium text-slate-800">
                          {property.addressLine1}
                          {property.addressLine2
                            ? `, ${property.addressLine2}`
                            : ""}
                        </p>
                        <p>
                          {property.city}, {property.state}{" "}
                          {property.postalCode}
                        </p>
                        <p className="text-xs text-slate-400">
                          Added {formatDateTime(property.createdAt)}
                        </p>
                      </div>
                      <div className="flex gap-2 text-xs">
                        <button
                          type="button"
                          className="rounded-full border border-slate-200 px-3 py-1.5 font-medium text-slate-600 hover:border-primary-300 hover:text-primary-700"
                          onClick={() => {
                            setEditingPropertyId((current) =>
                              current === property.id ? null : property.id,
                            );
                            setAddingProperty(false);
                          }}
                        >
                          {editingPropertyId === property.id ? "Close" : "Edit"}
                        </button>
                        <form action={deletePropertyAction}>
                          <input
                            type="hidden"
                            name="contactId"
                            value={contactState.id}
                          />
                          <input
                            type="hidden"
                            name="propertyId"
                            value={property.id}
                          />
                          <SubmitButton
                            className="rounded-full border border-rose-200 px-3 py-1.5 font-medium text-rose-600 hover:bg-rose-50"
                            pendingLabel="Removing..."
                          >
                            Delete
                          </SubmitButton>
                        </form>
                      </div>
                    </div>
                    {editingPropertyId === property.id ? (
                      <PropertyFormClient
                        save={updatePropertyAction}
                        className="mt-3 grid grid-cols-1 gap-3 text-xs text-slate-600 sm:grid-cols-2"
                        onSaved={() => setEditingPropertyId(null)}
                      >
                        <input
                          type="hidden"
                          name="contactId"
                          value={contactState.id}
                        />
                        <input
                          type="hidden"
                          name="propertyId"
                          value={property.id}
                        />
                        <label className="flex flex-col gap-1">
                          <span>Address line 1</span>
                          <input
                            name="addressLine1"
                            defaultValue={property.addressLine1}
                            required
                            className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span>Address line 2</span>
                          <input
                            name="addressLine2"
                            defaultValue={property.addressLine2 ?? ""}
                            className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span>City</span>
                          <input
                            name="city"
                            defaultValue={property.city}
                            required
                            className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                          />
                        </label>
                        <div className="grid grid-cols-2 gap-3">
                          <label className="flex flex-col gap-1">
                            <span>State</span>
                            <input
                              name="state"
                              defaultValue={property.state}
                              required
                              maxLength={2}
                              className="rounded-xl border border-slate-200 bg-white px-3 py-2 uppercase"
                            />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span>Postal code</span>
                            <input
                              name="postalCode"
                              defaultValue={property.postalCode}
                              required
                              className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                            />
                          </label>
                        </div>
                        <div className="flex gap-2 sm:col-span-2">
                          <SubmitButton
                            className="rounded-full bg-primary-600 px-4 py-2 font-semibold text-white shadow hover:bg-primary-700"
                            pendingLabel="Saving..."
                          >
                            Save property
                          </SubmitButton>
                          <button
                            type="button"
                            className="rounded-full border border-slate-200 px-4 py-2 font-medium text-slate-600 hover:border-slate-300 hover:text-slate-800"
                            onClick={() => setEditingPropertyId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      </PropertyFormClient>
                    ) : null}
                  </div>
                ))}
              </div>
              {addingProperty ? (
                <PropertyFormClient
                  save={addPropertyAction}
                  className="mt-4 grid grid-cols-1 gap-3 rounded-2xl border border-dashed border-slate-300 bg-white/70 p-4 text-xs text-slate-600 shadow-inner sm:grid-cols-2"
                  onSaved={() => setAddingProperty(false)}
                >
                  <input
                    type="hidden"
                    name="contactId"
                    value={contactState.id}
                  />
                  <label className="flex flex-col gap-1">
                    <span>Address line 1</span>
                    <input
                      name="addressLine1"
                      required
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span>Address line 2</span>
                    <input
                      name="addressLine2"
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span>City</span>
                    <input
                      name="city"
                      required
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="flex flex-col gap-1">
                      <span>State</span>
                      <input
                        name="state"
                        required
                        maxLength={2}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-2 uppercase"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span>Postal code</span>
                      <input
                        name="postalCode"
                        required
                        className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                      />
                    </label>
                  </div>
                  <div className="flex gap-2 sm:col-span-2">
                    <SubmitButton
                      className="rounded-full bg-primary-600 px-4 py-2 font-semibold text-white shadow hover:bg-primary-700"
                      pendingLabel="Saving..."
                    >
                      Save property
                    </SubmitButton>
                    <button
                      type="button"
                      className="rounded-full border border-slate-200 px-4 py-2 font-medium text-slate-600 hover:border-slate-300 hover:text-slate-800"
                      onClick={() => setAddingProperty(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </PropertyFormClient>
              ) : null}
            </div>
          </div>

          <div className="space-y-4 lg:col-span-2">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 shadow-inner">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-800">
                  Reminders{" "}
                  <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                    {contactState.remindersCount ??
                      contactState.reminders?.length ??
                      0}
                  </span>
                </h4>
                <button
                  type="button"
                  className="min-h-11 rounded-full border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-primary-300 hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                  onClick={() => {
                    setShowReminderForm((prev) => !prev);
                    setReminderError(null);
                    setReminderNotice(null);
                  }}
                >
                  {showReminderForm ? "Close" : "Add reminder"}
                </button>
              </div>

              <div className="mt-3 space-y-3">
                {sortedReminders.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 bg-white/60 px-3 py-2 text-xs text-slate-500">
                    No reminders yet. Use these for call-backs, no-response
                    follow-ups, and payment follow-ups.
                  </p>
                ) : (
                  sortedReminders.map((reminder) => (
                    <div
                      key={reminder.id}
                      className="rounded-2xl border border-slate-200 bg-white/70 px-4 py-3 text-xs text-slate-700 shadow-sm"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="space-y-1">
                          <p className="text-[11px] text-slate-500">
                            Due {formatDateTime(reminder.dueAt)}
                          </p>
                          <p className="text-sm font-semibold text-slate-800">
                            {reminder.title}
                          </p>
                          {reminder.notes ? (
                            <p className="whitespace-pre-wrap text-[11px] text-slate-600">
                              {reminder.notes}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap gap-2 sm:flex-col sm:items-end">
                          {!isSystemReminder(reminder) ? (
                            <button
                              type="button"
                              disabled={reminderEditSavingId === reminder.id}
                              className="min-h-11 rounded-full border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-70"
                              onClick={() => startEditReminder(reminder)}
                            >
                              Edit
                            </button>
                          ) : (
                            <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-500">
                              System task
                            </span>
                          )}
                          <button
                            type="button"
                            disabled={reminderCompletingId === reminder.id}
                            className="min-h-11 rounded-full border border-emerald-200 px-3 py-1.5 font-medium text-emerald-700 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-70"
                            onClick={() => void completeReminder(reminder.id)}
                          >
                            {reminderCompletingId === reminder.id
                              ? "Saving..."
                              : "Mark done"}
                          </button>
                        </div>
                      </div>

                      {reminderEditingId === reminder.id ? (
                        <form
                          className="mt-3 grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white/70 p-3 text-xs text-slate-600 sm:grid-cols-2"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void saveEditedReminder(reminder.id);
                          }}
                        >
                          <label className="flex flex-col gap-1">
                            <span>When</span>
                            <input
                              type="datetime-local"
                              value={reminderEditDueDraft}
                              onChange={(event) =>
                                setReminderEditDueDraft(event.target.value)
                              }
                              className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                              required
                            />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span>What</span>
                            <input
                              value={reminderEditTitleDraft}
                              onChange={(event) =>
                                setReminderEditTitleDraft(event.target.value)
                              }
                              maxLength={160}
                              className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                              required
                            />
                          </label>
                          <label className="flex flex-col gap-1 sm:col-span-2">
                            <span>Details (optional)</span>
                            <textarea
                              rows={2}
                              value={reminderEditNotesDraft}
                              onChange={(event) =>
                                setReminderEditNotesDraft(event.target.value)
                              }
                              maxLength={4000}
                              className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                            />
                          </label>
                          <div className="flex gap-2 sm:col-span-2">
                            <button
                              type="submit"
                              disabled={reminderEditSavingId === reminder.id}
                              className="rounded-full bg-primary-600 px-4 py-2 font-semibold text-white shadow hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-70"
                            >
                              {reminderEditSavingId === reminder.id
                                ? "Saving..."
                                : "Save changes"}
                            </button>
                            <button
                              type="button"
                              className="rounded-full border border-slate-200 px-4 py-2 font-medium text-slate-600 hover:border-slate-300 hover:text-slate-800"
                              onClick={() => {
                                setReminderEditingId(null);
                                setReminderError(null);
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : null}
                    </div>
                  ))
                )}
              </div>

              {reminderError ? (
                <p
                  className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
                  role="alert"
                >
                  {reminderError}
                </p>
              ) : null}
              {reminderNotice ? (
                <p
                  className="mt-3 text-xs font-semibold text-emerald-700"
                  role="status"
                >
                  {reminderNotice}
                </p>
              ) : null}

              {showReminderForm ? (
                <form
                  className="mt-4 grid grid-cols-1 gap-3 text-xs text-slate-600"
                  onSubmit={(event) => void submitReminder(event)}
                >
                  <label className="flex flex-col gap-1">
                    <span>When</span>
                    <input
                      type="datetime-local"
                      value={reminderDueDraft}
                      onChange={(event) =>
                        setReminderDueDraft(event.target.value)
                      }
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                      required
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span>What</span>
                    <input
                      value={reminderTitleDraft}
                      onChange={(event) =>
                        setReminderTitleDraft(event.target.value)
                      }
                      maxLength={160}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                      placeholder="Call back, follow up, payment, etc."
                      required
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span>Details (optional)</span>
                    <textarea
                      rows={2}
                      value={reminderNotesDraft}
                      onChange={(event) =>
                        setReminderNotesDraft(event.target.value)
                      }
                      maxLength={4000}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                      placeholder="Any context the salesperson should see in the SMS"
                    />
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={reminderSaving}
                      className="rounded-full bg-primary-600 px-4 py-2 font-semibold text-white shadow hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-70"
                    >
                      {reminderSaving ? "Saving..." : "Save reminder"}
                    </button>
                    <button
                      type="button"
                      className="rounded-full border border-slate-200 px-4 py-2 font-medium text-slate-600 hover:border-slate-300 hover:text-slate-800"
                      onClick={() => {
                        setShowReminderForm(false);
                        setReminderError(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : null}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 shadow-inner">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-800">Notes</h4>
                <button
                  type="button"
                  className="rounded-full border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-primary-300 hover:text-primary-700"
                  onClick={() => {
                    setShowNoteForm((prev) => !prev);
                    setNoteError(null);
                  }}
                >
                  {showNoteForm ? "Close" : "Add note"}
                </button>
              </div>
              <div className="mt-3 space-y-3">
                {sortedNotes.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 bg-white/60 px-3 py-2 text-xs text-slate-500">
                    No notes yet. Capture details from calls and follow-ups so
                    everyone stays aligned.
                  </p>
                ) : (
                  sortedNotes.map((note) => (
                    <NoteRow
                      key={note.id}
                      note={note}
                      deleting={noteDeletingId === note.id}
                      editing={noteEditingId === note.id}
                      saving={noteEditSavingId === note.id}
                      editDraft={noteEditingId === note.id ? noteEditDraft : ""}
                      onChangeDraft={setNoteEditDraft}
                      onDelete={(noteId) => void deleteNote(noteId)}
                      onStartEdit={() => startEditNote(note)}
                      onCancelEdit={() => {
                        setNoteEditingId(null);
                        setNoteEditDraft("");
                        setNoteError(null);
                      }}
                      onSaveEdit={() => void saveEditedNote(note.id)}
                    />
                  ))
                )}
              </div>
              {noteError ? (
                <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {noteError}
                </p>
              ) : null}
              {showNoteForm ? (
                <form
                  action="/api/team/contacts/notes"
                  method="post"
                  className="mt-4 grid grid-cols-1 gap-3 text-xs text-slate-600"
                  onSubmit={(event) => void submitNote(event)}
                >
                  <input
                    type="hidden"
                    name="contactId"
                    value={contactState.id}
                  />
                  <label className="flex flex-col gap-1">
                    <span>Note</span>
                    <textarea
                      name="body"
                      required
                      rows={3}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                      placeholder="What happened? Next steps?"
                      value={noteDraft}
                      onChange={(event) => setNoteDraft(event.target.value)}
                    />
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={noteSaving}
                      className="rounded-full bg-primary-600 px-4 py-2 font-semibold text-white shadow hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-70"
                    >
                      {noteSaving ? "Saving..." : "Add note"}
                    </button>
                    <button
                      type="button"
                      className="rounded-full border border-slate-200 px-4 py-2 font-medium text-slate-600 hover:border-slate-300 hover:text-slate-800"
                      onClick={() => {
                        setShowNoteForm(false);
                        setNoteError(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </li>
  );
}

function NoteRow({
  note,
  deleting,
  editing,
  saving,
  editDraft,
  onChangeDraft,
  onDelete,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
}: {
  note: ContactNoteSummary;
  deleting: boolean;
  editing: boolean;
  saving: boolean;
  editDraft: string;
  onChangeDraft: (value: string) => void;
  onDelete: (noteId: string) => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white/70 px-4 py-3 text-xs text-slate-700 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <p className="text-[11px] text-slate-500">
            Added {formatDateTime(note.createdAt)}
          </p>
          {editing ? (
            <textarea
              rows={3}
              value={editDraft}
              onChange={(event) => onChangeDraft(event.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800"
            />
          ) : (
            <p className="whitespace-pre-wrap text-sm font-semibold text-slate-800">
              {note.body}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2 sm:flex-col sm:items-end sm:justify-start">
          {editing ? (
            <>
              <button
                type="button"
                disabled={saving}
                className="rounded-full bg-primary-600 px-3 py-1.5 font-medium text-white shadow hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-70"
                onClick={onSaveEdit}
              >
                {saving ? "Saving..." : "Save"}
              </button>
              <button
                type="button"
                className="rounded-full border border-slate-200 px-3 py-1.5 font-medium text-slate-600 hover:border-slate-300 hover:text-slate-800"
                onClick={onCancelEdit}
              >
                Cancel
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={deleting}
                className="rounded-full border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-70"
                onClick={onStartEdit}
              >
                Edit
              </button>
              <button
                type="button"
                disabled={deleting}
                className="rounded-full border border-rose-200 px-3 py-1.5 font-medium text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-70"
                onClick={() => onDelete(note.id)}
              >
                {deleting ? "Removing..." : "Delete"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function ContactsListClient({
  contacts,
  teamMembers,
  canPlaceCalls,
}: {
  contacts: ContactSummary[];
  teamMembers: Array<{ id: string; name: string }>;
  canPlaceCalls: boolean;
}) {
  return (
    <ul className="space-y-4">
      {contacts.map((contact) => (
        <ContactCard
          key={contact.id}
          contact={contact}
          teamMembers={teamMembers}
          canPlaceCalls={canPlaceCalls}
        />
      ))}
    </ul>
  );
}
