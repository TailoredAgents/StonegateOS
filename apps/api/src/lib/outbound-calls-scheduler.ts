import { z } from "zod";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { inspectOrEndTwilioCall } from "./twilio-provider";
import {
  handleCallingCustomerStatus,
  quarantineStaleManualCalls,
} from "./manual-call-callbacks";
import { stopSessionAudio, type CallingSessionRow } from "./outbound-calls";

/** Independent of enable flags: disabling new calls must still clean up old audio. */
export async function sweepCallingSessions() {
  const db = getDb();
  const [installed] = await db.execute(
    sql`select to_regclass('public.outbound_call_sessions') as installed`,
  );
  if (!installed?.["installed"]) return;
  const idle = await db.transaction(async (tx) => {
    const rows = await tx.execute(
      sql`select s.* from outbound_call_sessions s where (s.state in ('ready','wrapup') and s.last_activity_at<now()-interval '5 minutes') or (s.state='connecting' and s.agent_dispatched_at<now()-interval '90 seconds') order by s.last_activity_at limit 5 for update skip locked`,
    );
    for (const s of rows)
      await tx.execute(
        sql`update outbound_call_sessions set state=${s["state"] === "connecting" && s["mode"] === "phone" && !s["agent_call_sid"] ? "attention" : "paused"},agent_joined_at=null,version=version+1,last_error=${s["state"] === "connecting" ? "Audio did not connect. Check the session before resuming." : "Session paused after five minutes between calls."} where id=${String(s["id"])}::uuid`,
      );
    return rows;
  });
  for (const raw of idle) {
    const s = raw as CallingSessionRow;
    const result = await stopSessionAudio(s);
    if (!result.ok)
      await db.execute(
        sql`update outbound_call_sessions set state='attention',last_error='Could not confirm audio termination. Hang up and check the session.',version=version+1 where id=${s.id}::uuid`,
      );
  }
  const pending = await db.execute(
    sql`select o.provider_request_key,o.provider_operation_id from team_call_operations o join outbound_call_sessions s on s.current_operation_id=o.id where o.state='active' and s.last_activity_at<now()-interval '45 seconds' order by o.updated_at limit 3`,
  );
  for (const op of pending) {
    if (!op["provider_operation_id"]) continue;
    const call = await inspectOrEndTwilioCall(
      z.string().parse(op["provider_operation_id"]),
    );
    if (
      call.ok &&
      ["completed", "busy", "failed", "no-answer", "canceled"].includes(
        call.status,
      )
    )
      await handleCallingCustomerStatus({
        db,
        requestKey: String(op["provider_request_key"]),
        callSid: z.string().parse(op["provider_operation_id"]),
        status: call.status,
        duration: null,
      });
  }
  await quarantineStaleManualCalls({ db, limit: 10 });
  await db.execute(
    sql`update outbound_call_sessions s set state='attention',last_error='This call needs provider reconciliation. No replacement call will be placed.',version=s.version+1 from team_call_operations o where s.current_operation_id=o.id and o.state='reconciliation_required' and o.guard_released_at is null and s.state not in ('attention','ended')`,
  );
  await db.execute(
    sql`update outbound_call_sessions s set state=case when s.agent_joined_at is not null then 'ready' else 'paused' end,current_operation_id=null,current_handoff_id=null,version=s.version+1 from team_call_operations o where s.current_operation_id=o.id and o.terminal_outcome='not_dispatched' and o.guard_released_at is not null and s.state<>'ended'`,
  );
  await db.execute(
    sql`update outbound_call_sessions s set state='paused',agent_joined_at=null,version=s.version+1,last_error='Call reconciled. Save its outcome before resuming.' from team_call_operations o where s.current_operation_id=o.id and o.state='reconciliation_required' and o.guard_released_at is not null and o.terminal_outcome<>'not_dispatched' and s.state='attention'`,
  );
  await db.execute(
    sql`delete from batchdialer_previews where expires_at<now()-interval '1 day'`,
  );
}
