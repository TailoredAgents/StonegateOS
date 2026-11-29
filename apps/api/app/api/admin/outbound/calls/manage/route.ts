import { type NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { callsAtomic } from "@/lib/outbound-calls-http";
import { callPhone } from "@/lib/outbound-calls-policy";
import { TeamMutationFailure } from "@/lib/team-mutation";
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("complete_next_step"),
    taskId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("reopen"),
    handoffId: z.string().uuid(),
    phone: z.string().min(1).max(40),
  }),
  z.object({
    action: z.literal("schedule"),
    companyId: z.string().uuid(),
    contactId: z.string().uuid(),
    callbackAt: z.string().datetime({ offset: true }).optional(),
    reason: z.string().trim().min(1).max(5000),
  }),
]);
export async function POST(request: NextRequest) {
  return callsAtomic(request, {
    schema,
    action: "manage",
    work: async (tx, input, m) => {
      if (input.action === "complete_next_step") {
        const [saved] = await tx.execute(
          sql`update crm_tasks set status='completed',updated_at=now() where id=${input.taskId}::uuid and assigned_to=${m.actor.id!} and status='open' and notes like 'kind=owner_next_step%' and updated_at=${m.expectedVersion}::timestamptz returning id`,
        );
        if (!saved)
          throw new TeamMutationFailure(
            "conflict",
            "This next step changed. Refresh the list.",
          );
        return saved;
      }
      if (input.action === "reopen") {
        const [h] = await tx.execute(
          sql`select h.*,t.assigned_to from outbound_call_handoffs h join crm_tasks t on t.id=h.task_id where h.id=${input.handoffId}::uuid for update of h,t`,
        );
        if (
          !h ||
          h["assigned_to"] !== m.actor.id ||
          h["state"] !== "review" ||
          String(h["version"]) !== m.expectedVersion
        )
          throw new TeamMutationFailure(
            "conflict",
            "This handoff changed. Refresh the list.",
          );
        const phone = callPhone(input.phone);
        if (!phone)
          throw new TeamMutationFailure(
            "invalid",
            "Enter a valid calling phone.",
          );
        const [blocked] = await tx.execute(
          sql`select c.id from contacts c where c.id=${String(h["contact_id"])}::uuid and (c.do_not_contact or exists(select 1 from outbound_phone_restrictions r where r.phone_e164=${phone} and (r.contact_id is null or r.contact_id=c.id)))`,
        );
        if (blocked)
          throw new TeamMutationFailure(
            "conflict",
            "This number is suppressed. Choose a corrected number.",
          );
        await tx.execute(
          sql`update outbound_call_handoffs set state='open',kind='handoff',phone_e164=${phone},unanswered_attempts=0,review_reason=null,version=version+1,updated_at=now() where id=${input.handoffId}::uuid`,
        );
        await tx.execute(
          sql`update crm_tasks set status='open',due_at=now(),updated_at=now() where id=${String(h["task_id"])}::uuid`,
        );
        return { id: input.handoffId };
      }
      const [c] = await tx.execute(
        sql`select c.id,coalesce(c.phone_e164,c.phone) as phone,c.do_not_contact,a.name from contacts c join contact_contexts cc on cc.contact_id=c.id join partner_accounts a on a.id=cc.partner_account_id where c.id=${input.contactId}::uuid and cc.partner_account_id=${input.companyId}::uuid and c.deleted_at is null and a.directory_archived_at is null and a.portal_lifecycle_status<>'merged'`,
      );
      const phone = callPhone(c?.["phone"]);
      if (!c || c["do_not_contact"] || !phone)
        throw new TeamMutationFailure(
          "invalid",
          "This business contact needs a callable phone.",
        );
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${input.contactId},0))`,
      );
      const [existing] = await tx.execute(
        sql`select id from outbound_call_handoffs where company_id=${input.companyId}::uuid and contact_id=${input.contactId}::uuid and state in ('open','review')`,
      );
      if (existing)
        throw new TeamMutationFailure(
          "conflict",
          "This contact is already in Calls.",
        );
      const [task] = await tx.execute(
        sql`insert into crm_tasks(contact_id,partner_account_id,assigned_to,title,notes,due_at,status) values(${input.contactId}::uuid,${input.companyId}::uuid,${m.actor.id!},${"Call " + String(c["name"])},${"kind=outbound\n" + input.reason},coalesce(${input.callbackAt ?? null}::timestamptz,now()),'open') returning id`,
      );
      const [h] = await tx.execute(
        sql`insert into outbound_call_handoffs(task_id,company_id,contact_id,phone_e164,reason,kind) values(${String(task!["id"])}::uuid,${input.companyId}::uuid,${input.contactId}::uuid,${phone},${input.reason},${input.callbackAt ? "callback" : "handoff"}) returning id`,
      );
      return h!;
    },
  });
}
