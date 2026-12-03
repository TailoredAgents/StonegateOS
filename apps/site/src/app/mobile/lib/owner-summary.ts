import { formatDayKey, TEAM_TIME_ZONE } from "../../team/lib/timezone";
import { callAdminApiForCurrentSession } from "../../team/lib/api";

type CalendarEvent = {
  id: string;
  title: string;
  source: "db" | "google";
  start: string;
  appointmentId?: string;
  appointmentType?: string | null;
  contactName?: string | null;
  address?: string | null;
  status?: string | null;
  quotedTotalCents?: number | null;
  finalTotalCents?: number | null;
};

type CalendarFeedResponse = {
  appointments?: CalendarEvent[];
  externalEvents?: CalendarEvent[];
};

type RevenueSummaryResponse = {
  ok?: boolean;
  currency?: string | null;
  paymentLedger?: {
    paymentsCollectedCents?: number;
    paidTowardJobsCents?: number;
    tipsCollectedCents?: number;
    outstandingBalanceCents?: number;
    refundedCents?: number;
    needsReviewCents?: number;
    needsReviewCount?: number;
  } | null;
  windows?: {
    weekToDate?: {
      totalCents?: number;
      count?: number;
      startsAt?: string;
      jobs?: unknown[];
    };
    monthToDate?: { totalCents?: number; count?: number };
    last30Days?: { totalCents?: number; count?: number };
    yearToDate?: { totalCents?: number; count?: number };
    allTime?: { totalCents?: number; count?: number };
  };
};

type ThreadsResponse = {
  pagination?: { total: number };
  queueCounts?: { needsReply: number };
  threads?: Array<{
    id: string;
    subject: string | null;
    lastMessagePreview: string | null;
    lastMessageAt: string | null;
    contact: {
      name: string;
      phone: string | null;
      email: string | null;
    } | null;
  }>;
};

type SystemHealthResponse = {
  ok?: boolean;
  blockers?: Array<{ id: string; title: string; detail: string }>;
  warnings?: Array<{ id: string; title: string; detail: string }>;
  providers?: Array<{
    provider: string;
    status: "healthy" | "degraded" | "unknown";
    lastFailureDetail: string | null;
    enabled?: boolean;
    lastSuccessAt?: string | null;
    lastFailureAt?: string | null;
  }>;
};

export type MobileOwnerSummary = {
  generatedAt: string;
  todayKey: string;
  collectedTodayCents: number;
  collectedTodayCount: number;
  collectedWeekCents: number;
  collectedWeekCount: number;
  collectedMonthCents: number;
  collectedMonthCount: number;
  collectedLast30DaysCents: number;
  collectedLast30DaysCount: number;
  collectedYearCents: number;
  collectedYearCount: number;
  collectedLifetimeCents: number;
  collectedLifetimeCount: number;
  projectedTodayCents: number;
  bookedJobsToday: number;
  openInboxLeads: number;
  paymentLedger: {
    paymentsCollectedCents: number;
    paidTowardJobsCents: number;
    tipsCollectedCents: number;
    outstandingBalanceCents: number;
    refundedCents: number;
    needsReviewCents: number;
    needsReviewCount: number;
  } | null;
  health: {
    blockers: number;
    warnings: number;
    providers: Array<{
      provider: string;
      status: "healthy" | "degraded" | "unknown";
      detail: string | null;
      enabled?: boolean;
      lastSuccessAt?: string | null;
      lastFailureAt?: string | null;
    }>;
  };
  nextAppointments: Array<{
    id: string;
    title: string;
    time: string;
    contactName: string | null;
    address: string | null;
    status: string | null;
    projectedCents: number;
  }>;
  inboxLeads: Array<{
    id: string;
    contactName: string;
    preview: string;
    lastMessageAt: string | null;
  }>;
  currentPayout: MobileCommissionSummary | null;
  payoutRuns: MobilePayoutRun[];
};

export type MobileCommissionSummary = {
  timezone: string;
  periodStart: string;
  periodEnd: string;
  scheduledPayoutAt: string;
  cardTipsCents: number;
  totalsCents: {
    sales: number;
    marketing: number;
    crew: number;
    adjustments: number;
    total: number;
  };
};

export type MobilePayoutRun = {
  id: string;
  timezone: string;
  periodStart: string;
  periodEnd: string;
  scheduledPayoutAt: string;
  status: "draft" | "locked" | "paid";
  createdAt: string;
  lockedAt: string | null;
  paidAt: string | null;
  version: string;
  reportGeneratedAt: string | null;
  totalCents: number;
  reimbursementTotalCents: number;
  otherAdjustmentsTotalCents: number;
};

type CommissionSummaryResponse =
  | ({ ok: true } & MobileCommissionSummary)
  | { ok?: false };

type PayoutRunsResponse = {
  ok?: boolean;
  payoutRuns?: MobilePayoutRun[];
};

async function readJson<T>(path: string): Promise<T | null> {
  const response = await callAdminApiForCurrentSession(path, { method: "GET" });
  if (!response.ok) return null;
  return (await response.json().catch(() => null)) as T | null;
}

function parseDayKey(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return new Date();
  return new Date(
    Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      12,
      0,
      0,
      0,
    ),
  );
}

function normalizeCents(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : 0;
}

function normalizeCentsOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function projectedEventCents(event: CalendarEvent): number {
  if (event.source !== "db") return 0;
  const status = (event.status ?? "").trim().toLowerCase();
  if (status === "canceled" || status === "cancelled" || status === "no_show")
    return 0;
  const type = (event.appointmentType ?? "").trim().toLowerCase();
  if (type === "in_person_quote" || type === "in_person_estimate") return 0;
  return (
    normalizeCentsOrNull(event.finalTotalCents) ??
    normalizeCentsOrNull(event.quotedTotalCents) ??
    0
  );
}

export async function loadMobileOwnerSummary(): Promise<MobileOwnerSummary> {
  const todayKey = formatDayKey(new Date());
  const start = parseDayKey(todayKey);
  start.setUTCHours(0, 0, 0, 0);
  const end = new Date(start.getTime());
  end.setUTCDate(end.getUTCDate() + 2);

  const [revenue, calendar, inbox, health, commissionSummary, payoutRuns] =
    await Promise.all([
      readJson<RevenueSummaryResponse>("/api/revenue/summary"),
      readJson<CalendarFeedResponse>(
        `/api/admin/calendar/feed?start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`,
      ),
      readJson<ThreadsResponse>(
        "/api/admin/inbox/threads?scope=customers&queue=needs_reply&limit=10",
      ),
      readJson<SystemHealthResponse>("/api/admin/system/health"),
      readJson<CommissionSummaryResponse>("/api/admin/commissions/summary"),
      readJson<PayoutRunsResponse>(
        "/api/admin/commissions/payout-runs?limit=5",
      ),
    ]);

  const todayEvents = [
    ...(calendar?.appointments ?? []),
    ...(calendar?.externalEvents ?? []),
  ]
    .filter((event) => formatDayKey(new Date(event.start)) === todayKey)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const bookedEvents = todayEvents.filter((event) => {
    if (event.source !== "db") return false;
    const status = (event.status ?? "").trim().toLowerCase();
    return (
      status !== "canceled" && status !== "cancelled" && status !== "no_show"
    );
  });
  const projectedTodayCents = bookedEvents.reduce(
    (sum, event) => sum + projectedEventCents(event),
    0,
  );
  const completedTodayEvents = todayEvents.filter((event) => {
    if (event.source !== "db") return false;
    const status = (event.status ?? "").trim().toLowerCase();
    return (
      status === "completed" &&
      normalizeCentsOrNull(event.finalTotalCents) !== null
    );
  });
  const collectedTodayCents = completedTodayEvents.reduce(
    (sum, event) => sum + (normalizeCentsOrNull(event.finalTotalCents) ?? 0),
    0,
  );
  const currentPayout = commissionSummary?.ok ? commissionSummary : null;

  return {
    generatedAt: new Date().toISOString(),
    todayKey,
    collectedTodayCents,
    collectedTodayCount: completedTodayEvents.length,
    collectedWeekCents: normalizeCents(
      revenue?.windows?.weekToDate?.totalCents,
    ),
    collectedWeekCount:
      typeof revenue?.windows?.weekToDate?.count === "number"
        ? revenue.windows.weekToDate.count
        : 0,
    collectedMonthCents: normalizeCents(
      revenue?.windows?.monthToDate?.totalCents,
    ),
    collectedMonthCount:
      typeof revenue?.windows?.monthToDate?.count === "number"
        ? revenue.windows.monthToDate.count
        : 0,
    collectedLast30DaysCents: normalizeCents(
      revenue?.windows?.last30Days?.totalCents,
    ),
    collectedLast30DaysCount:
      typeof revenue?.windows?.last30Days?.count === "number"
        ? revenue.windows.last30Days.count
        : 0,
    collectedYearCents: normalizeCents(
      revenue?.windows?.yearToDate?.totalCents,
    ),
    collectedYearCount:
      typeof revenue?.windows?.yearToDate?.count === "number"
        ? revenue.windows.yearToDate.count
        : 0,
    collectedLifetimeCents: normalizeCents(
      revenue?.windows?.allTime?.totalCents,
    ),
    collectedLifetimeCount:
      typeof revenue?.windows?.allTime?.count === "number"
        ? revenue.windows.allTime.count
        : 0,
    projectedTodayCents,
    bookedJobsToday: bookedEvents.length,
    openInboxLeads:
      inbox?.queueCounts?.needsReply ?? inbox?.pagination?.total ?? 0,
    paymentLedger: revenue?.paymentLedger
      ? {
          paymentsCollectedCents: normalizeCents(
            revenue.paymentLedger.paymentsCollectedCents,
          ),
          paidTowardJobsCents: normalizeCents(
            revenue.paymentLedger.paidTowardJobsCents,
          ),
          tipsCollectedCents: normalizeCents(
            revenue.paymentLedger.tipsCollectedCents,
          ),
          outstandingBalanceCents: normalizeCents(
            revenue.paymentLedger.outstandingBalanceCents,
          ),
          refundedCents: normalizeCents(revenue.paymentLedger.refundedCents),
          needsReviewCents: normalizeCents(
            revenue.paymentLedger.needsReviewCents,
          ),
          needsReviewCount:
            typeof revenue.paymentLedger.needsReviewCount === "number"
              ? revenue.paymentLedger.needsReviewCount
              : 0,
        }
      : null,
    health: {
      blockers: health?.blockers?.length ?? 0,
      warnings: Math.max(
        health?.warnings?.length ?? 0,
        health?.providers?.filter(
          (provider) =>
            provider.status === "degraded" && provider.enabled !== false,
        ).length ?? 0,
      ),
      providers: (health?.providers ?? []).map((provider) => ({
        provider: provider.provider,
        status: provider.status,
        detail: provider.lastFailureDetail ?? null,
        enabled: provider.enabled,
        lastSuccessAt: provider.lastSuccessAt,
        lastFailureAt: provider.lastFailureAt,
      })),
    },
    nextAppointments: bookedEvents.slice(0, 5).map((event) => ({
      id: event.appointmentId ?? event.id,
      title: event.title,
      time: new Intl.DateTimeFormat("en-US", {
        timeZone: TEAM_TIME_ZONE,
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(event.start)),
      contactName: event.contactName ?? null,
      address: event.address ?? null,
      status: event.status ?? null,
      projectedCents: projectedEventCents(event),
    })),
    inboxLeads: (inbox?.threads ?? []).slice(0, 4).map((thread) => ({
      id: thread.id,
      contactName: thread.contact?.name ?? "Unknown lead",
      preview: thread.lastMessagePreview ?? thread.subject ?? "No preview",
      lastMessageAt: thread.lastMessageAt ?? null,
    })),
    currentPayout,
    payoutRuns: payoutRuns?.payoutRuns ?? [],
  };
}
