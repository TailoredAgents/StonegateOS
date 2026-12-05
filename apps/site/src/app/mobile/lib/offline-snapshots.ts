import { formatDayKey } from "../../team/lib/timezone";
import {
  mobileServiceCategory,
  type MobilePartnerAffiliation,
} from "./booking-presentation";
import type { OfflineAppointmentSnapshot } from "./offline-media";

export type MobileSnapshotInput = Omit<
  OfflineAppointmentSnapshot,
  "key" | "employeeId" | "savedAt" | "expiresAt"
> & { mediaKnownEmpty?: boolean };
export type OfflineCalendarEvent = {
  id: string;
  title: string;
  source: string;
  start: string;
  end: string;
  appointmentId?: string;
  appointmentType?: string | null;
  status?: string | null;
  contactName?: string | null;
  address?: string | null;
  quotedScopeText?: string | null;
  serviceCategoryLabel?: string | null;
  bookingDetails?: { serviceType?: string | null } | null;
  partnerAffiliation?: MobilePartnerAffiliation | null;
  mediaSummary?: OfflineAppointmentSnapshot["mediaSummary"];
  paymentSummary?: OfflineAppointmentSnapshot["paymentSummary"];
};

export function mobileOfflineSnapshots(
  events: OfflineCalendarEvent[],
  dayKey: string,
  canCaptureMedia: boolean,
): MobileSnapshotInput[] {
  return events
    .filter(
      (event) =>
        event.source === "db" &&
        Number.isFinite(Date.parse(event.start)) &&
        formatDayKey(new Date(event.start)) === dayKey &&
        !["canceled", "cancelled"].includes(
          (event.status ?? "").trim().toLowerCase(),
        ) &&
        !["in_person_quote", "in_person_estimate"].includes(
          (event.appointmentType ?? "").trim().toLowerCase(),
        ),
    )
    .map((event) => ({
      appointmentId:
        event.appointmentId ??
        (event.id.startsWith("db:") ? event.id.slice(3) : ""),
      contactName: event.contactName ?? event.title,
      serviceCategoryLabel: mobileServiceCategory(event),
      partnerAffiliation: event.partnerAffiliation ?? null,
      address: event.address ?? null,
      start: event.start,
      end: event.end,
      dayKey,
      status: event.status ?? null,
      canCaptureMedia,
      quotedScopeText: event.quotedScopeText ?? null,
      mediaSummary: event.mediaSummary ?? {
        readyCount: 0,
        pendingCount: 0,
        coverMediaId: null,
        needsScope: false,
      },
      mediaKnownEmpty: Boolean(
        event.mediaSummary &&
          event.mediaSummary.readyCount === 0 &&
          event.mediaSummary.pendingCount === 0,
      ),
      paymentSummary: event.paymentSummary ?? null,
    }))
    .filter((event) => Boolean(event.appointmentId));
}
