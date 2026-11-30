import type { AlertCandidate, AlertRow } from "./rows";
import { randomUUID } from "node:crypto";
import { getDatabasePool } from "./db";
import { getTwilioConfiguration, TWILIO_MESSAGE_SID } from "./sms-provider";
import { createSms, fetchSms, TwilioProviderError } from "./sms-provider";
import { TwilioWebhookError } from "./sms-provider";
import { transaction, reserve } from "./service";
import { alertText } from "./contract";
import { freshOpportunityOrder } from "./collection-policy";
export async function runAlert(now = new Date()) {
  const config = getTwilioConfiguration();
  if (!config.enabled || !config.ready) return false;
  const pool = getDatabasePool();
  await pool.query(
    "UPDATE intelligence_alerts SET status='unknown',error_code='send_unknown' WHERE status='sending' AND updated_at<now()-interval '2 minutes'",
  );
  const job = await transaction(async (db) => {
    const o = (
      await db.query<AlertCandidate>(
        `SELECT o.*,s.recipient_user_id,s.recipient_phone,s.daily_alert_limit FROM intelligence_opportunities o
 JOIN intelligence_settings s ON s.workspace_id=o.workspace_id AND s.enabled AND s.alerts_enabled

 JOIN team_members m ON m.id=s.recipient_user_id AND m.active

 WHERE $1::text<>'' AND o.qualification_status='completed' AND o.score>=s.minimum_score AND o.qualification->>'category'<>'irrelevant' AND o.status IN ('new','reviewed')
 AND o.created_at>now()-interval '1 day' AND s.recipient_phone<>'' AND s.recipient_phone<>$2
 AND EXISTS(SELECT 1 FROM intelligence_sources g WHERE g.id=o.source_id AND g.enabled)
 AND NOT EXISTS(SELECT 1 FROM intelligence_alerts a WHERE a.opportunity_id=o.id)
 AND NOT EXISTS(SELECT 1 FROM contacts c WHERE c.phone_e164=s.recipient_phone AND c.do_not_contact)
 AND (s.daily_alert_limit IS NULL OR (SELECT count(*) FROM intelligence_alerts a WHERE a.workspace_id=o.workspace_id AND (a.created_at AT TIME ZONE 'America/New_York')::date=($3::timestamptz AT TIME ZONE 'America/New_York')::date)<s.daily_alert_limit)
 ORDER BY ${freshOpportunityOrder} LIMIT 1 FOR UPDATE OF o,s SKIP LOCKED`,
        [config.accountSid, config.phoneNumber, now.toISOString()],
      )
    ).rows[0];
    if (!o) return null;
    // The selecting statement may have started before another sender committed. With the
    // opportunity/settings locks now held, use a fresh snapshot before reserving or sending.
    const gate = (
      await db.query(
        `SELECT EXISTS(SELECT 1 FROM intelligence_alerts WHERE opportunity_id=$1) AS already,
 (SELECT count(*) FROM intelligence_alerts WHERE workspace_id=$2 AND (created_at AT TIME ZONE 'America/New_York')::date=($3::timestamptz AT TIME ZONE 'America/New_York')::date) AS today`,
        [o["id"], o["workspace_id"], now.toISOString()],
      )
    ).rows[0];
    if (
      !gate ||
      gate["already"] ||
      (o["daily_alert_limit"] !== null &&
        Number(gate["today"]) >= o["daily_alert_limit"])
    )
      return null;
    const text = alertText(
      `${o["score"]}/100 - ${o["qualification"].title}`,
      o["draft"],
      o["post_url"],
      `${config.baseUrl}/team/sales/intelligence?opportunity=${o["id"]}`,
    );
    if (text.length > 600) return null;
    const spend = await reserve(db, o["workspace_id"], "sms", 500000);
    if (!spend) return null;
    const id = randomUUID();
    await db.query(
      `INSERT INTO intelligence_alerts(id,workspace_id,opportunity_id,recipient_user_id,recipient_phone,status,body,account_sid,sender_phone,spend_id) VALUES($1,$2,$3,$4,$5,'sending',$6,$7,$8,$9)`,
      [
        id,
        o["workspace_id"],
        o["id"],
        o["recipient_user_id"],
        o["recipient_phone"],
        text,
        config.accountSid,
        config.phoneNumber,
        spend,
      ],
    );
    return { id, phone: o["recipient_phone"], text };
  });
  if (!job) return false;
  try {
    const r = await createSms({
      from: config.phoneNumber,
      to: job["phone"],
      text: job.text,
      attemptId: job["id"],
    });
    if (
      r.accountSid !== config.accountSid ||
      r.from !== config.phoneNumber ||
      r.to !== job["phone"]
    )
      throw Error("identity");
    await pool.query(
      "UPDATE intelligence_alerts SET provider_sid=$2,status=$3,updated_at=now() WHERE id=$1 AND status IN ('sending','unknown') AND (provider_sid IS NULL OR provider_sid=$2)",
      [
        job["id"],
        r.sid,
        r["status"] === "delivered"
          ? "delivered"
          : ["failed", "undelivered"].includes(r["status"])
            ? "failed"
            : "accepted",
      ],
    );
  } catch (e) {
    await pool.query(
      "UPDATE intelligence_alerts SET status=$2,error_code='send_unconfirmed',updated_at=now() WHERE id=$1 AND status='sending'",
      [
        job["id"],
        e instanceof TwilioProviderError && e.outcome === "rejected"
          ? "failed"
          : "unknown",
      ],
    );
  }
  return true;
}
/** The shared route verifies the Twilio signature before dispatching here. */
export async function receiveIntelligenceAlertStatus(
  id: string,
  p: Record<string, string>,
) {
  const pool = getDatabasePool(),
    a = (
      await pool.query<AlertRow>(
        "SELECT * FROM intelligence_alerts WHERE id=$1",
        [id],
      )
    ).rows[0];
  if (!a) return false;
  const sid = p["MessageSid"] || p["SmsSid"] || "",
    status = p["MessageStatus"] || p["SmsStatus"] || "";
  if (
    !TWILIO_MESSAGE_SID.test(sid ?? "") ||
    ![
      "accepted",
      "queued",
      "sending",
      "sent",
      "delivered",
      "undelivered",
      "failed",
    ].includes(status)
  )
    throw new TwilioWebhookError(400, "invalid_alert_status");
  if (
    a["account_sid"] !== p["AccountSid"] ||
    (a["provider_sid"] && a["provider_sid"] !== sid) ||
    !["sending", "unknown", "accepted", "delivered", "failed"].includes(
      a["status"],
    )
  )
    throw new TwilioWebhookError(403, "alert_identity_mismatch");
  const identity =
    p["From"] && p["To"]
      ? { from: p["From"], to: p["To"], accountSid: p["AccountSid"] }
      : await fetchSms(sid);
  if (
    identity.accountSid !== a["account_sid"] ||
    identity.from !== a["sender_phone"] ||
    identity.to !== a["recipient_phone"]
  )
    throw new TwilioWebhookError(403, "alert_identity_mismatch");
  await pool.query(
    "UPDATE intelligence_alerts SET provider_sid=$2,status=$3,updated_at=now() WHERE id=$1 AND status IN ('sending','unknown','accepted') AND (provider_sid IS NULL OR provider_sid=$2)",
    [
      id,
      sid,
      status === "delivered"
        ? "delivered"
        : ["failed", "undelivered"].includes(status)
          ? "failed"
          : "accepted",
    ],
  );
  return true;
}
