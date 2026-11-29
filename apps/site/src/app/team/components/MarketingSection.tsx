import { randomUUID } from "node:crypto";
import React from "react";
import { SubmitButton } from "@/components/SubmitButton";
import {
  hasTeamPermission,
  requireCurrentTeamPrincipal,
} from "@/lib/team-principal";
import { callAdminApiAs } from "../lib/api";
import { TEAM_TIME_ZONE } from "../lib/timezone";
import {
  applyGoogleAdsAnalystRecommendationAction,
  bulkApplyGoogleAdsAnalystRecommendationsAction,
  bulkUpdateGoogleAdsAnalystRecommendationsAction,
  runGoogleAdsAnalystAction,
  runGoogleAdsSyncAction,
  saveGoogleAdsAnalystSettingsAction,
  updateGoogleAdsAnalystRecommendationAction,
} from "../actions";
import {
  TEAM_CARD_PADDED,
  TEAM_SECTION_SUBTITLE,
  TEAM_SECTION_TITLE,
} from "./team-ui";
import { GoogleAdsRecommendationsPanel } from "./GoogleAdsRecommendationsPanel";

type GoogleAdsStatusPayload = {
  ok: true;
  configured: boolean;
  advertisingChangesDisabled: boolean;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastFailureDetail: string | null;
  lastFetchedAt: string | null;
  lastFetchedDate: string | null;
};

type GoogleAdsSummaryPayload = {
  ok: true;
  rangeDays: number;
  since: string;
  scope?: {
    campaignId: string | null;
    campaignName: string | null;
  };
  totals: {
    impressions: number;
    clicks: number;
    cost: string;
    conversions: string;
    conversionValue: string;
    days: number;
  };
  topCampaigns: Array<{
    campaignId: string;
    campaignName: string | null;
    clicks: number;
    cost: string;
    conversions: string;
  }>;
  topSearchTerms: Array<{
    searchTerm: string;
    campaignId: string;
    campaignName: string | null;
    impressions: number;
    clicks: number;
    cost: string;
    conversions: string;
  }>;
  diagnostics?: {
    conversionActionsTotal: number;
    callConversionActions: string[];
    bookingConversionActions: string[];
  };
};

type GoogleAdsAnalystPolicy = {
  enabled: boolean;
  autonomous: boolean;
  callWeight: number;
  bookingWeight: number;
  minSpendForNegatives: number;
  minClicksForNegatives: number;
};

type GoogleAdsAnalystReport = {
  id: string;
  rangeDays: number;
  since: string;
  until: string;
  callWeight: string;
  bookingWeight: string;
  report: {
    summary: string;
    top_actions: string[];
    negatives_to_review: string[];
    pause_candidates_to_review: string[];
    notes: string;
  };
  createdAt: string;
};

type GoogleAdsAnalystStatusPayload = {
  ok: true;
  policy: GoogleAdsAnalystPolicy;
  health: {
    lastSuccessAt: string | null;
    lastFailureAt: string | null;
    lastFailureDetail: string | null;
  };
  latest: GoogleAdsAnalystReport | null;
};

type GoogleAdsAnalystRecommendationStatus =
  | "proposed"
  | "approved"
  | "ignored"
  | "applying"
  | "failed"
  | "reconciliation_required"
  | "applied";

type GoogleAdsAnalystRecommendation = {
  id: string;
  kind: string;
  status: GoogleAdsAnalystRecommendationStatus;
  version: string;
  payload: Record<string, unknown>;
  change: {
    action?: unknown;
    scope?: unknown;
    entity?: unknown;
    current?: unknown;
    currentEvidence?: unknown;
    proposed?: unknown;
  } | null;
  lastAction: {
    id: string;
    state:
      | "requested"
      | "dispatched"
      | "succeeded"
      | "failed"
      | "reconciliation_required";
    version: number;
    provider: string;
    providerOperationId: string | null;
    providerIdempotencySupported: boolean;
    term: string;
    matchType: string;
    requestedAt: string;
    dispatchedAt: string | null;
    completedAt: string | null;
    reconciliationRequiredAt: string | null;
    providerStatus: number | null;
    failureCode: string | null;
    failureDetail: string | null;
  } | null;
  decidedAt: string | null;
  appliedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type GoogleAdsAnalystRecommendationsPayload = {
  ok: true;
  reportId: string | null;
  items: GoogleAdsAnalystRecommendation[];
};

type GoogleAdsAnalystReportListPayload = {
  ok: true;
  items: Array<{
    id: string;
    rangeDays: number;
    since: string;
    until: string;
    callWeight: string;
    bookingWeight: string;
    createdBy: string | null;
    createdByName: string | null;
    createdAt: string;
  }>;
};

type GoogleAdsAnalystRecommendationEventsPayload = {
  ok: true;
  reportId: string | null;
  recommendationId: string | null;
  items: Array<{
    id: string;
    reportId: string;
    recommendationId: string;
    kind: string;
    fromStatus: string | null;
    toStatus: string;
    note: string | null;
    actorMemberId: string | null;
    actorName: string | null;
    actorSource: string;
    createdAt: string;
  }>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readString(
  value: Record<string, unknown>,
  key: string,
): string | null {
  const candidate = value[key];
  return typeof candidate === "string" ? candidate : null;
}

function readStringArray(
  value: Record<string, unknown>,
  key: string,
): string[] | null {
  const candidate = value[key];
  if (!Array.isArray(candidate)) return null;
  const strings: string[] = [];
  for (const item of candidate) {
    if (typeof item !== "string") return null;
    strings.push(item);
  }
  return strings;
}

function parseAnalystReportDetail(
  value: unknown,
): GoogleAdsAnalystReport | null {
  if (!isRecord(value) || value["ok"] !== true) return null;
  const report = value["report"];
  if (!isRecord(report)) return null;
  const reportContent = report["report"];
  if (!isRecord(reportContent)) return null;

  const id = readString(report, "id");
  const rangeDays = report["rangeDays"];
  const since = readString(report, "since");
  const until = readString(report, "until");
  const callWeight = readString(report, "callWeight");
  const bookingWeight = readString(report, "bookingWeight");
  const createdAt = readString(report, "createdAt");
  const summary = readString(reportContent, "summary");
  const topActions = readStringArray(reportContent, "top_actions");
  const negatives = readStringArray(reportContent, "negatives_to_review");
  const pauseCandidates = readStringArray(
    reportContent,
    "pause_candidates_to_review",
  );
  const notes = readString(reportContent, "notes");

  if (
    id === null ||
    typeof rangeDays !== "number" ||
    !Number.isFinite(rangeDays) ||
    since === null ||
    until === null ||
    callWeight === null ||
    bookingWeight === null ||
    createdAt === null ||
    summary === null ||
    topActions === null ||
    negatives === null ||
    pauseCandidates === null ||
    notes === null
  ) {
    return null;
  }

  return {
    id,
    rangeDays,
    since,
    until,
    callWeight,
    bookingWeight,
    report: {
      summary,
      top_actions: topActions,
      negatives_to_review: negatives,
      pause_candidates_to_review: pauseCandidates,
      notes,
    },
    createdAt,
  };
}

function fmtDate(iso: string | null): string {
  if (!iso) return "\u2014";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "\u2014";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TEAM_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  }).format(d);
}

function fmtNumber(value: number): string {
  return new Intl.NumberFormat("en-US").format(value);
}

function fmtMoney(value: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "$0.00";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(n);
}

function parseNumeric(value: string): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function fmtPercent(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0%";
  return new Intl.NumberFormat("en-US", {
    style: "percent",
    maximumFractionDigits: 0,
  }).format(value);
}

function fmtAvgCpc(cost: string, clicks: number): string {
  const clickCount = Number.isFinite(clicks) ? clicks : 0;
  if (clickCount <= 0) return "$0.00";
  const cpc = parseNumeric(cost) / clickCount;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cpc);
}

function hasActiveFailure(input: {
  lastFailureAt: string | null;
  lastSuccessAt: string | null;
}): boolean {
  if (!input.lastFailureAt) return false;
  if (!input.lastSuccessAt) return true;
  const failureAt = new Date(input.lastFailureAt).getTime();
  const successAt = new Date(input.lastSuccessAt).getTime();
  if (Number.isNaN(failureAt) || Number.isNaN(successAt)) return true;
  return failureAt >= successAt;
}

function normalizeWeight(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}

export async function MarketingSection(props: {
  reportId?: string;
  campaignId?: string;
}): Promise<React.ReactElement> {
  const principal = await requireCurrentTeamPrincipal();
  let status: GoogleAdsStatusPayload | null = null;
  let summary: GoogleAdsSummaryPayload | null = null;
  let analyst: GoogleAdsAnalystStatusPayload | null = null;
  let reports: GoogleAdsAnalystReportListPayload | null = null;
  let recs: GoogleAdsAnalystRecommendationsPayload | null = null;
  let events: GoogleAdsAnalystRecommendationEventsPayload | null = null;
  let selectedReport: GoogleAdsAnalystStatusPayload["latest"] | null = null;
  let error: string | null = null;

  try {
    const selectedCampaignIdRaw =
      typeof props.campaignId === "string" ? props.campaignId.trim() : "";
    const summaryPath =
      selectedCampaignIdRaw.length > 0
        ? `/api/admin/google/ads/summary?rangeDays=7&campaignId=${encodeURIComponent(selectedCampaignIdRaw)}`
        : "/api/admin/google/ads/summary?rangeDays=7";

    const [statusRes, summaryRes, analystRes, reportsRes] = await Promise.all([
      callAdminApiAs(principal, "/api/admin/google/ads/status"),
      callAdminApiAs(principal, summaryPath),
      callAdminApiAs(principal, "/api/admin/google/ads/analyst/status"),
      callAdminApiAs(
        principal,
        "/api/admin/google/ads/analyst/reports?limit=30",
      ),
    ]);

    if (statusRes.ok) {
      status = (await statusRes.json()) as GoogleAdsStatusPayload;
    } else {
      error = `Google Ads status unavailable (HTTP ${statusRes.status})`;
    }

    if (summaryRes.ok) {
      summary = (await summaryRes.json()) as GoogleAdsSummaryPayload;
    }

    if (analystRes.ok) {
      analyst = (await analystRes.json()) as GoogleAdsAnalystStatusPayload;
    }

    if (reportsRes.ok) {
      reports = (await reportsRes.json()) as GoogleAdsAnalystReportListPayload;
    }

    const selectedReportIdRaw =
      typeof props.reportId === "string" ? props.reportId.trim() : "";
    const selectedReportId =
      selectedReportIdRaw.length > 0
        ? selectedReportIdRaw
        : (analyst?.latest?.id ?? reports?.items?.[0]?.id ?? null);

    if (selectedReportId) {
      selectedReport =
        analyst?.latest?.id === selectedReportId ? analyst.latest : null;
      if (!selectedReport) {
        const reportDetailRes = await callAdminApiAs(
          principal,
          `/api/admin/google/ads/analyst/reports/${encodeURIComponent(selectedReportId)}`,
        );
        if (reportDetailRes.ok) {
          const detail: unknown = await reportDetailRes
            .json()
            .catch(() => null);
          selectedReport = parseAnalystReportDetail(detail);
        }
      }

      const [recsRes, eventsRes] = await Promise.all([
        callAdminApiAs(
          principal,
          `/api/admin/google/ads/analyst/recommendations?reportId=${encodeURIComponent(selectedReportId)}`,
        ),
        callAdminApiAs(
          principal,
          `/api/admin/google/ads/analyst/recommendations/events?reportId=${encodeURIComponent(selectedReportId)}`,
        ),
      ]);

      if (recsRes.ok) {
        recs = (await recsRes.json()) as GoogleAdsAnalystRecommendationsPayload;
      }
      if (eventsRes.ok) {
        events =
          (await eventsRes.json()) as GoogleAdsAnalystRecommendationEventsPayload;
      }
    } else {
      recs = { ok: true, reportId: null, items: [] };
      events = { ok: true, reportId: null, recommendationId: null, items: [] };
    }
  } catch {
    error = "Google Ads status unavailable.";
  }

  const configured = status?.configured ?? false;
  const lastSyncAt = status?.lastFetchedAt ?? status?.lastSuccessAt ?? null;

  const adsFailure =
    status &&
    hasActiveFailure({
      lastFailureAt: status.lastFailureAt,
      lastSuccessAt: status.lastSuccessAt,
    });

  const analystFailure =
    analyst?.health &&
    hasActiveFailure({
      lastFailureAt: analyst.health.lastFailureAt,
      lastSuccessAt: analyst.health.lastSuccessAt,
    });

  const policy = analyst?.policy ?? null;
  const callWeight = normalizeWeight(policy?.callWeight ?? NaN, 0.7);
  const bookingWeight = normalizeWeight(policy?.bookingWeight ?? NaN, 0.3);
  const weightSum = callWeight + bookingWeight;
  const safeCallWeight = weightSum > 0 ? callWeight / weightSum : 0.7;
  const safeBookingWeight = weightSum > 0 ? bookingWeight / weightSum : 0.3;

  const scopedCampaignId = summary?.scope?.campaignId ?? null;
  const scopedCampaignName = summary?.scope?.campaignName ?? null;
  const scopedClicks = summary?.totals?.clicks ?? 0;
  const dataSufficiency =
    scopedClicks >= 50 ? "green" : scopedClicks >= 15 ? "yellow" : "red";
  const dataSufficiencyLabel =
    dataSufficiency === "green"
      ? "green (50+ clicks)"
      : dataSufficiency === "yellow"
        ? "yellow (15–49 clicks)"
        : "red (<15 clicks)";

  const callConversionActions =
    summary?.diagnostics?.callConversionActions ?? [];
  const bookingConversionActions =
    summary?.diagnostics?.bookingConversionActions ?? [];

  const recommendations = recs?.items ?? [];
  const recommendationRequestNonce = randomUUID();
  const advertisingChangesDisabledMessage =
    status === null
      ? "Advertising safety status is unavailable. Apply controls are disabled until the status can be verified."
      : status.advertisingChangesDisabled
        ? "Advertising emergency stop is on. Review remains available, but all provider apply controls are disabled server-side."
        : !status.configured
          ? "Google Ads is not configured. Review remains available, but provider apply controls are disabled."
          : null;
  const canReviewRecommendations = hasTeamPermission(
    principal,
    "marketing.write",
  );
  const canApplyRecommendations = hasTeamPermission(
    principal,
    "marketing.apply",
  );
  const selectedReportId = recs?.reportId ?? null;
  const reportHistory = reports?.items ?? [];
  const changeLog = events?.items ?? [];
  const activeReport = selectedReport ?? analyst?.latest ?? null;

  return (
    <section className="space-y-4">
      <header className={TEAM_CARD_PADDED}>
        <h2 className={TEAM_SECTION_TITLE}>Google Ads</h2>
        <p className={TEAM_SECTION_SUBTITLE}>
          Google Ads sync and AI analysis. Default behavior is safe: the CRM
          never auto-applies changes to Google Ads. You can optionally enable
          auto-run to refresh reports on a schedule.
        </p>
      </header>

      <div className={TEAM_CARD_PADDED}>
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white/70 p-4 shadow-sm shadow-slate-200/40">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  Google Ads sync
                </div>
                <div className="mt-1 text-sm text-slate-600">
                  Last sync:{" "}
                  <span className="font-semibold">{fmtDate(lastSyncAt)}</span>
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Provider health:{" "}
                  {adsFailure ? (
                    <span className="font-semibold text-rose-700">
                      degraded
                    </span>
                  ) : status?.lastSuccessAt ? (
                    <span className="font-semibold text-emerald-700">
                      healthy
                    </span>
                  ) : (
                    <span className="font-semibold text-slate-600">
                      unknown
                    </span>
                  )}
                </div>
              </div>

              <form action={runGoogleAdsSyncAction}>
                <SubmitButton className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow hover:bg-slate-800">
                  Sync now
                </SubmitButton>
              </form>
            </div>

            {!configured ? (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                Google Ads API is not configured. Set `GOOGLE_ADS_*` env vars on
                both API + worker.
              </div>
            ) : null}

            {adsFailure && status?.lastFailureDetail ? (
              <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                <div className="font-semibold">Last error</div>
                <div className="mt-1 whitespace-pre-wrap break-words font-mono text-[11px] leading-snug">
                  {status.lastFailureDetail}
                </div>
              </div>
            ) : null}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white/70 p-4 shadow-sm shadow-slate-200/40">
            <div className="text-sm font-semibold text-slate-900">
              Last 7 days
            </div>
            <div className="mt-2 grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl border border-slate-200 bg-white/80 px-3 py-2">
                <div className="text-xs text-slate-500">Clicks</div>
                <div className="mt-1 font-semibold text-slate-900">
                  {fmtNumber(summary?.totals.clicks ?? 0)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white/80 px-3 py-2">
                <div className="text-xs text-slate-500">Cost</div>
                <div className="mt-1 font-semibold text-slate-900">
                  {fmtMoney(summary?.totals.cost ?? "0")}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white/80 px-3 py-2">
                <div className="text-xs text-slate-500">Conversions</div>
                <div className="mt-1 font-semibold text-slate-900">
                  {Number(summary?.totals.conversions ?? "0").toFixed(0)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white/80 px-3 py-2">
                <div className="text-xs text-slate-500">Impressions</div>
                <div className="mt-1 font-semibold text-slate-900">
                  {fmtNumber(summary?.totals.impressions ?? 0)}
                </div>
              </div>
            </div>

            <div className="mt-3 rounded-xl border border-slate-200 bg-white/80 px-3 py-2">
              <div className="text-xs font-semibold text-slate-700">
                Scope:{" "}
                <span className="font-semibold text-slate-900">
                  {scopedCampaignId
                    ? (scopedCampaignName ?? scopedCampaignId)
                    : "All campaigns"}
                </span>
              </div>

              {(summary?.topCampaigns?.length ?? 0) > 0 ? (
                <form
                  method="GET"
                  className="mt-2 flex w-full flex-col gap-2 sm:flex-row sm:items-center"
                >
                  <input type="hidden" name="tab" value="google-ads" />
                  {props.reportId ? (
                    <input
                      type="hidden"
                      name="gaReportId"
                      value={props.reportId}
                    />
                  ) : null}
                  <select
                    name="gaCampaignId"
                    defaultValue={scopedCampaignId ?? ""}
                    className="w-full min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-900"
                  >
                    <option value="">All campaigns</option>
                    {(summary?.topCampaigns ?? []).map((row) => (
                      <option key={row.campaignId} value={row.campaignId}>
                        {row.campaignName ?? row.campaignId}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="w-full whitespace-nowrap rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 shadow-sm hover:bg-slate-50 sm:w-auto"
                  >
                    Apply
                  </button>
                </form>
              ) : null}

              <div className="mt-2 grid grid-cols-1 gap-1 text-xs text-slate-600">
                <div>
                  Data sufficiency:{" "}
                  <span
                    className={
                      dataSufficiency === "green"
                        ? "font-semibold text-emerald-700"
                        : dataSufficiency === "yellow"
                          ? "font-semibold text-amber-700"
                          : "font-semibold text-rose-700"
                    }
                  >
                    {dataSufficiencyLabel}
                  </span>
                </div>
                <div>
                  Call conversions detected:{" "}
                  <span className="font-semibold text-slate-900">
                    {callConversionActions.length}
                  </span>
                </div>
                <div>
                  Booking conversions detected:{" "}
                  <span className="font-semibold text-slate-900">
                    {bookingConversionActions.length}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white/70 p-4 shadow-sm shadow-slate-200/40">
            <div className="text-sm font-semibold text-slate-900">
              Next steps
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">
              <li>After sync, review top search terms and add negatives.</li>
              <li>
                Pause high-cost / low-conversion terms and tighten locations.
              </li>
              <li>
                Request reviews after completed jobs and review results weekly.
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white/70 p-4 shadow-sm shadow-slate-200/40">
            <div className="flex flex-col items-start justify-between gap-4 sm:flex-row">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900">
                  AI Marketing Analyst
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Calls are weighted higher than bookings (
                  {Math.round(safeCallWeight * 100)}% /{" "}
                  {Math.round(safeBookingWeight * 100)}%). Auto-run is off by
                  default.
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Last successful report:{" "}
                  <span className="font-semibold text-slate-900">
                    {fmtDate(analyst?.latest?.createdAt ?? null)}
                  </span>
                </div>
                {activeReport ? (
                  <div className="mt-1 text-xs text-slate-500">
                    Viewing:{" "}
                    <span className="font-semibold text-slate-900">
                      {fmtDate(activeReport.createdAt)}
                    </span>
                    {activeReport.id !== (analyst?.latest?.id ?? "") ? (
                      <span className="ml-2 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                        archived report
                      </span>
                    ) : null}
                  </div>
                ) : null}

                {reportHistory.length > 0 ? (
                  <form
                    method="GET"
                    className="mt-3 flex flex-wrap items-center gap-2"
                  >
                    <input type="hidden" name="tab" value="google-ads" />
                    {scopedCampaignId ? (
                      <input
                        type="hidden"
                        name="gaCampaignId"
                        value={scopedCampaignId}
                      />
                    ) : null}
                    <label className="text-xs font-semibold text-slate-700">
                      Report{" "}
                      <select
                        name="gaReportId"
                        defaultValue={selectedReportId ?? ""}
                        className="ml-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-900"
                      >
                        <option value="">Latest</option>
                        {reportHistory.slice(0, 30).map((item) => (
                          <option key={item.id} value={item.id}>
                            {fmtDate(item.createdAt)} - {item.rangeDays}d
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="submit"
                      className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 shadow-sm hover:bg-slate-50"
                    >
                      View
                    </button>
                  </form>
                ) : null}
              </div>

              <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
                <form action={runGoogleAdsAnalystAction}>
                  <SubmitButton className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow hover:bg-slate-800">
                    Generate report
                  </SubmitButton>
                </form>

                {policy ? (
                  <form action={saveGoogleAdsAnalystSettingsAction}>
                    <input
                      type="hidden"
                      name="autonomous"
                      value={policy.autonomous ? "false" : "true"}
                    />
                    <SubmitButton className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-900 shadow-sm hover:bg-slate-50">
                      {policy.autonomous
                        ? "Disable auto-run"
                        : "Enable auto-run"}
                    </SubmitButton>
                  </form>
                ) : null}
              </div>
            </div>

            {analystFailure && analyst?.health.lastFailureDetail ? (
              <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                <div className="font-semibold">Last error</div>
                <div className="mt-1 text-[11px] font-semibold text-rose-700">
                  Last attempt failed:{" "}
                  {fmtDate(analyst?.health.lastFailureAt ?? null)}
                </div>
                <div className="mt-1 whitespace-pre-wrap break-words font-mono text-[11px] leading-snug">
                  {analyst.health.lastFailureDetail}
                </div>
              </div>
            ) : null}

            {policy ? (
              <div className="mt-3 rounded-xl border border-slate-200 bg-white/80 px-3 py-2 text-xs text-slate-700">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="font-semibold text-slate-900">
                    Mode:{" "}
                    {policy.autonomous ? (
                      <span className="text-amber-700">auto-run</span>
                    ) : (
                      <span className="text-slate-700">manual</span>
                    )}
                  </span>
                  <span>
                    Negatives thresholds:{" "}
                    <span className="font-semibold text-slate-900">
                      {fmtMoney(String(policy.minSpendForNegatives))}+ spend
                      &amp; {policy.minClicksForNegatives}+ clicks
                    </span>
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  Manual mode: only runs when you click Generate report.
                  Auto-run: the worker runs the report daily (still no
                  auto-changes to ads).
                </div>
              </div>
            ) : null}

            {activeReport?.report ? (
              <div className="mt-3 space-y-3">
                <div className="rounded-xl border border-slate-200 bg-white/80 p-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Summary
                  </div>
                  <div className="mt-1 whitespace-pre-wrap text-sm text-slate-900">
                    {activeReport.report.summary}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white/80 p-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Top actions
                  </div>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-900">
                    {activeReport.report.top_actions.map((item, idx) => (
                      <li key={`${idx}:${item}`}>{item}</li>
                    ))}
                  </ul>
                </div>

                {(activeReport.report.negatives_to_review?.length ?? 0) > 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-white/80 p-3">
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Suggested negatives (review)
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {activeReport.report.negatives_to_review
                        .slice(0, 24)
                        .map((term) => (
                          <span
                            key={term}
                            className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700"
                          >
                            {term}
                          </span>
                        ))}
                    </div>
                  </div>
                ) : null}

                <GoogleAdsRecommendationsPanel
                  recommendations={recommendations}
                  requestNonce={recommendationRequestNonce}
                  canReview={canReviewRecommendations}
                  canApply={canApplyRecommendations}
                  advertisingChangesDisabled={
                    advertisingChangesDisabledMessage !== null
                  }
                  advertisingChangesDisabledMessage={
                    advertisingChangesDisabledMessage
                  }
                  updateAction={updateGoogleAdsAnalystRecommendationAction}
                  bulkUpdateAction={
                    bulkUpdateGoogleAdsAnalystRecommendationsAction
                  }
                  applyAction={applyGoogleAdsAnalystRecommendationAction}
                  bulkApplyAction={
                    bulkApplyGoogleAdsAnalystRecommendationsAction
                  }
                />

                <div className="rounded-xl border border-slate-200 bg-white/80 p-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Change log
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    Tracks review decisions, provider dispatch boundaries, and
                    confirmed or quarantined outcomes for this report.
                  </div>

                  {changeLog.length === 0 ? (
                    <div className="mt-2 text-sm text-slate-600">
                      No changes yet. Approve/ignore items above to create an
                      audit trail.
                    </div>
                  ) : (
                    <div className="mt-2 divide-y divide-slate-200/70">
                      {changeLog.slice(0, 50).map((evt) => (
                        <div key={evt.id} className="py-2 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="font-semibold text-slate-900">
                              {evt.kind} •{" "}
                              {evt.fromStatus ? `${evt.fromStatus} → ` : ""}
                              {evt.toStatus}
                            </div>
                            <div className="text-xs font-semibold text-slate-600">
                              {fmtDate(evt.createdAt)}
                            </div>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500">
                            {evt.actorName ?? "Unknown"} ({evt.actorSource})
                            {evt.note ? ` • ${evt.note}` : ""}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-3 text-sm text-slate-600">
                No reports yet. Click{" "}
                <span className="font-semibold">Generate report</span>.
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white/70 p-4 shadow-sm shadow-slate-200/40">
            <div className="text-sm font-semibold text-slate-900">
              Top search terms
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Sorted by conversions, then clicks (last 7 days).
            </div>

            <div className="mt-3 space-y-3 sm:hidden">
              {(summary?.topSearchTerms ?? []).slice(0, 12).map((row) => (
                <article
                  key={`${row.campaignId}:${row.searchTerm}`}
                  className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 text-sm shadow-sm"
                >
                  <div className="font-semibold text-slate-900">
                    {row.searchTerm}
                  </div>
                  <div
                    className="mt-1 text-xs text-slate-500"
                    title={row.campaignId}
                  >
                    {row.campaignName ?? row.campaignId}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-3 text-xs text-slate-600">
                    <div>
                      <span className="font-semibold text-slate-500">Impr</span>
                      <div className="mt-1 text-sm text-slate-900">
                        {fmtNumber(row.impressions)}
                      </div>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-500">
                        Clicks
                      </span>
                      <div className="mt-1 text-sm text-slate-900">
                        {fmtNumber(row.clicks)}
                      </div>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-500">
                        Avg CPC
                      </span>
                      <div className="mt-1 text-sm text-slate-900">
                        {fmtAvgCpc(row.cost, row.clicks)}
                      </div>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-500">Cost</span>
                      <div className="mt-1 text-sm text-slate-900">
                        {fmtMoney(row.cost)}
                      </div>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-500">Conv</span>
                      <div className="mt-1 text-sm text-slate-900">
                        {parseNumeric(row.conversions).toFixed(0)}
                      </div>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-500">
                        Conv rate
                      </span>
                      <div className="mt-1 text-sm text-slate-900">
                        {fmtPercent(
                          parseNumeric(row.conversions) /
                            Math.max(row.clicks, 1),
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              ))}
              {(!summary?.topSearchTerms ||
                summary.topSearchTerms.length === 0) && (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-5 text-sm text-slate-600">
                  No search term rows yet. Click Sync now.
                </div>
              )}
            </div>

            <div
              className="mt-3 hidden overflow-x-auto sm:block"
              role="region"
              aria-label="Google Ads account performance table"
              tabIndex={0}
            >
              <table className="min-w-[860px] text-left text-sm">
                <thead>
                  <tr className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="py-2 pr-4">Search term</th>
                    <th className="py-2 pr-4">Campaign</th>
                    <th className="py-2 pr-4 text-right">Impr</th>
                    <th className="py-2 pr-4 text-right">Clicks</th>
                    <th className="py-2 pr-4 text-right">Avg CPC</th>
                    <th className="py-2 pr-4 text-right">Cost</th>
                    <th className="py-2 pr-4 text-right">Conv</th>
                    <th className="py-2 pr-4 text-right">Conv rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70">
                  {(summary?.topSearchTerms ?? []).slice(0, 12).map((row) => (
                    <tr
                      key={`${row.campaignId}:${row.searchTerm}`}
                      className="align-top"
                    >
                      <td className="py-2 pr-4">
                        <div className="font-semibold text-slate-900">
                          {row.searchTerm}
                        </div>
                      </td>
                      <td className="py-2 pr-4">
                        <div
                          className="font-semibold text-slate-900"
                          title={row.campaignId}
                        >
                          {row.campaignName ?? row.campaignId}
                        </div>
                      </td>
                      <td className="py-2 pr-4 text-right font-semibold text-slate-900">
                        {fmtNumber(row.impressions)}
                      </td>
                      <td className="py-2 pr-4 text-right font-semibold text-slate-900">
                        {fmtNumber(row.clicks)}
                      </td>
                      <td className="py-2 pr-4 text-right font-semibold text-slate-900">
                        {fmtAvgCpc(row.cost, row.clicks)}
                      </td>
                      <td className="py-2 pr-4 text-right font-semibold text-slate-900">
                        {fmtMoney(row.cost)}
                      </td>
                      <td className="py-2 pr-4 text-right font-semibold text-slate-900">
                        {parseNumeric(row.conversions).toFixed(0)}
                      </td>
                      <td className="py-2 pr-4 text-right font-semibold text-slate-900">
                        {fmtPercent(
                          parseNumeric(row.conversions) /
                            Math.max(row.clicks, 1),
                        )}
                      </td>
                    </tr>
                  ))}
                  {(!summary?.topSearchTerms ||
                    summary.topSearchTerms.length === 0) && (
                    <tr>
                      <td className="py-3 text-sm text-slate-600" colSpan={8}>
                        No search term rows yet. Click Sync now.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="mt-4 border-t border-slate-200/70 pt-4">
              <div className="text-sm font-semibold text-slate-900">
                Top campaigns
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Sorted by conversions (last 7 days).
              </div>

              <div className="mt-3 space-y-3 sm:hidden">
                {(summary?.topCampaigns ?? []).slice(0, 10).map((row) => (
                  <article
                    key={row.campaignId}
                    className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 text-sm shadow-sm"
                  >
                    <div className="font-semibold text-slate-900">
                      {row.campaignName ?? row.campaignId}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {row.campaignId}
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-3 text-xs text-slate-600">
                      <div>
                        <span className="font-semibold text-slate-500">
                          Conv
                        </span>
                        <div className="mt-1 text-sm text-slate-900">
                          {Number(row.conversions).toFixed(0)}
                        </div>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-500">
                          Cost
                        </span>
                        <div className="mt-1 text-sm text-slate-900">
                          {fmtMoney(row.cost)}
                        </div>
                      </div>
                    </div>
                  </article>
                ))}
                {(!summary?.topCampaigns ||
                  summary.topCampaigns.length === 0) && (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-5 text-sm text-slate-600">
                    No campaign rows yet. Click Sync now.
                  </div>
                )}
              </div>

              <div
                className="mt-3 hidden overflow-x-auto sm:block"
                role="region"
                aria-label="Google Ads campaign performance table"
                tabIndex={0}
              >
                <table className="min-w-full text-left text-sm">
                  <thead>
                    <tr className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      <th className="py-2 pr-4">Campaign</th>
                      <th className="py-2 pr-4 text-right">Conv</th>
                      <th className="py-2 pr-4 text-right">Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70">
                    {(summary?.topCampaigns ?? []).slice(0, 10).map((row) => (
                      <tr key={row.campaignId} className="align-top">
                        <td className="py-2 pr-4">
                          <div className="font-semibold text-slate-900">
                            {row.campaignName ?? row.campaignId}
                          </div>
                          <div className="text-xs text-slate-500">
                            {row.campaignId}
                          </div>
                        </td>
                        <td className="py-2 pr-4 text-right font-semibold text-slate-900">
                          {Number(row.conversions).toFixed(0)}
                        </td>
                        <td className="py-2 pr-4 text-right font-semibold text-slate-900">
                          {fmtMoney(row.cost)}
                        </td>
                      </tr>
                    ))}
                    {(!summary?.topCampaigns ||
                      summary.topCampaigns.length === 0) && (
                      <tr>
                        <td className="py-3 text-sm text-slate-600" colSpan={3}>
                          No campaign rows yet. Click Sync now.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        {error ? (
          <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {error}
          </div>
        ) : null}
      </div>
    </section>
  );
}
