import { NextResponse, type NextRequest } from "next/server";
import { and, asc, eq, gt, ne } from "drizzle-orm";
import { z } from "zod";
import { appointments, contacts, getDb } from "@/db";
import { requirePermission, resolvePermissionContext } from "@/lib/permissions";
import { getAppointmentPaymentSummaryMap } from "@/lib/payment-ledger";
import { isPaymentLedgerSchemaAvailable } from "@/lib/payment-schema";

export const dynamic = "force-dynamic";
const Query = z.object({ after: z.string().uuid().optional() }).strict();
const headers = { "Cache-Control": "private, no-store" };

// Keyset pagination includes paid jobs in the scan so a payment recorded during
// pagination cannot shift the next page and silently skip an outstanding job.
export async function GET(request: NextRequest) {
  const denied = await requirePermission(
    request,
    ["payments.read", "payments.manage", "payments.collect"],
    { mode: "all" },
  );
  if (denied) return denied;
  const actor = await resolvePermissionContext(request);
  if (
    !actor.authenticated ||
    actor.role !== "owner" ||
    actor.source === "service"
  ) {
    return NextResponse.json(
      { message: "Owner access required." },
      { status: 403, headers },
    );
  }
  const query = Query.safeParse(
    Object.fromEntries(request.nextUrl.searchParams),
  );
  if (!query.success)
    return NextResponse.json(
      { message: "Invalid page." },
      { status: 422, headers },
    );
  if (!(await isPaymentLedgerSchemaAvailable())) {
    return NextResponse.json(
      { message: "The payment ledger is temporarily unavailable." },
      { status: 503, headers },
    );
  }
  const rows = await getDb()
    .select({
      id: appointments.id,
      version: appointments.updatedAt,
      startAt: appointments.startAt,
      finalTotalCents: appointments.finalTotalCents,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
    })
    .from(appointments)
    .innerJoin(contacts, eq(contacts.id, appointments.contactId))
    .where(
      and(
        eq(appointments.status, "completed"),
        ne(appointments.type, "in_person_quote"),
        gt(appointments.finalTotalCents, 0),
        query.data.after ? gt(appointments.id, query.data.after) : undefined,
      ),
    )
    .orderBy(asc(appointments.id))
    .limit(101);
  const page = rows.slice(0, 100);
  const summaries = await getAppointmentPaymentSummaryMap(
    page.map((row) => row.id),
    new Map(page.map((row) => [row.id, row.finalTotalCents])),
  );
  const records = page.flatMap((row) => {
    const summary = summaries.get(row.id);
    if (!summary || (summary.balanceCents ?? 0) <= 0) return [];
    return [
      {
        id: row.id,
        name: `${row.firstName} ${row.lastName ?? ""}`.trim(),
        startAt: row.startAt?.toISOString() ?? null,
        version: row.version.toISOString(),
        balanceCents: summary.balanceCents!,
        blocked:
          summary.status === "needs_review" || summary.activeAttemptId !== null,
      },
    ];
  });
  return NextResponse.json(
    { records, nextAfter: rows.length > 100 ? page.at(-1)!.id : null },
    { headers },
  );
}
