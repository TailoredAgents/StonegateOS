import { type NextRequest, NextResponse } from "next/server";
import { requireTeamPrincipal } from "@/app/api/team/auth";
import { callAdminApiAs } from "@/app/team/lib/api";
import { formatDayKey } from "@/app/team/lib/timezone";
import { getCalendarUtcRange } from "@/app/team/lib/calendar-time";
import { hasTeamPermission } from "@/lib/team-principal";
import {
  mobileOfflineSnapshots,
  type OfflineCalendarEvent,
} from "@/app/mobile/lib/offline-snapshots";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<Response> {
  const auth = await requireTeamPrincipal(request, {
    permissions: "appointments.read",
    returnJson: true,
  });
  if (!auth.ok) return auth.response;
  const dayKey = formatDayKey(new Date());
  const { start, end } = getCalendarUtcRange(dayKey, "day")!;
  const params = new URLSearchParams({
    start: start.toISOString(),
    end: end.toISOString(),
  });
  try {
    const response = await callAdminApiAs(
      auth.principal,
      `/api/admin/calendar/feed?${params}`,
    );
    const payload = response.ok
      ? ((await response.json()) as {
          ok?: boolean;
          appointments?: OfflineCalendarEvent[];
          externalEvents?: unknown[];
        })
      : null;
    if (
      !payload ||
      payload.ok === false ||
      !Array.isArray(payload.appointments) ||
      !Array.isArray(payload.externalEvents)
    )
      throw new Error("calendar_unavailable");
    return NextResponse.json(
      {
        employeeId: auth.principal.memberId,
        dayKey,
        snapshots: mobileOfflineSnapshots(
          payload.appointments,
          dayKey,
          hasTeamPermission(auth.principal, "appointment_media.capture"),
        ),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    // Failed reads must never clear the last usable offline day.
    return NextResponse.json(
      { error: "offline_snapshot_unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
