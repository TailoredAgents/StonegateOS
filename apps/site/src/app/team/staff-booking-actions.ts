"use server";

import { revalidatePath } from "next/cache";
import {
  hasTeamPermission,
  requireCurrentTeamPrincipal,
} from "@/lib/team-principal";
import { callAdminApiAs } from "./lib/api";
import { parseAppointmentBookingFormData } from "./lib/booking-details";
import { readScheduleWarning } from "./lib/schedule-warning";

export type StaffBookingResult =
  | {
      ok: true;
      appointmentId: string;
      startAt: string;
      warning?: string;
      confirmationStatus?: "queued" | "not_requested" | "needs_attention";
    }
  | { ok: false; error: string; uncertain?: boolean };

/** Attribution comes from the verified session, never from form fields. */
export async function bookStaffAppointment(
  form: FormData,
): Promise<StaffBookingResult> {
  let sent = false;
  try {
    const principal = await requireCurrentTeamPrincipal();
    if (!hasTeamPermission(principal, "bookings.manage"))
      return {
        ok: false,
        error: "You do not have permission to book appointments.",
      };
    const get = (key: string) => {
      const value = form.get(key);
      return typeof value === "string" ? value.trim() : "";
    };
    const contactId = get("contactId");
    const startAt = get("startAt");
    const key = get("requestKey");
    if (!contactId || !startAt)
      return { ok: false, error: "Choose a customer, date, and time." };
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{15,199}$/.test(key))
      return { ok: false, error: "Reload the booking form before saving." };
    const propertyId = get("propertyId");
    if (
      !propertyId &&
      (!get("addressLine1") ||
        !get("city") ||
        !get("state") ||
        !get("postalCode"))
    ) {
      return {
        ok: false,
        error: "Choose a saved address or complete the new address.",
      };
    }
    const quoteVisit = get("appointmentType") === "in_person_quote";
    // Preserve established lead-source attribution supplied by a quote handoff.
    // Ordinary manual bookings credit the signed-in staff member.
    if (!get("sourceType") || get("sourceType") === "team_member") {
      form.set("sourceType", "team_member");
      form.set("sourceTeamMemberId", principal.memberId);
    }
    const details = quoteVisit ? null : parseAppointmentBookingFormData(form);
    if (details && !details.ok) return { ok: false, error: details.error };
    const payload = {
      contactId,
      startAt,
      ...(get("confirmationMode")
        ? {
            confirmation: {
              mode: get("confirmationMode"),
              channel: get("confirmationChannel") || undefined,
              recipient: get("confirmationRecipient") || undefined,
              preview: get("confirmationPreview") || undefined,
            },
            threadId: get("threadId") || undefined,
          }
        : {}),
      ...(propertyId
        ? { propertyId }
        : {
            newAddress: {
              addressLine1: get("addressLine1"),
              addressLine2: get("addressLine2"),
              city: get("city"),
              state: get("state"),
              postalCode: get("postalCode"),
            },
          }),
      appointmentType: quoteVisit ? "in_person_quote" : "job",
      services: details?.ok ? [details.bookingDetails.serviceType] : [],
      ...(details?.ok
        ? {
            bookingDetails: details.bookingDetails,
            ...(details.quotedTotalCents !== null
              ? { quotedTotalCents: details.quotedTotalCents }
              : {}),
          }
        : {}),
      durationMinutes: Number(get("durationMinutes") || 60),
      travelBufferMinutes: Number(get("travelBufferMinutes") || 30),
      assignedAssociateMemberId: principal.memberId,
      soldByMemberId: principal.memberId,
      notes: get("notes"),
      source: get("instantQuoteId") ? "team_instant_quote" : "staff_booking",
      ...(get("instantQuoteId")
        ? { instantQuoteId: get("instantQuoteId") }
        : {}),
    };
    sent = true;
    const response = await callAdminApiAs(
      principal,
      "/api/admin/booking/book",
      {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify(payload),
      },
    );
    const data = (await response.json().catch(() => null)) as {
      appointmentId?: string;
      startAt?: string;
      error?: string;
      message?: string;
      retryable?: boolean;
      code?: string;
      scheduleWarning?: unknown;
      confirmationStatus?: "queued" | "not_requested" | "needs_attention";
    } | null;
    if (!response.ok)
      return {
        ok: false,
        error:
          data?.message ?? data?.error ?? "Unable to save the appointment.",
        uncertain:
          response.status >= 500 ||
          data?.retryable === true ||
          data?.code === "conflict",
      };
    if (!data?.appointmentId || !data.startAt)
      return {
        ok: false,
        uncertain: true,
        error:
          "The booking response was interrupted. Check this booking again to recover its result.",
      };
    revalidatePath("/team");
    revalidatePath("/mobile");
    return {
      ok: true,
      appointmentId: data.appointmentId,
      startAt: data.startAt,
      confirmationStatus: data.confirmationStatus,
      warning: readScheduleWarning(data.scheduleWarning) ?? undefined,
    };
  } catch {
    return {
      ok: false,
      uncertain: sent,
      error: sent
        ? "The connection was interrupted. Check this booking again before making another appointment."
        : "Unable to verify your session. Your booking entries are still here.",
    };
  }
}
