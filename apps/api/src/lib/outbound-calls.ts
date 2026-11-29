import { z } from "zod";
import { randomUUID, createHmac } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import {
  getDb,
  crmTasks,
  contacts,
  companyNotes,
  teamCallOperations,
} from "@/db";
import {
  type TeamMutationTransaction as Tx,
  type TeamMutationContext,
  TeamMutationFailure,
} from "./team-mutation";
import {
  type CallOutcome,
  planCallOutcome,
  callsFeatures,
  callPhone,
  nextCallingWeekday,
} from "./outbound-calls-policy";
import {
  createTwilioProviderCall,
  inspectOrEndTwilioCall,
} from "./twilio-provider";
import { buildTwilioWebhookUrl } from "./twilio-webhook-auth";
import { suppressBatchPhone } from "./batchdialer-store";

export type CallingSessionRow = {
  id: string;
  member_id: string;
  mode: "phone" | "browser";
  state: string;
  version: number;
  agent_request_key: string;
  agent_call_sid: string | null;
  agent_joined_at: Date | string | null;
  current_handoff_id: string | null;
  current_operation_id: string | null;
  skipped_ids: string[];
  draft_notes: string;
  draft_version: number;
  last_error: string | null;
};
const handoffSelect = sql`h.id,h.task_id as "taskId",h.company_id as "companyId",h.contact_id as "contactId",a.name as business,
  case when cc.is_general_contact then 'General contact' else trim(c.first_name||' '||c.last_name) end as "contactName",
  h.phone_e164 as phone,h.reason,h.kind,h.state,h.review_reason as "reviewReason",h.va_name as "vaName",h.campaign_name as campaign,
  h.unanswered_attempts as attempts,h.version,t.due_at as "dueAt",t.assigned_to as "assigneeId",
  (c.do_not_contact or c.deleted_at is not null or a.directory_archived_at is not null or a.portal_lifecycle_status='merged' or exists(select 1 from outbound_phone_restrictions r where r.phone_e164=h.phone_e164 and (r.contact_id is null or r.contact_id=h.contact_id))) as blocked`;
const handoffJoin = sql`outbound_call_handoffs h join crm_tasks t on t.id=h.task_id join contacts c on c.id=h.contact_id join partner_accounts a on a.id=h.company_id left join contact_contexts cc on cc.contact_id=h.contact_id and cc.partner_account_id=h.company_id`;
const callable = sql`h.state='open' and t.status='open' and not c.do_not_contact and c.deleted_at is null and a.directory_archived_at is null and a.portal_lifecycle_status<>'merged' and not exists(select 1 from outbound_phone_restrictions r where r.phone_e164=h.phone_e164 and (r.contact_id is null or r.contact_id=h.contact_id))`;
export async function readCallingSession(
  memberId: string,
  tx: Tx | ReturnType<typeof getDb> = getDb(),
) {
  const [session] = await tx.execute(
    sql`select * from outbound_call_sessions where member_id=${memberId}::uuid and state<>'ended' order by created_at desc limit 1`,
  );
  return session as CallingSessionRow | undefined;
}
export async function callsWorkspace(
  memberId: string,
  input: {
    filter?: string;
    assigneeId?: string;
    offset?: number;
    managers?: boolean;
  } = {},
) {
  const db = getDb(),
    assignee = input.assigneeId ?? memberId,
    filter = input.filter ?? "due",
    offset = Math.max(0, Math.min(100000, input.offset ?? 0));
  const session = await readCallingSession(memberId);
  const status =
    filter === "completed"
      ? sql`h.state='closed'`
      : filter === "review"
        ? sql`h.state='review'`
        : filter === "scheduled"
          ? sql`${callable} and t.due_at>now()`
          : sql`${callable} and t.due_at<=now()`;
  const items = await db.execute(
    sql`select ${handoffSelect} from ${handoffJoin} where t.assigned_to=${assignee} and ${status} order by case when h.kind='callback' then 0 when h.kind='handoff' then 1 else 2 end,t.due_at,h.created_at,h.id limit 51 offset ${offset}`,
  );
  const current = session?.current_handoff_id
    ? ((
        await db.execute(
          sql`select ${handoffSelect} from ${handoffJoin} where h.id=${session.current_handoff_id}::uuid`,
        )
      )[0] ?? null)
    : null;
  const operation = session?.current_operation_id
    ? ((
        await db.execute(
          sql`select id,state,terminal_outcome as "terminalOutcome",provider_operation_id as "callSid",customer_answered_at as "answeredAt",failure_code as "failureCode",(guard_released_at is not null) as resolved from team_call_operations where id=${session.current_operation_id}::uuid`,
        )
      )[0] ?? null)
    : null;
  const counts = (
    await db.execute(
      sql`select count(*) filter(where ${callable} and t.due_at<=now())::int due,count(*) filter(where ${callable} and t.due_at>now())::int scheduled,count(*) filter(where h.state='review')::int review from ${handoffJoin} where t.assigned_to=${assignee}`,
    )
  )[0];
  const nextSteps = await db.execute(
    sql`select t.id,t.title,t.notes,t.due_at as "dueAt",t.partner_account_id as "companyId",a.name as business,t.updated_at as version from crm_tasks t join partner_accounts a on a.id=t.partner_account_id where t.assigned_to=${assignee} and t.status='open' and t.notes like 'kind=owner_next_step%' order by t.due_at,t.created_at limit 50`,
  );
  const history = current
    ? await db.execute(
        sql`select o.id,o.disposition,o.notes,o.next_step as "nextStep",o.created_at as "createdAt",r.id as "recordingId",r.summary from outbound_call_outcomes o left join call_records r on r.calling_operation_id=o.operation_id where o.handoff_id=${String(current["id"])}::uuid order by o.created_at desc limit 10`,
      )
    : [];
  const [health] = await db.execute(
    sql`select last_error as error,last_scan_at as "lastScanAt",(select count(*)::int from batchdialer_events where state='review') as review from batchdialer_integration where id='stonegate'`,
  );
  const members = input.managers
    ? await db.execute(
        sql`select id,name from team_members where active order by name limit 250`,
      )
    : [];
  const nextEligible = session
    ? await nextSessionHandoff({
        ...session,
        skipped_ids: [
          ...session.skipped_ids,
          ...(session.current_handoff_id ? [session.current_handoff_id] : []),
        ],
      })
    : null;
  return {
    nextEligible: nextEligible ?? null,
    items: items.slice(0, 50),
    nextOffset: items.length > 50 ? offset + 50 : null,
    session,
    current,
    operation,
    counts,
    nextSteps,
    history,
    members,
    health,
    features: callsFeatures(),
    suggestedCallbackAt: nextCallingWeekday().toISOString(),
  };
}
export async function lockCallingSession(
  tx: Tx,
  id: string,
  memberId: string,
  version: string | null,
) {
  const [row] = await tx.execute(
    sql`select * from outbound_call_sessions where id=${id}::uuid and member_id=${memberId}::uuid for update`,
  );
  if (!row || row["state"] === "ended")
    throw new TeamMutationFailure(
      "conflict",
      "This calling session has ended.",
    );
  if (version !== String(row["version"]))
    throw new TeamMutationFailure(
      "conflict",
      "The calling session changed. Refresh and try again.",
    );
  return row as CallingSessionRow;
}
export async function prepareCallingSession(
  tx: Tx,
  memberId: string,
  mode: "phone" | "browser",
) {
  const features = callsFeatures();
  if (!features[mode])
    throw new TeamMutationFailure(
      "forbidden",
      `${mode === "phone" ? "Phone" : "Headset"} calling is not enabled yet.`,
    );
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${"calling-member:" + memberId}))`,
  );
  const pending = await tx.execute(
    sql`select id from team_call_operations where agent_member_id=${memberId}::uuid and guard_released_at is null limit 1`,
  );
  if (pending.length)
    throw new TeamMutationFailure(
      "conflict",
      "Finish or reconcile your existing manual call before starting a session.",
    );
  const existing = await readCallingSession(memberId, tx);
  if (existing)
    throw new TeamMutationFailure(
      "conflict",
      "Resume or end your existing calling session first.",
    );
  const [member] = await tx.execute(
    sql`select phone_e164,active from team_members where id=${memberId}::uuid`,
  );
  if (
    !member?.["active"] ||
    (mode === "phone" && !callPhone(member["phone_e164"]))
  )
    throw new TeamMutationFailure(
      "invalid",
      "Set your calling phone in Access first.",
    );
  const [row] = await tx.execute(
    sql`insert into outbound_call_sessions(member_id,mode,agent_dispatched_at) values(${memberId}::uuid,${mode},now()) returning *`,
  );
  return row as CallingSessionRow;
}
export function sessionWebhook(
  path: string,
  requestKey: string,
  leg: "agent" | "customer",
) {
  const url = buildTwilioWebhookUrl(
    "/api/webhooks/twilio/call-session/" + path,
  );
  url.searchParams.set("requestKey", requestKey);
  url.searchParams.set("leg", leg);
  return url.toString();
}
export async function connectCallingPhone(session: CallingSessionRow) {
  const db = getDb();
  const [member] = await db.execute(
    sql`select phone_e164 from team_members where id=${session.member_id}::uuid and active`,
  );
  const phone = callPhone(member?.["phone_e164"]);
  if (!phone)
    throw new TeamMutationFailure(
      "invalid",
      "Your calling phone is unavailable.",
    );
  const result = await createTwilioProviderCall({
    to: phone,
    requestUrl: sessionWebhook("agent", session.agent_request_key, "agent"),
    statusCallbackUrl: sessionWebhook(
      "status",
      session.agent_request_key,
      "agent",
    ),
  });
  if (result.ok) {
    const rows = await db.execute(
      sql`update outbound_call_sessions set agent_call_sid=coalesce(agent_call_sid,${result.callSid}) where id=${session.id}::uuid and agent_request_key=${session.agent_request_key}::uuid and (agent_call_sid is null or agent_call_sid=${result.callSid}) and state not in ('paused','ended') returning id`,
    );
    if (!rows.length) await inspectOrEndTwilioCall(result.callSid, true);
  } else
    await db.execute(
      sql`update outbound_call_sessions set state=${result.certainty === "uncertain" ? "attention" : "paused"},last_error=${result.certainty === "uncertain" ? "Phone connection needs reconciliation; do not retry." : "Could not connect your phone. " + result.code},version=version+1 where id=${session.id}::uuid and agent_request_key=${session.agent_request_key}::uuid and state='connecting'`,
    );
  return result;
}
export function browserCallingToken(session: CallingSessionRow) {
  if (!callsFeatures().browser || session.mode !== "browser")
    throw new TeamMutationFailure(
      "forbidden",
      "Headset calling is not enabled.",
    );
  const key = process.env["TWILIO_VOICE_API_KEY_SID"],
    secret = process.env["TWILIO_VOICE_API_KEY_SECRET"],
    account = process.env["TWILIO_ACCOUNT_SID"],
    app = process.env["TWILIO_VOICE_APP_SID"];
  if (
    !key?.match(/^SK[\da-f]{32}$/i) ||
    !secret ||
    !account?.match(/^AC[\da-f]{32}$/i) ||
    !app?.match(/^AP[\da-f]{32}$/i)
  )
    throw new TeamMutationFailure(
      "invalid",
      "Headset calling needs Twilio configuration.",
    );
  const now = Math.floor(Date.now() / 1000),
    identity = "stonegate_" + session.member_id.replace(/-/g, "");
  const enc = (v: unknown) =>
    Buffer.from(JSON.stringify(v)).toString("base64url");
  const header = enc({ typ: "JWT", alg: "HS256", cty: "twilio-fpa;v=1" });
  const body = enc({
    jti: key + "-" + randomUUID(),
    iss: key,
    sub: account,
    iat: now,
    nbf: now - 5,
    exp: now + 900,
    grants: { identity, voice: { outgoing: { application_sid: app } } },
  });
  const signature = createHmac("sha256", secret)
    .update(header + "." + body)
    .digest("base64url");
  return {
    token: header + "." + body + "." + signature,
    requestKey: session.agent_request_key,
    identity,
    expiresAt: (now + 900) * 1000,
  };
}
export async function nextSessionHandoff(
  session: CallingSessionRow,
  preferredId?: string,
) {
  const skipped = session.skipped_ids ?? [];
  const [row] = await getDb().execute(
    sql`select ${handoffSelect} from ${handoffJoin} where ${callable} and t.assigned_to=${session.member_id} and t.due_at<=now() and not exists(select 1 from jsonb_array_elements_text(${JSON.stringify(skipped)}::jsonb) skipped(value) where skipped.value=h.id::text) and (${preferredId ?? null}::uuid is null or h.id=${preferredId ?? null}::uuid) order by case when h.kind='callback' then 0 when h.kind='handoff' then 1 else 2 end,t.due_at,h.created_at,h.id limit 1`,
  );
  return row;
}
export async function saveCallOutcome(
  tx: Tx,
  mutation: TeamMutationContext,
  taskId: string,
  input: CallOutcome,
) {
  const memberId = mutation.actor.id!;
  const [identity] = await tx.execute(
    sql`select calling_session_id from team_call_operations where id=${input.operationId}::uuid and actor_member_id=${memberId}::uuid and task_id=${taskId}::uuid`,
  );
  if (!identity?.["calling_session_id"])
    throw new TeamMutationFailure(
      "invalid",
      "Choose a call from your current session.",
    );
  const [session] = await tx.execute(
    sql`select * from outbound_call_sessions where id=${z.string().uuid().parse(identity["calling_session_id"])}::uuid and member_id=${memberId}::uuid for update`,
  );
  if (!session || session["current_operation_id"] !== input.operationId)
    throw new TeamMutationFailure(
      "conflict",
      "This call outcome is already saved or the session changed.",
    );
  const [h] = await tx.execute(
    sql`select h.*,t.assigned_to,a.name as business from outbound_call_handoffs h join crm_tasks t on t.id=h.task_id join partner_accounts a on a.id=h.company_id where h.task_id=${taskId}::uuid for update of h,t`,
  );
  if (
    !h ||
    h["assigned_to"] !== memberId ||
    String(h["version"]) !== mutation.expectedVersion
  )
    throw new TeamMutationFailure(
      "conflict",
      "The handoff changed. Refresh before saving.",
    );
  const [operation] = await tx
    .select()
    .from(teamCallOperations)
    .where(eq(teamCallOperations.id, input.operationId));
  if (
    !operation ||
    !(
      ["succeeded", "failed"].includes(operation.state) ||
      (operation.state === "reconciliation_required" &&
        operation.guardReleasedAt &&
        operation.terminalOutcome)
    ) ||
    operation.terminalOutcome === "not_dispatched"
  )
    throw new TeamMutationFailure(
      "conflict",
      "Wait for the customer call to end before saving its outcome.",
    );
  const [blocked] = await tx.execute(
    sql`select id from contacts where id=${operation.contactId}::uuid and (do_not_contact or deleted_at is not null or exists(select 1 from outbound_phone_restrictions where phone_e164=${String(h["phone_e164"])} and reason='dnc'))`,
  );
  if (blocked && !["dnc", "not_interested"].includes(input.disposition))
    throw new TeamMutationFailure(
      "conflict",
      "This contact is now suppressed. Close the handoff without scheduling another call.",
    );
  let plan: ReturnType<typeof planCallOutcome>;
  try {
    plan = planCallOutcome(input, Number(h["unanswered_attempts"]));
  } catch (e) {
    throw new TeamMutationFailure(
      "invalid",
      e instanceof Error ? e.message : "Invalid callback time",
    );
  }
  await tx
    .update(crmTasks)
    .set({
      status: "completed",
      notes: `kind=outbound\n${input.disposition}\n${input.notes}`,
      updatedAt: new Date(),
    })
    .where(eq(crmTasks.id, taskId));
  let nextTaskId: string | null = null;
  if (plan.nextKind || plan.nextStep) {
    const [next] = await tx
      .insert(crmTasks)
      .values({
        contactId: operation.contactId,
        partnerAccountId: String(h["company_id"]),
        assignedTo: memberId,
        status: "open",
        dueAt: plan.callbackAt ?? new Date(),
        title:
          plan.nextStep === "quote"
            ? `Prepare quote — ${z.string().parse(h["business"])}`
            : plan.nextStep === "meeting"
              ? `Arrange meeting — ${z.string().parse(h["business"])}`
              : `Call ${z.string().parse(h["business"])}`,
        notes: plan.nextStep
          ? `kind=owner_next_step\nstep=${plan.nextStep}\n${input.notes}`
          : `kind=outbound\ncampaign=batchdialer\n${input.notes}`,
      })
      .returning({ id: crmTasks.id });
    nextTaskId = next!.id;
  }
  if (input.disposition === "dnc") {
    await tx
      .update(contacts)
      .set({ doNotContact: true, updatedAt: new Date() })
      .where(eq(contacts.id, operation.contactId));
    await suppressBatchPhone(tx, String(h["phone_e164"]), "owner:" + memberId);
    await tx.execute(
      sql`update outbound_call_handoffs set state='closed',version=version+1,updated_at=now() where contact_id=${operation.contactId}::uuid and state<>'closed'`,
    );
    await tx.execute(
      sql`update crm_tasks set status='completed',updated_at=now() where id in(select task_id from outbound_call_handoffs where contact_id=${operation.contactId}::uuid)`,
    );
    if (h["source_id"])
      await tx.insert(crmTasks).values({
        contactId: operation.contactId,
        partnerAccountId: String(h["company_id"]),
        assignedTo: memberId,
        title: `Update BatchDialer DNC — ${z.string().parse(h["business"])}`,
        status: "open",
        dueAt: new Date(),
        notes: `kind=owner_next_step\nstep=batch_dnc\nBatchDialer contact ${z.string().parse(h["source_id"])}. Mark Do not contact. Automatic write-back remains disabled until field-preserving updates have been verified.`,
      });
  }
  if (input.disposition === "wrong_number")
    await tx.execute(
      sql`insert into outbound_phone_restrictions(phone_e164,contact_id,reason,source) values(${String(h["phone_e164"])},${operation.contactId}::uuid,'wrong_number',${"owner:" + memberId}) on conflict do nothing`,
    );
  const state = plan.review ? "review" : plan.nextKind ? "open" : "closed";
  await tx.execute(
    sql`update outbound_call_handoffs set task_id=coalesce(${plan.nextKind ? nextTaskId : null}::uuid,task_id),state=${state},kind=coalesce(${plan.nextKind},kind),review_reason=${plan.review ? (input.disposition === "wrong_number" ? "Correct the phone number" : "Three unanswered attempts") : null},unanswered_attempts=${plan.attempts},version=version+1,updated_at=now() where id=${String(h["id"])}::uuid`,
  );
  await tx.execute(
    sql`insert into outbound_call_outcomes(operation_id,handoff_id,task_id,member_id,disposition,notes,next_step,next_task_id) values(${operation.id}::uuid,${String(h["id"])}::uuid,${taskId}::uuid,${memberId}::uuid,${input.disposition},${input.notes},${input.nextStep ?? null},${nextTaskId}::uuid)`,
  );
  await tx.execute(
    sql`update team_call_operation_task_intents set effect='completed',effect_at=now() where call_operation_id=${operation.id}::uuid and task_id=${taskId}::uuid and effect='pending'`,
  );
  await tx.insert(companyNotes).values({
    accountId: String(h["company_id"]),
    authorId: memberId,
    body: `Call: ${input.disposition.replace(/_/g, " ")}${input.nextStep ? " · " + input.nextStep : ""}\n${input.notes}`,
  });
  const sessionState =
    session["agent_joined_at"] &&
    session["state"] !== "paused" &&
    session["state"] !== "attention"
      ? "ready"
      : "paused";
  await tx.execute(
    sql`update outbound_call_sessions set current_handoff_id=null,current_operation_id=null,draft_notes='',draft_version=draft_version+1,state=${sessionState},version=version+1,last_activity_at=now() where id=${String(session["id"])}::uuid`,
  );
  return { saved: true, taskId, nextTaskId, sessionId: session["id"] };
}

export async function stopSessionAudio(session: CallingSessionRow) {
  const db = getDb();
  if (session.current_operation_id) {
    const [op] = await db.execute(
      sql`select provider_operation_id from team_call_operations where id=${session.current_operation_id}::uuid and guard_released_at is null`,
    );
    if (op?.["provider_operation_id"]) {
      const stopped = await inspectOrEndTwilioCall(
        z.string().parse(op["provider_operation_id"]),
        true,
      );
      if (!stopped.ok) return stopped;
    }
  }
  if (session.agent_call_sid)
    return inspectOrEndTwilioCall(session.agent_call_sid, true);
  return { ok: true as const, status: "completed" };
}
