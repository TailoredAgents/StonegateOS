import { propertyNeedsReview } from "../../mobile/lib/customer-display";
import { InboxConversationContextClient } from "./InboxConversationContextClient";
import { InboxHistoryContent } from "./InboxHistoryContent";
import { InboxSegmentSwitch } from "./InboxSegmentSwitch";
import { CompanyFollowUp } from "./CompanyFollowUp";
import { InboxChannelSelect } from "./InboxChannelSelect";
import { CompanyPreparedDraft } from "./CompanyPreparedDraft";
import {
  InboxContextAssignment,
  InboxAssignmentAction,
} from "./InboxContextAssignment";
import type { Route } from "next";
import { randomUUID } from "node:crypto";
import React from "react";
import { NavigationLink as Link } from "@/components/NavigationLink";
import { serviceRates, zones } from "@myst-os/pricing/src/config/defaults";
import { SubmitButton } from "@/components/SubmitButton";
import { TEAM_TIME_ZONE } from "../lib/timezone";
import { teamSurfaceHref } from "../surface-registry";
import {
  buildOutboundHref,
  type OutboundFilters,
} from "../outbound-navigation";
import {
  buildInboxConversationQuery,
  type InboxConversationHrefInput,
} from "../inbox-thread-page";
import {
  groupInboxThreads,
  inboxContactName,
  inboxFilters,
  type loadInboxConversation,
  type loadInboxList,
  type InboxInput,
} from "../inbox-loader";
import { startContactCallAction } from "../actions";
import { InboxAutoScroll } from "./InboxAutoScroll";
import { InboxAutoDraftClient } from "./InboxAutoDraftClient";
import { InboxMessageHistoryClient } from "./InboxMessageHistoryClient";
import { InboxLiveUpdatesClient } from "./InboxLiveUpdatesClient";
import { InboxComposerClient } from "./InboxComposerClient";
import { InboxAutomationNoticeClient } from "./InboxAutomationNoticeClient";
import { InboxCustomerWorkspaceClient } from "./InboxCustomerWorkspaceClient";
import {
  InboxListScroll,
  InboxRetryClient,
  InboxSearchFiltersClient,
} from "./InboxNavigationClient";
import {
  InboxAiReplyClient,
  InboxContactToolsClient,
  InboxDiagnosticsClient,
} from "./InboxOptionalToolsClient";
import { teamButtonClass } from "./team-ui";

const QUOTE_SERVICES = new Set([
  "single-item",
  "furniture",
  "appliances",
  "yard-waste",
  "construction-debris",
  "hot-tub",
  "other",
]);
const services = serviceRates
  .filter((service) => QUOTE_SERVICES.has(service.service))
  .map((service) => ({
    id: service.service,
    label: service.label,
    description: service.description ?? null,
    allowCustomPrice: true,
  }));
const quoteZones = zones.map((zone) => ({ id: zone.id, name: zone.name }));
const channelLabel = (channel: string) =>
  channel === "dm"
    ? "Messenger"
    : channel === "email"
      ? "Email"
      : channel === "call"
        ? "Call"
        : channel === "web"
          ? "Partner"
          : "SMS";
function timestamp(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TEAM_TIME_ZONE,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

/** Presentation only. The server loader and durable composer remain independent of layout changes. */
export function InboxView({
  input,
  access,
  list,
  conversation,
  mode = "general",
  outboundNavigation,
}: {
  input: InboxInput;
  access: {
    employeeId: string;
    canSend: boolean;
    canDraft: boolean;
    canEditContact: boolean;
    canPlaceCalls: boolean;
    canReadContacts: boolean;
    canWriteQuotes: boolean;
    canBook: boolean;
    canEditAddress: boolean;
    canReschedule: boolean;
  };
  list: Awaited<ReturnType<typeof loadInboxList>>;
  conversation: Awaited<ReturnType<typeof loadInboxConversation>>;
  mode?: "general" | "outbound";
  outboundNavigation?: {
    memberId?: string;
    filters: OutboundFilters;
  };
}): React.ReactElement {
  const outboundMode = mode === "outbound";
  const dailyWorkflow = input.scope === "customers";
  const { employeeId, canSend, canDraft, canEditContact } = access;
  const filters = inboxFilters(
    outboundMode ? { ...input, segment: "partners" } : input,
  );
  const hasSearchFilters = Boolean(
    filters.q ||
      filters.view !== "all" ||
      filters.firstMessageFrom ||
      filters.firstMessageTo ||
      filters.lastMessageFrom ||
      filters.lastMessageTo,
  );
  const {
    detail,
    selectedThreadId,
    error: messageError,
    isPartnerConversation,
    hasSelection,
  } = conversation;
  // A failed page keeps its exact selection. List metadata can label it, never substitute its messages.
  const selectedSummary = list.threads.find(
    (thread) => thread.id === selectedThreadId,
  );
  const contact =
    conversation.contact ??
    (input.threadId && !isPartnerConversation
      ? (selectedSummary?.contact ?? null)
      : null);
  const contactId =
    conversation.contactId ??
    contact?.id ??
    (input.threadId ? null : (input.contactId ?? null));
  const channel = detail
    ? conversation.channel
    : selectedSummary?.channel === "web"
      ? "web"
      : conversation.channel;
  const messages = detail?.messages ?? [];
  const page = detail?.messagePage ?? null;
  const filterQuery = {
    ...filters,
    accountId: undefined,
    offset: list.pagination.offset,
  };
  const context = {
    threadId: selectedThreadId,
    contactId,
    channel,
    accountId: detail?.thread.partnerAccountId ?? input.accountId,
  };
  const href = (override: InboxConversationHrefInput = {}) => {
    const query = buildInboxConversationQuery({
      ...filterQuery,
      ...context,
      ...override,
    });
    if (input.surface === "mobile") {
      query.set("screen", "inbox");
      if (input.bookingReturn) query.set("bookingReturn", input.bookingReturn);
      return `/mobile?${query}` as Route;
    }
    if (outboundMode) {
      const base = new URL(
        String(
          buildOutboundHref({
            memberId: outboundNavigation?.memberId ?? input.outboundMemberId,
            filters: outboundNavigation?.filters ?? {
              campaign: input.outboundCampaign,
            },
            view: "inbox",
          }),
        ),
        "https://team.invalid",
      );
      const merged = new URLSearchParams(base.search);
      for (const key of new Set(query.keys())) {
        merged.delete(key);
        for (const value of query.getAll(key)) merged.append(key, value);
      }
      return teamSurfaceHref("outbound", { query: merged });
    }
    return teamSurfaceHref("inbox", { query });
  };
  const refreshHref = href({
    messageCursor: input.messageCursor,
    messageLimit: input.messageLimit,
  });
  const listHref = href({
    threadId: null,
    contactId: null,
    channel: null,
    accountId: null,
  });
  const newestHref = href({
    messageCursor: null,
    messageLimit: page?.limit ?? 50,
  });
  const latestInbound = [...messages]
    .reverse()
    .find((message) => message.direction === "inbound");
  const latestOutbound = [...messages]
    .reverse()
    .find(
      (message) =>
        message.direction === "outbound" &&
        message.metadata?.["draft"] !== true,
    );
  const aiDraft = [...messages]
    .reverse()
    .find(
      (message) =>
        message.metadata?.["draft"] === true &&
        message.metadata?.["aiSuggested"] === true,
    );
  const readableMessages = messages.filter(
    (message) => message.metadata?.["draft"] !== true,
  );
  const commercialDraft =
    filters.segment === "partners"
      ? [...messages]
          .reverse()
          .find(
            (message) =>
              message.metadata?.["draft"] === true &&
              message.metadata?.["outbound"] === true &&
              message.metadata?.["partnerAccountId"] ===
                detail?.thread.partnerAccountId,
          )
      : undefined;
  const name = detail?.thread.companyName
    ? `${detail.thread.companyName}${contact?.name ? ` · ${contact.name}` : ""}`
    : inboxContactName(
        contact,
        detail?.thread.subject ??
          selectedSummary?.subject ??
          (channel === "web" ? "Partner conversation" : "Conversation"),
      );
  const ordinaryCustomer =
    dailyWorkflow &&
    detail?.thread.conversationKind === "contact" &&
    detail.thread.inboxSegment !== "unassigned";
  const customerTools = filters.segment === "residential" || ordinaryCustomer;
  const activeChannels = new Set<string>([channel]);
  if (
    (!isPartnerConversation || ordinaryCustomer) &&
    channel !== "web" &&
    contactId
  ) {
    if (contact?.phone) activeChannels.add("sms");
    if (contact?.email) activeChannels.add("email");
    for (const thread of [
      ...list.threads.filter((thread) => thread.contact?.id === contactId),
      ...(conversation.timeline?.threads ?? []),
    ]) {
      if (thread.channel === "dm") activeChannels.add("dm");
    }
  }
  const callAction =
    contactId && contact?.phone && access.canPlaceCalls ? (
      input.surface === "mobile" ? (
        <a
          key="contact-call"
          className={teamButtonClass("secondary", "sm")}
          href={`tel:${contact.phone}`}
        >
          Call
        </a>
      ) : (
        <form key="contact-call" action={startContactCallAction}>
          <input type="hidden" name="contactId" value={contactId} />
          <input
            type="hidden"
            name="idempotencyKey"
            value={`manual-call:${randomUUID()}`}
          />
          <input
            type="hidden"
            name="explicitNewAttempt"
            value="START NEW CALL"
          />
          <SubmitButton
            className={teamButtonClass("secondary", "sm")}
            pendingLabel="Calling…"
          >
            Call
          </SubmitButton>
        </form>
      )
    ) : null;
  const composerDisabled =
    !canSend ||
    input.segment === "unassigned" ||
    (!detail && Boolean(messageError) && !contact) ||
    (channel === "sms" && !contact?.phone) ||
    (channel === "email" && !contact?.email) ||
    (channel === "dm" && !selectedThreadId) ||
    (channel === "web" && !isPartnerConversation);
  const mobile = input.surface === "mobile";
  const ConversationTools = "div";
  const storageKey = `stonegate:inbox-list:${employeeId}:${JSON.stringify(filterQuery)}`;
  const queueLinks = dailyWorkflow
    ? ([
        ["needs_reply", "Needs attention", list.queueCounts.needsReply],
        ["all", "All", list.queueCounts.all],
        ["waiting", "Follow-ups", list.queueCounts.waiting],
      ] as const)
    : ([
        ["all", "All", list.queueCounts.all],
        ["needs_reply", "Needs reply", list.queueCounts.needsReply],
        ["waiting", "Waiting", list.queueCounts.waiting],
        ["failed", "Failed", list.queueCounts.failed],
      ] as const);

  return (
    <section
      aria-label={
        outboundMode ? "Prospect conversations" : "Customer conversations"
      }
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden text-[color:var(--team-text)]"
    >
      <React.Suspense fallback={null}>
        <InboxDiagnosticsClient />
      </React.Suspense>
      <InboxLiveUpdatesClient
        segment={filters.segment}
        accountId={input.accountId ?? null}
        threadId={selectedThreadId}
        contactId={contactId}
        channel={channel}
        initialTimelineSignature={
          conversation.timeline?.snapshot?.signature ?? null
        }
        initialThreadsSignature={list.signature}
        queue={filters.queue}
        status={null}
        view={filters.view}
        q={filters.q || null}
        firstMessageFrom={filters.firstMessageFrom || null}
        firstMessageTo={filters.firstMessageTo || null}
        lastMessageFrom={filters.lastMessageFrom || null}
        lastMessageTo={filters.lastMessageTo || null}
        offset={list.pagination.offset ? String(list.pagination.offset) : null}
        isViewingNewest={input.messageCursor === undefined}
        scope={input.scope}
        outboundCampaign={input.outboundCampaign ?? null}
        outboundSegment={input.outboundSegment ?? null}
        outboundMemberId={input.outboundMemberId ?? null}
      />
      <nav
        aria-label={outboundMode ? "Prospect Inbox queues" : "Inbox queues"}
        className={`${mobile ? (hasSelection ? "hidden" : dailyWorkflow ? "grid grid-cols-3" : "grid grid-cols-4") : "flex overflow-x-auto"} shrink-0 gap-1 border-b border-[color:var(--team-border)] pb-2`}
      >
        {queueLinks.map(([queue, label, count]) => (
          <Link
            key={queue}
            href={href({
              queue,
              offset: null,
              threadId: null,
              contactId: null,
              channel: null,
              messageCursor: null,
              messageLimit: null,
            })}
            scroll={false}
            aria-current={filters.queue === queue ? "page" : undefined}
            className={
              mobile
                ? `flex min-h-11 min-w-0 flex-col items-center justify-center rounded-lg px-1 text-[11px] font-semibold ${filters.queue === queue ? "bg-cyan-300 text-slate-950" : "bg-[color:var(--team-surface-muted)]"}`
                : `${teamButtonClass(filters.queue === queue ? "primary" : "secondary", "sm")} gap-2 whitespace-nowrap`
            }
          >
            {label}
            <span
              className="rounded-full bg-black/5 px-1.5 tabular-nums"
              aria-label={`${count} conversations`}
            >
              {count}
            </span>
          </Link>
        ))}
      </nav>
      <div
        className={`grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-3 overflow-hidden ${mobile ? "" : "lg:grid-cols-[300px_minmax(0,1fr)]"}`}
      >
        <aside
          aria-label={outboundMode ? "Prospect conversations" : "Conversations"}
          className={`${hasSelection ? (mobile ? "hidden" : "hidden lg:flex") : "flex"} min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-[color:var(--team-border)] bg-[color:var(--team-card)]`}
        >
          {!outboundMode && !dailyWorkflow ? (
            <InboxSegmentSwitch
              employeeId={employeeId}
              segment={filters.segment}
              mobile={input.surface === "mobile"}
              counts={list.segmentCounts}
            />
          ) : null}
          <InboxSearchFiltersClient
            input={filters}
            href={refreshHref}
            canSend={canSend && filters.segment !== "unassigned"}
            canStartNewMessage={!outboundMode}
            showSourceFilter={!outboundMode}
            dailyWorkflow={dailyWorkflow}
          />
          <InboxListScroll storageKey={storageKey}>
            {list.error ? (
              <div role="alert" className="space-y-3 p-3 text-sm">
                <p>{list.error.message}</p>
                <InboxRetryClient label="Retry conversations" />
              </div>
            ) : list.threads.length === 0 ? (
              <div className="p-4 text-sm text-[color:var(--team-text-muted)]">
                {list.pagination.offset > 0 ? (
                  <>
                    <p>This page has no conversations.</p>
                    <Link
                      scroll={false}
                      href={href({ offset: null })}
                      className="underline"
                    >
                      First page
                    </Link>
                  </>
                ) : !hasSearchFilters && filters.queue === "waiting" ? (
                  "No follow-ups scheduled."
                ) : (
                  "No conversations match your search."
                )}
              </div>
            ) : (
              <ul className="space-y-1">
                {groupInboxThreads(list.threads).map((group) => {
                  const latest = group.threads[0]!;
                  const landing =
                    group.threads.find(
                      (thread) => thread.channel === channel,
                    ) ?? latest;
                  const active =
                    group.threads.some(
                      (thread) => thread.id === selectedThreadId,
                    ) ||
                    (!selectedThreadId &&
                      latest.channel !== "web" &&
                      latest.contact?.id === contactId);
                  const url = href({
                    threadId: landing.id,
                    accountId: landing.partnerAccountId ?? null,
                    segment: landing.inboxSegment ?? filters.segment,
                    contactId:
                      landing.channel === "web"
                        ? null
                        : (landing.contact?.id ?? null),
                    channel: landing.channel,
                    messageCursor: null,
                    messageLimit: null,
                  });
                  const failed = group.threads.some(
                    (thread) => (thread.failedMessageCount ?? 0) > 0,
                  );
                  return (
                    <li
                      key={group.key}
                      className={`rounded-xl border ${active ? "border-[color:var(--team-border-strong)] bg-[color:var(--team-list-item-active)]" : "border-transparent hover:bg-[color:var(--team-list-item-hover)]"}`}
                    >
                      <Link
                        href={url}
                        scroll={false}
                        aria-current={active ? "page" : undefined}
                        className={`block min-w-0 rounded-xl px-3 ${dailyWorkflow ? "py-2" : "py-3"} focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-600`}
                      >
                        <div className="truncate text-sm font-semibold">
                          {latest.companyName ||
                            inboxContactName(
                              latest.contact,
                              latest.subject ??
                                (latest.channel === "web"
                                  ? "Partner conversation"
                                  : "Customer"),
                            )}
                        </div>
                        {outboundMode && latest.prospect ? (
                          <p className="mt-0.5 truncate text-xs font-medium text-[color:var(--team-text-muted)]">
                            {latest.prospect.company}
                            {latest.prospect.campaign
                              ? ` · ${latest.prospect.campaign}`
                              : ""}
                          </p>
                        ) : null}
                        {latest.companyName ? (
                          <p className="mt-1 truncate text-xs opacity-65">
                            {latest.contact?.name ??
                              latest.subject ??
                              "Job conversation"}
                          </p>
                        ) : null}
                        {latest.personalFollowUp ? (
                          <span className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-950">
                            Follow up
                          </span>
                        ) : null}
                        <p
                          className={`mt-1 ${dailyWorkflow ? "line-clamp-1" : "line-clamp-2"} break-words text-xs text-[color:var(--team-text-muted)]`}
                        >
                          {latest.lastMessagePreview || "No messages yet"}
                        </p>
                        <div
                          className={`${dailyWorkflow ? "mt-1" : "mt-2"} flex flex-wrap justify-between gap-1 text-[11px] text-[color:var(--team-text-muted)]`}
                        >
                          <time>{timestamp(latest.lastMessageAt)}</time>
                          {failed ? (
                            <span className="font-semibold text-rose-700">
                              Delivery problem
                            </span>
                          ) : null}
                        </div>
                      </Link>
                      {!dailyWorkflow && group.threads.length > 1 ? (
                        <div className="flex flex-wrap gap-1 px-3 pb-2">
                          {group.threads.map((thread) => (
                            <Link
                              key={thread.id}
                              scroll={false}
                              href={href({
                                threadId: thread.id,
                                accountId: thread.partnerAccountId ?? null,
                                segment: thread.inboxSegment ?? filters.segment,
                                contactId: thread.contact?.id ?? null,
                                channel: thread.channel,
                                messageCursor: null,
                                messageLimit: null,
                              })}
                              aria-label={`Open ${channelLabel(thread.channel)} conversation`}
                              className="inline-flex min-h-11 items-center rounded-lg px-2 py-1 text-xs underline"
                            >
                              {channelLabel(thread.channel)}
                            </Link>
                          ))}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </InboxListScroll>
          {!list.error &&
          (list.pagination.offset > 0 ||
            list.pagination.nextOffset !== null) ? (
            <nav
              aria-label="Conversation list pages"
              className="flex shrink-0 items-center justify-between gap-2 border-t border-[color:var(--team-border)] px-3 py-2 text-xs"
            >
              {list.pagination.offset > 0 ? (
                <Link
                  href={href({
                    offset: Math.max(
                      0,
                      list.pagination.offset - list.pagination.limit,
                    ),
                  })}
                  scroll={false}
                  className={teamButtonClass("secondary", "sm")}
                >
                  Previous
                </Link>
              ) : (
                <span />
              )}
              <span>
                {list.pagination.offset + 1}–
                {list.pagination.offset + list.threads.length} of{" "}
                {list.pagination.total}
              </span>
              {list.pagination.nextOffset !== null ? (
                <Link
                  href={href({ offset: list.pagination.nextOffset })}
                  scroll={false}
                  className={teamButtonClass("secondary", "sm")}
                >
                  Next
                </Link>
              ) : (
                <span />
              )}
            </nav>
          ) : null}
        </aside>
        <div
          className={`${hasSelection ? "flex" : mobile ? "hidden" : "hidden lg:flex"} min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-[color:var(--team-border)] bg-[color:var(--team-card)]`}
        >
          {hasSelection ? (
            <>
              <header
                data-inbox-conversation-header
                className="shrink-0 space-y-2 border-b border-[color:var(--team-border)] px-4 py-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <Link
                        href={
                          (mobile && input.bookingReturn
                            ? input.bookingReturn
                            : listHref) as Route
                        }
                        scroll={false}
                        className={`inline-flex min-h-11 shrink-0 items-center text-sm font-semibold ${mobile ? "" : "lg:hidden"}`}
                      >
                        {mobile && input.bookingReturn
                          ? "Back to job"
                          : "← Back"}
                      </Link>
                      <h2
                        className="truncate text-base font-semibold"
                        title={name}
                      >
                        {detail?.thread.partnerAccountId &&
                        !ordinaryCustomer ? (
                          <Link
                            className="underline decoration-current/30 underline-offset-4"
                            href={
                              `${input.surface === "mobile" ? "/mobile?screen=partners&companyId=" : "/team/partners?p_admin=accounts&p_company="}${detail.thread.partnerAccountId}` as Route
                            }
                          >
                            {name}
                          </Link>
                        ) : (
                          name
                        )}
                      </h2>
                      {mobile ? (
                        <InboxChannelSelect
                          value={channel}
                          choices={[...activeChannels].map((nextChannel) => ({
                            channel: nextChannel,
                            label: channelLabel(nextChannel),
                            href: href({
                              threadId: null,
                              channel: nextChannel,
                              messageCursor: null,
                              messageLimit: null,
                            }),
                          }))}
                        />
                      ) : null}
                    </div>
                    {outboundMode && detail?.thread.prospect ? (
                      <p className="mt-1 text-xs font-medium text-[color:var(--team-text-muted)]">
                        {detail.thread.prospect.company}
                        {detail.thread.prospect.campaign
                          ? ` · ${detail.thread.prospect.campaign}`
                          : ""}
                      </p>
                    ) : null}
                    {detail?.thread.property?.outOfArea &&
                    !propertyNeedsReview(detail.thread.property) ? (
                      <p
                        className={`mt-1 text-xs ${mobile ? "text-amber-200" : "text-amber-800"}`}
                      >
                        Outside the service area. Check the address before
                        booking.
                      </p>
                    ) : detail?.thread.property &&
                      propertyNeedsReview(detail.thread.property) ? (
                      <p
                        className={`text-xs ${mobile ? "text-amber-200" : "text-amber-800"}`}
                      >
                        Thread address needs review. Check saved properties
                        before booking.
                      </p>
                    ) : null}
                  </div>
                  <nav
                    aria-label="Conversation channel"
                    className={
                      input.surface === "mobile"
                        ? "hidden"
                        : "flex flex-wrap gap-1"
                    }
                  >
                    {[...activeChannels].map((nextChannel) =>
                      nextChannel === channel ? (
                        <span
                          key={nextChannel}
                          className="rounded-lg bg-[color:var(--team-panel-alt)] px-3 py-2 text-xs font-semibold"
                          aria-current="page"
                        >
                          {channelLabel(channel)}
                        </span>
                      ) : (
                        <Link
                          key={nextChannel}
                          scroll={false}
                          className="inline-flex min-h-11 items-center rounded-lg px-3 py-2 text-xs underline"
                          href={href({
                            threadId: null,
                            channel: nextChannel,
                            messageCursor: null,
                            messageLimit: null,
                          })}
                        >
                          {channelLabel(nextChannel)}
                        </Link>
                      ),
                    )}
                    {!dailyWorkflow &&
                    canSend &&
                    detail?.thread.conversationKind === "contact" &&
                    detail.thread.inboxSegment !== "unassigned" ? (
                      <InboxAssignmentAction
                        key={detail.thread.id}
                        threadId={detail.thread.id}
                        messages={readableMessages}
                        complete={!page?.hasOlder && !page?.hasNewer}
                        mobile={input.surface === "mobile"}
                      />
                    ) : null}
                  </nav>
                </div>
                <ConversationTools
                  data-inbox-context-actions
                  className="space-y-2"
                >
                  {detail?.thread.partnerAccountId && !ordinaryCustomer ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {callAction}
                      {mobile &&
                      canSend &&
                      detail.thread.conversationKind === "contact" ? (
                        <InboxAssignmentAction
                          threadId={detail.thread.id}
                          messages={readableMessages}
                          complete={!page?.hasOlder && !page?.hasNewer}
                          mobile
                        />
                      ) : null}
                      <CompanyFollowUp
                        employeeId={employeeId}
                        accountId={detail.thread.partnerAccountId}
                        marked={detail.thread.personalFollowUp === true}
                      />
                    </div>
                  ) : null}
                  <div id="inbox-customer-actions" />
                  {contactId && !access.canReadContacts ? callAction : null}
                </ConversationTools>
              </header>
              <div
                id="inbox-thread-scroll"
                tabIndex={0}
                aria-label="Messages"
                className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-600"
              >
                {page &&
                (page.hasOlder ||
                  page.hasNewer ||
                  page.position === "history") ? (
                  <nav
                    aria-label="Message pages"
                    className="flex flex-wrap justify-center gap-2 text-xs"
                  >
                    {page.newerCursor ? (
                      <Link
                        href={href({
                          messageCursor: page.newerCursor,
                          messageLimit: page.limit,
                        })}
                        scroll={false}
                        className={teamButtonClass("secondary", "sm")}
                      >
                        Newer messages
                      </Link>
                    ) : null}
                    {page.hasOlder || page.position === "history" ? (
                      <Link
                        href={newestHref}
                        scroll={false}
                        className={teamButtonClass("secondary", "sm")}
                      >
                        Latest messages
                      </Link>
                    ) : null}
                  </nav>
                ) : null}
                {messageError ? (
                  <div
                    role="alert"
                    className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
                  >
                    <p className="font-semibold">
                      Messages could not be loaded
                    </p>
                    <p className="mt-1">{messageError.message}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <InboxRetryClient />
                      {input.messageCursor !== undefined ||
                      messageError.status === 409 ||
                      messageError.status === 422 ? (
                        <Link
                          href={newestHref}
                          scroll={false}
                          className={teamButtonClass("secondary", "sm")}
                        >
                          Latest messages
                        </Link>
                      ) : null}
                    </div>
                  </div>
                ) : null}
                <InboxHistoryContent
                  scopeKey={`${employeeId}:${selectedThreadId}:${channel}`}
                  failed={Boolean(messageError)}
                  retain={Boolean(
                    messageError &&
                      ((messageError.status ?? 0) >= 500 ||
                        messageError.status === 409 ||
                        messageError.status === 422),
                  )}
                >
                  {messageError ? null : readableMessages.length === 0 &&
                    !page?.hasOlder ? (
                    <p className="py-8 text-center text-sm text-[color:var(--team-text-muted)]">
                      {aiDraft
                        ? "A draft is ready to review below."
                        : input.messageCursor !== undefined
                          ? "This history page is unavailable. Return to Latest messages."
                          : "No messages yet."}
                    </p>
                  ) : (
                    <InboxMessageHistoryClient
                      key={`${employeeId}:${selectedThreadId}:${channel}:${JSON.stringify(input.messageCursor ?? "newest")}`}
                      messages={readableMessages}
                      page={page ?? undefined}
                      query={new URLSearchParams(
                        input.scope === "outbound"
                          ? {
                              scope: "outbound",
                              ...(input.outboundCampaign
                                ? { campaign: input.outboundCampaign }
                                : {}),
                              ...(input.outboundSegment
                                ? { segment: input.outboundSegment }
                                : {}),
                              ...(input.outboundMemberId
                                ? { memberId: input.outboundMemberId }
                                : {}),
                            }
                          : {},
                      ).toString()}
                      segment={detail?.thread.inboxSegment ?? filters.segment}
                      accountId={detail?.thread.partnerAccountId ?? null}
                      canSend={canSend}
                      threadId={selectedThreadId!}
                      contactId={contactId}
                      channel={channel}
                    />
                  )}
                </InboxHistoryContent>
                {commercialDraft &&
                canSend &&
                (channel === "sms" || channel === "email") ? (
                  <CompanyPreparedDraft
                    key={commercialDraft.id}
                    draft={{
                      employeeId,
                      contactId,
                      threadId: selectedThreadId,
                      segment: "partners",
                      accountId: detail?.thread.partnerAccountId,
                      channel,
                      body: commercialDraft.body,
                      subject: commercialDraft.subject ?? undefined,
                    }}
                  />
                ) : null}
                <div id="inbox-thread-bottom" />
                {contactId &&
                channel !== "web" &&
                access.canReadContacts &&
                filters.segment === "residential" &&
                channel !== "call" ? (
                  <InboxAutomationNoticeClient
                    key={`automation:${employeeId}:${contactId}:${channel}`}
                    contactId={contactId}
                    channel={channel}
                  />
                ) : null}
                {mobile &&
                filters.segment === "residential" &&
                canDraft &&
                contactId &&
                selectedThreadId &&
                channel !== "web" &&
                channel !== "call" ? (
                  <InboxAiReplyClient
                    key={`ai:${employeeId}:${selectedThreadId}:${channel}`}
                    employeeId={employeeId}
                    contactId={contactId}
                    threadId={selectedThreadId}
                    channel={channel}
                    initialDraft={
                      aiDraft
                        ? {
                            body: aiDraft.body,
                            subject: aiDraft.subject ?? undefined,
                          }
                        : null
                    }
                  />
                ) : null}

                {(selectedThreadId || contactId) && access.canReadContacts ? (
                  <InboxConversationContextClient
                    threadId={selectedThreadId}
                    contactId={contactId}
                    showNotes={customerTools}
                    callQuery={new URLSearchParams(
                      input.scope === "outbound"
                        ? {
                            scope: "outbound",
                            ...(input.outboundCampaign
                              ? { campaign: input.outboundCampaign }
                              : {}),
                            ...(input.outboundSegment
                              ? { segment: input.outboundSegment }
                              : {}),
                            ...(input.outboundMemberId
                              ? { memberId: input.outboundMemberId }
                              : {}),
                          }
                        : {},
                    ).toString()}
                  >
                    {contactId &&
                    channel !== "web" &&
                    access.canReadContacts &&
                    customerTools ? (
                      <InboxCustomerWorkspaceClient
                        key={`${employeeId}:${contactId}:${selectedThreadId}`}
                        employeeId={employeeId}
                        threadId={selectedThreadId}
                        contactId={contactId}
                        activeChannel={channel}
                        services={services}
                        zones={quoteZones}
                        teamMembers={[]}
                        latestInboundBody={latestInbound?.body ?? null}
                        primaryActions={callAction}
                        actionsTargetId="inbox-customer-actions"
                        mobile={mobile}
                        canCreateQuote={access.canWriteQuotes}
                        canBook={access.canBook}
                        canEditContact={access.canEditContact}
                        canManageConversation={canDraft}
                        canEditAddress={access.canEditAddress}
                        canReschedule={access.canReschedule}
                        details={
                          <React.Fragment key="contact-details">
                            <InboxContactToolsClient
                              key="contact-tools"
                              contactId={contactId}
                              readOnly={!canEditContact}
                            />
                            {mobile &&
                            !dailyWorkflow &&
                            canSend &&
                            detail?.thread.conversationKind === "contact" &&
                            detail.thread.inboxSegment !== "unassigned" ? (
                              <div
                                key="assignment"
                                className="flex items-center justify-between text-sm"
                              >
                                <span>Assign conversation</span>
                                <InboxAssignmentAction
                                  threadId={detail.thread.id}
                                  messages={readableMessages}
                                  complete={!page?.hasOlder && !page?.hasNewer}
                                  mobile
                                />
                              </div>
                            ) : null}
                          </React.Fragment>
                        }
                      />
                    ) : null}
                  </InboxConversationContextClient>
                ) : null}
                <InboxAutoScroll
                  scopeKey={`${employeeId}:${selectedThreadId ?? contactId}:${channel}`}
                  pageKey={
                    typeof input.messageCursor === "string"
                      ? input.messageCursor
                      : (input.messageCursor?.join(",") ?? "newest")
                  }
                  isViewingNewest={input.messageCursor === undefined}
                  containerId="inbox-thread-scroll"
                  bottomId="inbox-thread-bottom"
                  depsKey={`${employeeId}:${selectedThreadId ?? contactId}:${channel}:${JSON.stringify(input.messageCursor ?? "latest")}:${messages.at(-1)?.id ?? "empty"}`}
                />
              </div>
              <div
                data-inbox-reply
                className="shrink-0 border-t border-[color:var(--team-border)] px-3 py-2 pb-[max(.5rem,env(safe-area-inset-bottom))]"
              >
                {canSend &&
                !messageError &&
                ((channel === "sms" && !contact?.phone) ||
                  (channel === "email" && !contact?.email)) ? (
                  <p className="mb-2 text-xs text-amber-800">
                    Add a {channel === "sms" ? "phone number" : "email address"}{" "}
                    in Contacts to reply on this channel.
                  </p>
                ) : null}
                {!mobile &&
                filters.segment === "residential" &&
                canDraft &&
                contactId &&
                selectedThreadId &&
                channel !== "web" &&
                channel !== "call" ? (
                  <InboxAiReplyClient
                    key={`ai:${employeeId}:${selectedThreadId}:${channel}`}
                    employeeId={employeeId}
                    contactId={contactId}
                    threadId={selectedThreadId}
                    channel={channel}
                    initialDraft={
                      aiDraft
                        ? {
                            body: aiDraft.body,
                            subject: aiDraft.subject ?? undefined,
                          }
                        : null
                    }
                  />
                ) : null}
                {filters.segment === "residential" &&
                canDraft &&
                !messageError &&
                selectedThreadId &&
                channel !== "web" &&
                page?.position !== "history" &&
                channel !== "call" ? (
                  <InboxAutoDraftClient
                    threadId={selectedThreadId}
                    channel={channel}
                    latestInboundAt={latestInbound?.createdAt ?? null}
                    latestOutboundAt={latestOutbound?.createdAt ?? null}
                    latestAiDraftAt={aiDraft?.createdAt ?? null}
                  />
                ) : null}
                {canSend && detail?.thread.inboxSegment === "unassigned" ? (
                  <InboxContextAssignment
                    key={detail.thread.id}
                    threadId={detail.thread.id}
                    messages={readableMessages}
                    complete={!page?.hasOlder && !page?.hasNewer}
                    mobile={input.surface === "mobile"}
                  />
                ) : null}
                {!canSend && !canDraft ? (
                  <p className="text-sm text-[color:var(--team-text-muted)]">
                    You have read-only access to this conversation.
                  </p>
                ) : channel === "call" ? (
                  <p className="py-2 text-sm text-[color:var(--team-text-muted)]">
                    Call history. Choose SMS or email above to reply.
                  </p>
                ) : detail?.thread.inboxSegment !== "unassigned" ? (
                  <InboxComposerClient
                    segment={detail?.thread.inboxSegment ?? filters.segment}
                    accountId={detail?.thread.partnerAccountId ?? null}
                    key={`composer:${employeeId}:${selectedThreadId ?? contactId}:${channel}`}
                    employeeId={employeeId}
                    threadId={selectedThreadId}
                    contactId={contactId}
                    channel={channel}
                    isPartnerConversation={isPartnerConversation}
                    initialSubject={detail?.thread.subject ?? ""}
                    disabled={composerDisabled}
                    historyReturnHref={
                      page?.position === "history" ? newestHref : undefined
                    }
                  />
                ) : null}
              </div>
            </>
          ) : (
            <div className="m-auto p-8 text-center text-sm text-[color:var(--team-text-muted)]">
              Choose a conversation to read and reply.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
