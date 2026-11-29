import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { getCompanyProfilePolicy } from "./policy";
import { escapeTwilioXmlText as esc } from "./twilio-xml";
import { handleCallingCustomerStatus } from "./manual-call-callbacks";
import { sessionWebhook } from "./outbound-calls";

const hangup = "<Response><Hangup/></Response>";
const sidValid = (v: string) => /^CA[\da-f]{32}$/i.test(v);
const terminal = (v: string) =>
  ["completed", "busy", "failed", "no-answer", "canceled"].includes(v);
const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};
export async function callingAgentTwiml(key: string, form: FormData) {
  const db = getDb(),
    sid = text(form, "CallSid");
  if (!sidValid(sid)) return hangup;
  return db.transaction(async (tx) => {
    const [s] = await tx.execute(
      sql`select * from outbound_call_sessions where agent_request_key=${key}::uuid for update`,
    );
    if (
      !s ||
      ["ended", "paused", "attention"].includes(String(s["state"])) ||
      (s["agent_call_sid"] && s["agent_call_sid"] !== sid)
    )
      return hangup;
    if (
      s["mode"] === "browser" &&
      text(form, "From") !==
        "client:stonegate_" + String(s["member_id"]).replace(/-/g, "")
    )
      return hangup;
    await tx.execute(
      sql`update outbound_call_sessions set agent_call_sid=${sid} where id=${String(s["id"])}::uuid`,
    );
    const action = sessionWebhook("agent", key, "agent");
    if (s["mode"] === "phone" && text(form, "Digits") !== "1") {
      return `<Response><Gather numDigits="1" timeout="10" action="${esc(action)}" method="POST"><Say>Press 1 to start your Stonegate calling session.</Say></Gather><Hangup/></Response>`;
    }
    const callback = sessionWebhook("status", key, "agent");
    return `<Response><Dial><Conference participantLabel="agent" startConferenceOnEnter="true" endConferenceOnExit="true" maxParticipants="2" beep="false" waitUrl="" statusCallback="${esc(callback)}" statusCallbackMethod="POST" statusCallbackEvent="start end join leave">stonegate-${esc(key)}</Conference></Dial><Hangup/></Response>`;
  });
}
export async function callingCustomerTwiml(key: string, form: FormData) {
  const sid = text(form, "CallSid");
  if (!sidValid(sid)) return hangup;
  const [op] = await getDb().execute(
    sql`select o.*,s.agent_request_key,s.agent_joined_at,s.state as session_state,s.current_operation_id,c.do_not_contact,c.deleted_at from team_call_operations o join outbound_call_sessions s on s.id=o.calling_session_id join contacts c on c.id=o.contact_id where o.provider_request_key=${key}::uuid`,
  );
  if (
    !op ||
    op["current_operation_id"] !== op["id"] ||
    op["session_state"] !== "calling" ||
    !op["agent_joined_at"] ||
    op["do_not_contact"] ||
    op["deleted_at"] ||
    !["dispatched", "active"].includes(String(op["state"])) ||
    (op["provider_operation_id"] && op["provider_operation_id"] !== sid)
  )
    return hangup;
  const restrictions = await getDb().execute(
    sql`select id from outbound_phone_restrictions where phone_e164=${String(op["customer_phone_e164"])} and (contact_id is null or contact_id=${String(op["contact_id"])}::uuid) limit 1`,
  );
  if (restrictions.length) return hangup;
  await handleCallingCustomerStatus({
    db: getDb(),
    requestKey: key,
    callSid: sid,
    status: "answered",
    duration: null,
  });
  const profile = await getCompanyProfilePolicy();
  const notice = profile.outboundCallRecordingNotice?.trim().slice(0, 400);
  return `<Response>${notice ? "<Say>" + esc(notice) + "</Say>" : ""}<Dial><Conference participantLabel="${esc(String(op["id"]))}" startConferenceOnEnter="false" endConferenceOnExit="false" maxParticipants="2" beep="false" waitUrl="">stonegate-${esc(String(op["agent_request_key"]))}</Conference></Dial><Hangup/></Response>`;
}
export async function callingStatus(key: string, leg: string, form: FormData) {
  const sid = text(form, "CallSid"),
    status = text(form, "CallStatus"),
    event = text(form, "StatusCallbackEvent");
  if (leg === "customer") {
    if (!sidValid(sid)) return;
    await handleCallingCustomerStatus({
      db: getDb(),
      requestKey: key,
      callSid: sid,
      status,
      duration: form.has("CallDuration")
        ? Number(form.get("CallDuration"))
        : null,
    });
    return;
  }
  await getDb().transaction(async (tx) => {
    const [s] = await tx.execute(
      sql`select * from outbound_call_sessions where agent_request_key=${key}::uuid for update`,
    );
    if (!s || s["state"] === "ended") return;
    if (event) {
      if (
        event === "participant-join" &&
        sid === s["agent_call_sid"] &&
        s["state"] === "connecting"
      )
        await tx.execute(
          sql`update outbound_call_sessions set agent_joined_at=now(),state='ready',version=version+1,last_activity_at=now(),last_error=null where id=${String(s["id"])}::uuid`,
        );
      if (
        (event === "participant-leave" && sid === s["agent_call_sid"]) ||
        event === "conference-end"
      )
        await tx.execute(
          sql`update outbound_call_sessions set agent_joined_at=null,state=case when state='attention' then state else 'paused' end,version=version+1,last_error='Your audio connection ended. Save any pending outcome, then resume.' where id=${String(s["id"])}::uuid and state not in ('ended','paused')`,
        );
    } else if (
      sidValid(sid) &&
      (!s["agent_call_sid"] || s["agent_call_sid"] === sid)
    ) {
      if (terminal(status))
        await tx.execute(
          sql`update outbound_call_sessions set agent_call_sid=${sid},agent_joined_at=null,state='paused',version=version+1,last_error='Your phone connection ended.' where id=${String(s["id"])}::uuid and state not in ('ended','paused')`,
        );
      else
        await tx.execute(
          sql`update outbound_call_sessions set agent_call_sid=coalesce(agent_call_sid,${sid}) where id=${String(s["id"])}::uuid`,
        );
    }
  });
}
export async function callingRecording(key: string, form: FormData) {
  const sid = text(form, "CallSid"),
    recording = text(form, "RecordingSid");
  if (
    !sidValid(sid) ||
    !/^RE[\da-f]{32}$/i.test(recording) ||
    text(form, "RecordingStatus") !== "completed"
  )
    return;
  await getDb().transaction(async (tx) => {
    const [op] = await tx.execute(
      sql`select * from team_call_operations where provider_request_key=${key}::uuid and calling_session_id is not null and provider_operation_id=${sid}`,
    );
    if (!op) return;
    // Store identities, not a caller-supplied recording URL. The provider client retrieves audio.
    await tx.execute(
      sql`insert into call_records(call_sid,parent_call_sid,direction,mode,contact_id,assigned_to,calling_company_id,calling_operation_id,recording_sid) values(${sid},${sid},'outbound','team_manual',${String(op["contact_id"])}::uuid,${String(op["agent_member_id"])},${String(op["calling_company_id"])}::uuid,${String(op["id"])}::uuid,${recording}) on conflict(call_sid) do update set recording_sid=excluded.recording_sid,updated_at=now() where call_records.calling_operation_id=excluded.calling_operation_id`,
    );
  });
}
