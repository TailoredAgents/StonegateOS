import type { Metadata, Route } from "next";
import Link from "next/link";
import {
  CalendarDays,
  CalendarPlus2,
  Check,
  Clock3,
  FileText,
  History,
  MessageSquare,
  ReceiptText,
} from "lucide-react";
import { callPartnerApi } from "@/app/partners/lib/api";
import { getPartnerPortalContext } from "@/app/partners/lib/portal-context";
import {
  loadPartnerPortalResource,
  portalLoadErrorMessage,
} from "../../lib/portal-load";
import {
  parsePortalOverview,
  parsePortalJobs,
  parsePortalNotifications,
} from "../../lib/portal-read-models";
import { PartnerHomeSection } from "../../components/PartnerHomeSection";
import {
  PartnerPageHeader,
  PartnerPanel,
  PartnerStatusBadge,
  partnerPrimaryButtonClass,
} from "@/app/partners/components/PartnerPortalUi";
import { PartnerNotificationList } from "@/app/partners/components/PartnerNotificationList";
import { PartnerAccessHelp } from "@/app/partners/components/PartnerAccessHelp";
import { PartnerPageRefresh } from "@/app/partners/components/PartnerPageRefresh";

export const metadata: Metadata = { title: "Home" };

function arrival(
  start: string | null | undefined,
  end: string | null | undefined,
  timezone = "America/New_York",
) {
  if (!start || !end) return "Waiting for Stonegate to confirm";
  const from = new Date(start),
    to = new Date(end);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()))
    return "Time to be confirmed";
  return `${new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric" }).format(from)} · ${new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(from)}–${new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(to)}`;
}

export default async function PartnersHomePage() {
  const context = await getPartnerPortalContext();
  if (context.status !== "authenticated" || !context.availability.reads)
    return null;
  const [overviewResult, recentResult, updatesResult] = await Promise.all([
    loadPartnerPortalResource(
      () => callPartnerApi("/api/portal/v2/overview"),
      parsePortalOverview,
    ),
    context.capabilities.jobs
      ? loadPartnerPortalResource(
          () => callPartnerApi("/api/portal/v2/jobs?limit=5"),
          parsePortalJobs,
        )
      : null,
    loadPartnerPortalResource(
      () => callPartnerApi("/api/portal/v2/notifications?state=unread&limit=5"),
      parsePortalNotifications,
    ),
  ]);
  const overview = overviewResult.status === "ok" ? overviewResult.value : null;
  const recent = recentResult?.status === "ok" ? recentResult.value : null;
  const updates = updatesResult.status === "ok" ? updatesResult.value : null;
  const overviewError =
    overviewResult.status === "error"
      ? portalLoadErrorMessage(
          overviewResult,
          "Your next job, saved request, and invoice summary could not be refreshed. Try again.",
        )
      : null;
  const next = overview?.nextJob;
  const saved = overview?.savedRequest;
  const hasSummary =
    context.capabilities.jobs ||
    Boolean(saved && context.capabilities.schedule) ||
    Boolean(
      overview?.outstandingBalances?.some((balance) => balance.amountMinor > 0),
    ) ||
    overviewError !== null;
  return (
    <div className="space-y-6">
      <PartnerPageRefresh resourceKey={context.accountId} />
      <PartnerPageHeader
        title="Home"
        description={context.accountLabel}
        actions={
          context.capabilities.schedule ? (
            <Link href="/partners/book" className={partnerPrimaryButtonClass}>
              <CalendarPlus2 className="h-4 w-4" aria-hidden="true" />
              Request service
            </Link>
          ) : undefined
        }
      />
      <div
        className={`grid min-w-0 gap-6 ${hasSummary ? "xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]" : ""}`}
      >
        <div className="min-w-0" hidden={!hasSummary}>
          <PartnerHomeSection
            key={`overview:${context.accountId}`}
            title="Job and account summary"
            error={overviewError}
          >
            {context.capabilities.jobs ? (
              <section aria-labelledby="next-job-heading">
                <h2
                  id="next-job-heading"
                  className="mb-3 flex items-center gap-2.5 text-sm font-semibold tracking-wide text-slate-900"
                >
                  <CalendarDays
                    className="h-4 w-4 shrink-0 text-slate-500"
                    aria-hidden="true"
                  />
                  Your next job
                </h2>
                <PartnerPanel>
                  {next ? (
                    <Link
                      href={`/partners/bookings/${next.id}` as Route}
                      className="group flex flex-col justify-between gap-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-4 sm:flex-row sm:items-center sm:gap-6"
                    >
                      <div className="min-w-0">
                        <h3 className="break-words text-xl font-semibold tracking-tight text-slate-950">
                          {next.locationName || "Stonegate service"}
                        </h3>
                        <p className="mt-2 flex items-start gap-2 text-sm leading-6 text-slate-600">
                          <Clock3
                            className="mt-1 h-4 w-4 shrink-0 text-slate-400"
                            aria-hidden="true"
                          />
                          <span className="min-w-0 text-sm">
                            {arrival(next.startAt, next.endAt, next.timezone)}
                          </span>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 sm:shrink-0 sm:flex-col sm:items-end">
                        <PartnerStatusBadge status={next.status} />
                        <span className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-800 underline-offset-4 group-hover:underline">
                          Open job →
                        </span>
                      </div>
                    </Link>
                  ) : (
                    <p className="text-sm leading-6 text-slate-600">
                      {overview
                        ? "No confirmed upcoming job. Requests awaiting confirmation are listed in My jobs."
                        : "Your next job could not be loaded."}
                    </p>
                  )}
                </PartnerPanel>
              </section>
            ) : null}
            {saved && context.capabilities.schedule ? (
              <PartnerPanel>
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center sm:gap-6">
                  <div className="flex min-w-0 items-start gap-3">
                    <FileText
                      className="mt-0.5 h-4 w-4 shrink-0 text-slate-500"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-slate-950">
                        Continue your saved request
                      </h2>
                      <p className="mt-1 text-sm text-slate-600">
                        {saved.locationName ||
                          "Your unfinished service request"}
                      </p>
                    </div>
                  </div>
                  <Link
                    href={`/partners/book?draftId=${saved.id}` as Route}
                    className="inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-primary-800 underline-offset-4 hover:underline"
                  >
                    Continue request →
                  </Link>
                </div>
              </PartnerPanel>
            ) : null}
            {overview?.outstandingBalances?.some(
              (balance) => balance.amountMinor > 0,
            ) ? (
              <PartnerPanel>
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center sm:gap-6">
                  <div>
                    <h2 className="flex items-center gap-2.5 text-sm font-semibold text-slate-900">
                      <ReceiptText
                        className="h-4 w-4 shrink-0 text-slate-500"
                        aria-hidden="true"
                      />
                      Outstanding invoices
                    </h2>
                    <p className="mt-2 text-xl font-semibold tabular-nums tracking-tight text-slate-950">
                      {overview.outstandingBalances
                        .map((balance) =>
                          new Intl.NumberFormat("en-US", {
                            style: "currency",
                            currency: balance.currency,
                          }).format(
                            balance.amountMinor / 10 ** balance.minorUnit,
                          ),
                        )
                        .join(" + ")}
                    </p>
                  </div>
                  <Link
                    href="/partners/billing"
                    className="inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-primary-800 underline-offset-4 hover:underline"
                  >
                    View billing →
                  </Link>
                </div>
              </PartnerPanel>
            ) : null}
          </PartnerHomeSection>
        </div>
        <div className="min-w-0">
          <PartnerHomeSection
            key={`updates:${context.accountId}`}
            title="Your updates"
            error={
              updatesResult.status === "error"
                ? portalLoadErrorMessage(
                    updatesResult,
                    "Your updates could not be refreshed. Try again.",
                  )
                : null
            }
          >
            <h2 className="flex items-center gap-2.5 text-sm font-semibold tracking-wide text-slate-900">
              <MessageSquare
                className="h-4 w-4 shrink-0 text-slate-500"
                aria-hidden="true"
              />
              Your updates
            </h2>
            {updates ? (
              <PartnerPanel>
                {updates.items.length ? (
                  <PartnerNotificationList
                    key={context.accountId}
                    initialNotifications={updates.items}
                    initialNextCursor={updates.nextCursor}
                  />
                ) : (
                  <div className="flex items-center gap-3">
                    <Check
                      className="h-4 w-4 shrink-0 text-primary-700"
                      aria-hidden="true"
                    />
                    <p className="text-sm leading-6 text-slate-600">
                      You’re all caught up. New messages and service updates
                      will appear here.
                    </p>
                  </div>
                )}
              </PartnerPanel>
            ) : null}
          </PartnerHomeSection>
        </div>
      </div>
      {context.capabilities.jobs ? (
        <PartnerHomeSection
          key={`recent:${context.accountId}`}
          title="Recent jobs"
          error={
            recentResult?.status === "error"
              ? portalLoadErrorMessage(
                  recentResult,
                  "Your recent jobs could not be refreshed. Try again.",
                )
              : null
          }
        >
          <section aria-labelledby="recent-jobs-heading">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2
                id="recent-jobs-heading"
                className="flex items-center gap-2.5 text-sm font-semibold tracking-wide text-slate-900"
              >
                <History
                  className="h-4 w-4 shrink-0 text-slate-500"
                  aria-hidden="true"
                />
                Recent jobs
              </h2>
              <Link
                href="/partners/bookings"
                className="inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-primary-800 underline-offset-4 hover:underline"
              >
                My jobs →
              </Link>
            </div>
            <PartnerPanel className="overflow-hidden p-0 sm:p-0">
              <ul className="divide-y divide-slate-200/80">
                {(recent?.items ?? []).map((job) => (
                  <li key={job.id}>
                    <Link
                      href={`/partners/bookings/${job.id}` as Route}
                      className="flex min-h-16 flex-wrap items-center justify-between gap-3 px-5 py-4 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500 motion-reduce:transition-none sm:px-6"
                    >
                      <span>
                        <span className="block text-sm font-semibold text-slate-950">
                          {job.location.name || "Stonegate service"}
                        </span>
                        <span className="mt-1 block text-xs leading-5 text-slate-600">
                          {arrival(
                            job.schedule.arrivalWindow?.startAt,
                            job.schedule.arrivalWindow?.endAt,
                            job.schedule.arrivalWindow?.timezone,
                          )}
                        </span>
                      </span>
                      <PartnerStatusBadge status={job.status} />
                    </Link>
                  </li>
                ))}
              </ul>
              {recent?.items.length === 0 ? (
                <p className="px-5 py-5 text-sm text-slate-600 sm:px-6">
                  Your service requests will appear here.
                </p>
              ) : null}
            </PartnerPanel>
          </section>
        </PartnerHomeSection>
      ) : null}
      <Link
        href={"/partners/updates" as Route}
        className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-800 underline-offset-4 hover:underline"
      >
        All updates →
      </Link>
      <PartnerAccessHelp />
    </div>
  );
}
