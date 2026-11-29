"use server";
import {
  hasTeamPermission,
  requireCurrentTeamPrincipal,
} from "@/lib/team-principal";
import { responseRecord, responseMessage } from "../lib/response-detail";
import { callAdminApiAs } from "../lib/api";
export async function openCompanyConversation(
  accountId: string,
  contactId: string,
  channel: "sms" | "email",
) {
  const principal = await requireCurrentTeamPrincipal();
  if (
    !hasTeamPermission(principal, "messages.write") ||
    !hasTeamPermission(principal, "partners.accounts.read")
  )
    return { error: "You do not have access to company messaging." };
  if (
    ![accountId, contactId].every((id) => /^[0-9a-f-]{36}$/i.test(id)) ||
    !["sms", "email"].includes(channel)
  )
    return { error: "Choose a company contact." };
  try {
    const response = await callAdminApiAs(
      principal,
      "/api/admin/inbox/threads/ensure",
      {
        method: "POST",
        body: JSON.stringify({
          contactId,
          channel,
          segment: "partners",
          accountId,
        }),
      },
    );
    const payload = responseRecord(await response.json());
    return response.ok && typeof payload["threadId"] === "string"
      ? { threadId: payload["threadId"] }
      : {
          error: responseMessage(
            payload,
            "The conversation could not be opened.",
          ),
        };
  } catch {
    return { error: "The conversation could not be opened. Please retry." };
  }
}
