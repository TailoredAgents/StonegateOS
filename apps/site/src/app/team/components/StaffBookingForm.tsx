"use client";
import type { CustomerWorkspace } from "../lib/customer-workspace";

import React from "react";
import {
  staffBookingConfirmationText,
  staffBookingAddress,
  staffBookingPrice,
} from "@myst-os/sdk";
import Link from "next/link";
import type { Route } from "next";
import { formatCalendarDayKey } from "../lib/calendar-time";
import { mobileBookingHref } from "../../mobile/lib/booking-presentation";
import { formatPropertyAddress } from "@/lib/property-address";
import {
  bookStaffAppointment,
  type StaffBookingResult,
} from "../staff-booking-actions";
import type { InstantQuoteHandoff } from "../lib/instant-quote-handoff";
import { StaffBookingDetailsFields } from "./StaffBookingDetailsFields";
import { teamButtonClass } from "./team-ui";

type Property = {
  id: string;
  addressLine1: string;
  addressLine2?: string | null;
  city: string;
  state: string;
  postalCode: string;
};
type Values = Record<string, string>;
type Success = Extract<StaffBookingResult, { ok: true }>;
type Draft = {
  values: Values;
  attempt?: { key: string; values: Values };
  receipt?: Success;
};
const memory = new Map<string, Draft>();
const field =
  "mt-1 w-full min-w-0 rounded-lg border border-[color:var(--team-border,#334155)] bg-[color:var(--team-input,#0f172a)] px-3 py-2 text-base text-[color:var(--team-text,#f1f5f9)]";

function save(key: string, draft: Draft) {
  memory.set(key, draft);
  while (memory.size > 100) memory.delete(memory.keys().next().value!);
  try {
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    /* Memory still protects entries in this tab. */
  }
}
function read(key: string): Draft | undefined {
  try {
    const data = JSON.parse(
      sessionStorage.getItem(key) ?? "null",
    ) as Draft | null;
    if (
      data &&
      data.values &&
      Object.values(data.values).every((v) => typeof v === "string")
    )
      return data;
  } catch {
    /* A damaged or unavailable storage entry is not a booking. */
  }
  return memory.get(key);
}
function initialValues(
  properties: Property[],
  handoff?: InstantQuoteHandoff | null,
): Values {
  const q = handoff?.bookingPrefill;
  return {
    appointmentType: "job",
    confirmationMode: "send",
    serviceType: "junk_removal",
    priceInputMode: q ? "range" : "pending",
    loadSize: q?.loadSize.kind ?? "",
    customLoads: q?.loadSize.customLoads?.toString() ?? "",
    propertyId:
      q?.propertyId ??
      (properties.length === 1
        ? properties[0]!.id
        : properties.length
          ? "choose"
          : ""),
    durationMinutes: "60",
    travelBufferMinutes: "30",
    state: "GA",
    sourceType: q?.source?.type ?? "team_member",
    sourceReferralName: q?.source?.referralName ?? "",
    priceRangeMin: q ? (q.priceRangeMinCents / 100).toString() : "",
    priceRangeMax: q ? (q.priceRangeMaxCents / 100).toString() : "",
    notes: q?.notes ?? "",
  };
}

export function StaffBookingForm(props: {
  employeeId: string;
  contactId: string;
  properties: Property[];
  threadId?: string | null;
  handoff?: InstantQuoteHandoff | null;
  mobile?: boolean;
  onBooked?: (result: Success) => void;
  onReschedule?: (id: string) => void;
}) {
  // A separate component key prevents any fields or in-flight result crossing customers.
  const scope = `staff-booking:v1:${props.employeeId}:${props.contactId}:${props.threadId ?? "contact"}:${props.handoff?.instantQuoteId ?? "manual"}`;
  return <ScopedBookingForm key={scope} {...props} scope={scope} />;
}
function ScopedBookingForm({
  employeeId,
  contactId,
  threadId,
  properties,
  handoff,
  mobile = false,
  onBooked,
  onReschedule,
  scope,
}: React.ComponentProps<typeof StaffBookingForm> & { scope: string }) {
  const formRef = React.useRef<HTMLFormElement>(null);
  const [recipient, setRecipient] = React.useState<{
    phone: string | null;
    email: string | null;
  } | null>(null);
  const [recipientError, setRecipientError] = React.useState(false);
  React.useEffect(() => {
    const controller = new AbortController();
    fetch(
      `/api/team/contacts/workspace?contactId=${encodeURIComponent(contactId)}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const data = (await response.json()) as CustomerWorkspace | null;
        if (!response.ok || !data?.ok || data.contact?.id !== contactId)
          throw new Error();
        setRecipient({
          phone: data.contact.phoneE164 || data.contact.phone || null,
          email: data.contact.email || null,
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setRecipientError(true);
      });
    return () => controller.abort();
  }, [contactId]);

  const draftRef = React.useRef<Draft>({
    values: initialValues(properties, handoff),
  });
  const [ready, setReady] = React.useState(false);
  const [draft, setDraft] = React.useState(draftRef.current);
  const [pending, setPending] = React.useState(false);
  const busy = React.useRef(false);
  const mounted = React.useRef(true);
  const [error, setError] = React.useState<string | null>(null);
  const [generation, setGeneration] = React.useState(0);
  const [propertyId, setPropertyId] = React.useState(
    draft.values["propertyId"] ?? "",
  );
  const update = React.useCallback(
    (next: Draft) => {
      draftRef.current = next;
      save(scope, next);
      if (mounted.current) setDraft(next);
    },
    [scope],
  );
  React.useEffect(() => {
    mounted.current = true;
    const stored = read(scope);
    if (stored) {
      draftRef.current = stored;
      setDraft(stored);
      setPropertyId(stored.values["propertyId"] ?? "");
    }
    setReady(true);
    return () => {
      mounted.current = false;
    };
  }, [scope]);
  const capture = React.useCallback(() => {
    if (
      !formRef.current ||
      busy.current ||
      draftRef.current.attempt ||
      draftRef.current.receipt
    )
      return;
    const values = { ...draftRef.current.values };
    new FormData(formRef.current).forEach((value, key) => {
      if (typeof value === "string") values[key] = value;
    });
    update({ values });
  }, [update]);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    if (!draftRef.current.attempt) {
      if (!formRef.current?.reportValidity()) return;
      const values: Values = {};
      new FormData(formRef.current).forEach((value, key) => {
        if (typeof value === "string") values[key] = value;
      });
      if (values["propertyId"] === "choose") {
        setError("Choose the address for this appointment.");
        return;
      }
      update({
        values: { ...draftRef.current.values, ...values },
        attempt: { key: `staff-booking:${crypto.randomUUID()}`, values },
      });
    }
    const attempt = draftRef.current.attempt!;
    busy.current = true;
    setPending(true);
    setError(null);
    const data = new FormData();
    for (const [key, value] of Object.entries(attempt.values))
      data.set(key, value);
    data.set("requestKey", attempt.key);
    let result: StaffBookingResult;
    try {
      result = await bookStaffAppointment(data);
    } catch {
      result = {
        ok: false,
        uncertain: true,
        error:
          "Connection interrupted. Check this booking again to recover its result.",
      };
    }
    busy.current = false;
    if (result.ok) {
      update({ values: initialValues(properties, handoff), receipt: result });
      if (mounted.current) onBooked?.(result);
    } else {
      if (!result.uncertain) update({ values: draftRef.current.values });
      if (mounted.current) setError(result.error);
    }
    if (mounted.current) setPending(false);
  }
  if (!ready) return <p role="status">Loading booking…</p>;
  const receipt = draft.receipt;
  const jobHref = receipt
    ? mobile
      ? mobileBookingHref(
          "calendar",
          formatCalendarDayKey(new Date(receipt.startAt)),
          receipt.appointmentId,
        )
      : `/team/calendar?calView=day&cal=${formatCalendarDayKey(new Date(receipt.startAt))}&eventId=db%3A${receipt.appointmentId}`
    : "";
  if (receipt)
    return (
      <div role="status" className="space-y-3 py-3 text-sm">
        <p className="font-semibold">
          Booked for{" "}
          {new Intl.DateTimeFormat("en-US", {
            timeZone: "America/New_York",
            dateStyle: "medium",
            timeStyle: "short",
          }).format(new Date(receipt.startAt))}
          .
        </p>
        {receipt.confirmationStatus ? (
          <p role="status">
            {receipt.confirmationStatus === "queued"
              ? "Booking saved. Confirmation queued for delivery; check the conversation for delivery status."
              : receipt.confirmationStatus === "not_requested"
                ? "Booking saved without sending a confirmation."
                : "Booking saved. Confirmation needs attention; open the conversation before retrying."}
          </p>
        ) : null}
        {receipt.warning ? (
          <p className="rounded-lg bg-amber-50 p-3 text-amber-900">
            {receipt.warning}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Link
            className={teamButtonClass("secondary", "sm")}
            href={jobHref as Route}
          >
            View job
          </Link>
          {onReschedule ? (
            <button
              type="button"
              className={teamButtonClass("secondary", "sm")}
              onClick={() => onReschedule(receipt.appointmentId)}
            >
              Reschedule
            </button>
          ) : null}
          {!handoff ? (
            <button
              type="button"
              className={teamButtonClass("secondary", "sm")}
              onClick={() => {
                const values = initialValues(properties, null);
                update({ values });
                setPropertyId(values["propertyId"] ?? "");
                setGeneration((n) => n + 1);
              }}
            >
              Book another appointment
            </button>
          ) : null}
        </div>
      </div>
    );
  const sendConfirmation = draft.values["confirmationMode"] !== "none";
  const confirmationChannel =
    draft.values["confirmationChannel"] || (recipient?.phone ? "sms" : "email");
  const confirmationRecipient =
    confirmationChannel === "sms" ? recipient?.phone : recipient?.email;
  const previewProperty = properties.find((p) => p.id === propertyId) ?? {
    addressLine1: draft.values["addressLine1"] ?? "",
    addressLine2: draft.values["addressLine2"],
    city: draft.values["city"] ?? "",
    state: draft.values["state"] ?? "",
    postalCode: draft.values["postalCode"] ?? "",
  };
  const cents = (key: string) =>
    draft.values[key]?.trim() && Number.isFinite(Number(draft.values[key]))
      ? Math.round(Number(draft.values[key]) * 100)
      : null;
  const confirmationPreview =
    staffBookingConfirmationText({
      localStartAt: draft.values["startAt"] ?? "",
      address: staffBookingAddress(previewProperty),
      estimateVisit: draft.values["appointmentType"] === "in_person_quote",
      price: staffBookingPrice(
        draft.values["priceInputMode"] ?? "pending",
        cents("quotedTotal"),
        cents("priceRangeMin"),
        cents("priceRangeMax"),
      ),
    }) ?? "";
  const locked = pending || Boolean(draft.attempt);
  const quotePropertyMissing = Boolean(
    handoff && !properties.some((p) => p.id === handoff.propertyId),
  );
  return (
    <form
      ref={formRef}
      key={generation}
      onSubmit={(event) => {
        void submit(event);
      }}
      onChange={capture}
      data-staff-booking
      data-booking-busy={locked ? "true" : "false"}
      className="space-y-3 text-sm text-[color:var(--team-text,#f1f5f9)]"
    >
      <fieldset
        disabled={locked || quotePropertyMissing}
        className="min-w-0 space-y-3"
      >
        <input type="hidden" name="contactId" value={contactId} />
        {threadId ? (
          <input type="hidden" name="threadId" value={threadId} />
        ) : null}
        {handoff && !draft.receipt ? (
          <input
            type="hidden"
            name="instantQuoteId"
            value={handoff.instantQuoteId}
          />
        ) : null}
        {handoff ? (
          <p>Quote details are filled in. Review them before booking.</p>
        ) : null}
        {quotePropertyMissing ? (
          <p role="alert">
            The quote’s address is unavailable. Reopen the quote before booking.
          </p>
        ) : null}
        <label className="block font-medium">
          Address
          <select
            name="propertyId"
            value={propertyId}
            disabled={Boolean(handoff)}
            onChange={(e) => {
              setPropertyId(e.target.value);
            }}
            className={field}
          >
            <option value="choose" disabled>
              Choose an address
            </option>
            {properties.map((property) => (
              <option key={property.id} value={property.id}>
                {formatPropertyAddress(property)}
              </option>
            ))}
            <option value="">Add a new address</option>
          </select>
        </label>
        {handoff ? (
          <input type="hidden" name="propertyId" value={handoff.propertyId} />
        ) : null}
        <fieldset
          hidden={propertyId !== ""}
          disabled={propertyId !== ""}
          className="space-y-2 rounded-lg border border-[color:var(--team-border,#334155)] p-3"
        >
          <legend>New address</legend>
          {[
            ["addressLine1", "Street"],
            ["addressLine2", "Unit / building"],
            ["city", "City"],
            ["state", "State"],
            ["postalCode", "ZIP"],
          ].map(([name, label]) => (
            <label key={name} className="block">
              {label}
              <input
                name={name}
                defaultValue={draft.values[name!] ?? ""}
                required={name !== "addressLine2" && propertyId === ""}
                maxLength={
                  name === "state" ? 2 : name === "postalCode" ? 10 : 300
                }
                inputMode={name === "postalCode" ? "numeric" : "text"}
                className={field}
              />
            </label>
          ))}
        </fieldset>
        <label className="block font-medium">
          Arrival starts{" "}
          <span className="font-normal text-[color:var(--team-text-muted,#a8b6c9)]">
            (Eastern)
          </span>
          <input
            name="startAt"
            type="datetime-local"
            required
            step={300}
            defaultValue={draft.values["startAt"] ?? ""}
            className={field}
          />
        </label>
        <p className="text-xs text-[color:var(--team-text-muted)]">
          Customer arrival window: 30 minutes. Job length and travel buffer are
          under Scheduling options.
        </p>
        <StaffBookingDetailsFields
          sourceTeamMemberId={employeeId}
          values={draft.values}
          onFieldsChange={capture}
        />
        <label className="block">
          Work details / crew notes{" "}
          <textarea
            name="notes"
            rows={3}
            defaultValue={draft.values["notes"] ?? ""}
            placeholder="Items, access instructions, or crew notes"
            className={field}
          />
        </label>
        <details>
          <summary className="cursor-pointer py-2 font-medium">
            Scheduling options
          </summary>
          <div className="grid grid-cols-2 gap-3">
            <label>
              Job length (minutes)
              <input
                type="number"
                name="durationMinutes"
                min={15}
                max={480}
                step={5}
                defaultValue={draft.values["durationMinutes"] ?? "60"}
                className={field}
              />
            </label>
            <label>
              Travel buffer (minutes)
              <input
                type="number"
                name="travelBufferMinutes"
                min={0}
                max={360}
                step={5}
                defaultValue={draft.values["travelBufferMinutes"] ?? "30"}
                className={field}
              />
            </label>
          </div>
        </details>
        <section
          className="space-y-2 rounded-lg border border-[color:var(--team-border)] p-3"
          aria-label="Booking confirmation"
        >
          <label className="block">
            Customer confirmation
            <select
              name="confirmationMode"
              defaultValue={draft.values["confirmationMode"] ?? "send"}
              className={field}
            >
              <option value="send">Send booking confirmation</option>
              <option value="none">Book without sending</option>
            </select>
          </label>
          {sendConfirmation ? (
            <>
              <label className="block">
                Send by
                <select
                  name="confirmationChannel"
                  value={confirmationChannel}
                  onChange={(event) =>
                    update({
                      values: {
                        ...draftRef.current.values,
                        confirmationChannel: event.target.value,
                      },
                    })
                  }
                  className={field}
                >
                  {recipient?.phone ? (
                    <option value="sms">SMS · {recipient.phone}</option>
                  ) : null}
                  {recipient?.email ? (
                    <option value="email">Email · {recipient.email}</option>
                  ) : null}
                </select>
              </label>
              <input
                type="hidden"
                name="confirmationRecipient"
                value={confirmationRecipient ?? ""}
              />
              <input
                type="hidden"
                name="confirmationPreview"
                value={confirmationPreview}
              />
              {!confirmationRecipient ? (
                <p role="status">
                  {recipientError
                    ? "Recipient could not load. Reopen this form, or choose Book without sending."
                    : recipient
                      ? "Add a phone number or email to send a confirmation, or choose Book without sending."
                      : "Loading confirmation recipient…"}
                </p>
              ) : (
                <p
                  className="whitespace-pre-wrap text-sm"
                  data-confirmation-preview
                >
                  {confirmationPreview ||
                    "Choose a date and time to preview the confirmation."}
                </p>
              )}
            </>
          ) : (
            <p className="text-sm">
              The job will be saved without an initial customer confirmation.
            </p>
          )}
        </section>
      </fieldset>
      {error ? (
        <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-900">
          {error}
        </p>
      ) : null}
      {draft.attempt && !pending ? (
        <p role="status">
          Your entries are protected while we recover the booking result.
        </p>
      ) : null}
      <button
        type="submit"
        disabled={
          pending ||
          quotePropertyMissing ||
          (!draft.attempt &&
            sendConfirmation &&
            (!confirmationRecipient || !confirmationPreview))
        }
        className={teamButtonClass("primary", "md") + " w-full"}
      >
        {pending
          ? "Saving…"
          : draft.attempt
            ? "Check this booking again"
            : sendConfirmation
              ? "Book and send confirmation"
              : "Book without sending"}
      </button>
    </form>
  );
}
