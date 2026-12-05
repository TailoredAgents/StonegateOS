import { isStaffDailyWorkflowEnabled } from "@/lib/staff-daily-workflow";
import { cookies } from "next/headers";
import React from "react";
import {
  hasTeamPermission,
  requireCurrentTeamPrincipal,
} from "@/lib/team-principal";
import { callAdminApiAs } from "../lib/api";
import {
  loadInboxConversation,
  loadInboxList,
  type InboxInput,
} from "../inbox-loader";
import { InboxView } from "./InboxView";

/** Essential reads only: optional tools cannot delay this conversation. */
export async function InboxSection(
  input: InboxInput,
): Promise<React.ReactElement> {
  const principal = await requireCurrentTeamPrincipal();
  const read = (path: string) => callAdminApiAs(principal, path);
  const saved = (await cookies()).get(
    `stonegate-inbox-${principal.memberId}`,
  )?.value;
  input = {
    ...input,
    ...(isStaffDailyWorkflowEnabled() &&
    input.segment !== "unassigned" &&
    input.scope !== "outbound"
      ? { scope: "customers" as const, queue: input.queue ?? "needs_reply" }
      : {}),
    segment:
      input.segment ??
      (!isStaffDailyWorkflowEnabled() && saved === "partners"
        ? "partners"
        : "residential"),
  };
  const listSegment = input.segment;
  const [conversation, requestedList] = await Promise.all([
    loadInboxConversation(input, read),
    loadInboxList({ ...input, accountId: undefined }, read),
  ]);
  if (conversation.detail?.thread.inboxSegment)
    input = {
      ...input,
      segment: conversation.detail.thread.inboxSegment,
      accountId: conversation.detail.thread.partnerAccountId ?? undefined,
    };
  // Most selections keep the current segment. Only a cross-segment deep link
  // needs a second list read after the authoritative conversation resolves.
  const list =
    input.segment === listSegment
      ? requestedList
      : await loadInboxList({ ...input, accountId: undefined }, read);
  return (
    <InboxView
      input={input}
      access={{
        employeeId: principal.memberId,
        canSend: hasTeamPermission(principal, "messages.send"),
        canDraft: hasTeamPermission(principal, "messages.write"),
        canEditContact: hasTeamPermission(principal, "contacts.write"),
        canPlaceCalls: hasTeamPermission(principal, "calls.place"),
        canReadContacts: hasTeamPermission(principal, "contacts.read"),
        canWriteQuotes: hasTeamPermission(principal, "quotes.write"),
        canBook: hasTeamPermission(principal, "bookings.manage"),
        canEditAddress: hasTeamPermission(principal, "properties.write"),
        canReschedule: hasTeamPermission(principal, "appointments.update"),
      }}
      list={list}
      conversation={conversation}
    />
  );
}
