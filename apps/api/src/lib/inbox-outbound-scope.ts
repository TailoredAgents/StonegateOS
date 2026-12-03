import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { contacts, partnerAccounts } from "@/db";

export const ACTIVE_OUTBOUND_ACCOUNT_STATUSES = [
  "imported",
  "ready_for_first_touch",
  "attempting_contact",
  "conversation_active",
  "qualified_partner",
] as const;

export type InboxThreadScope = "outbound" | "customers" | null;

export type OutboundProspectScopeFilters = {
  campaign?: string | null;
  segment?: string | null;
  memberId?: string | null;
};

export function parseInboxThreadScope(
  value: string | null,
): { ok: true; scope: InboxThreadScope } | { ok: false } {
  if (value === null || value === "") return { ok: true, scope: null };
  return value === "outbound" || value === "customers"
    ? { ok: true, scope: value }
    : { ok: false };
}

/** Active imported prospects only. History remains available in the normal Inbox. */
export function activeOutboundProspectCondition(
  filters: OutboundProspectScopeFilters = {},
) {
  return and(
    isNotNull(contacts.id),
    isNotNull(partnerAccounts.id),
    inArray(partnerAccounts.status, ACTIVE_OUTBOUND_ACCOUNT_STATUSES),
    or(
      sql`lower(coalesce(${partnerAccounts.source}, '')) like 'outbound:%'`,
      isNotNull(partnerAccounts.sourceCampaign),
      sql`lower(coalesce(${contacts.source}, '')) like 'outbound:%'`,
    ),
    filters.campaign
      ? sql`lower(coalesce(${partnerAccounts.sourceCampaign}, '')) = lower(${filters.campaign})`
      : undefined,
    filters.segment
      ? sql`lower(coalesce(${partnerAccounts.segment}, '')) = lower(${filters.segment})`
      : undefined,
    filters.memberId
      ? eq(partnerAccounts.ownerMemberId, filters.memberId)
      : undefined,
  );
}
