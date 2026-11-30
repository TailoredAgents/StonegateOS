import type { AlertRow } from "./rows";
import { getDatabasePool } from "./db";
import { getTwilioConfiguration } from "./sms-provider";
import { fetchSmsCost } from "./sms-provider";
import { lockSettings, transaction } from "./service";
/** Read-only provider requests. Never creates/retries a message, even after a timeout. */
export async function reconcileSmsCosts() {
  const config = getTwilioConfiguration();
  if (!config.ready) return 0;
  const pool = getDatabasePool();
  // Also covers an old web instance committing during a rolling deployment.
  await pool.query(`UPDATE intelligence_alerts a SET spend_id=s.id FROM intelligence_spend s
 WHERE a.spend_id IS NULL AND s.kind='sms' AND s.workspace_id=a.workspace_id AND s.created_at=a.created_at
 AND NOT EXISTS(SELECT 1 FROM intelligence_alerts linked WHERE linked.spend_id=s.id)
 AND (SELECT count(*) FROM intelligence_spend x WHERE x.workspace_id=a.workspace_id AND x.kind='sms' AND x.created_at=a.created_at)=1
 AND (SELECT count(*) FROM intelligence_alerts x WHERE x.workspace_id=a.workspace_id AND x.created_at=a.created_at)=1`);
  const jobs = await transaction(async (db) => {
    const rows = (
      await db.query<AlertRow>(
        `SELECT a.* FROM intelligence_alerts a JOIN intelligence_spend s ON s.id=a.spend_id AND s.workspace_id=a.workspace_id
  WHERE a.account_sid=$1 AND a.provider_sid IS NOT NULL AND s.kind='sms' AND s.actual_micros IS NULL
  AND (a.cost_checked_at IS NULL OR a.cost_checked_at<now()-interval '15 minutes')
  ORDER BY a.cost_checked_at NULLS FIRST,a.created_at LIMIT 3 FOR UPDATE OF a SKIP LOCKED`,
        [config.accountSid],
      )
    ).rows;
    for (const row of rows)
      await db.query(
        "UPDATE intelligence_alerts SET cost_checked_at=now() WHERE id=$1",
        [row["id"]],
      );
    return rows;
  });
  await Promise.all(
    jobs.map(async (job) => {
      try {
        const r = await fetchSmsCost(job["provider_sid"]);
        if (
          r.sid !== job["provider_sid"] ||
          r.accountSid !== job["account_sid"] ||
          r.from !== job["sender_phone"] ||
          r.to !== job["recipient_phone"]
        )
          throw Error("identity");
        if (
          r.costMicros === null ||
          !["sent", "delivered", "undelivered", "failed", "canceled"].includes(
            r["status"],
          )
        ) {
          await pool.query(
            "UPDATE intelligence_alerts SET cost_error_code='price_pending' WHERE id=$1",
            [job["id"]],
          );
          return;
        }
        if (!Number.isSafeInteger(r.costMicros) || r.costMicros < 0)
          throw Error("invalid_cost");
        await transaction(async (db) => {
          await lockSettings(db, job["workspace_id"]);
          // Keep the original month. Repeated checks/callbacks cannot subtract twice.
          await db.query(
            "UPDATE intelligence_spend SET actual_micros=$3,reserved_micros=$3 WHERE id=$1 AND workspace_id=$2 AND kind='sms' AND actual_micros IS NULL",
            [job["spend_id"], job["workspace_id"], r.costMicros],
          );
          await db.query(
            "UPDATE intelligence_alerts SET cost_error_code=NULL,status=CASE WHEN status IN ('sending','unknown','accepted') THEN $2 ELSE status END WHERE id=$1",
            [
              job["id"],
              r.status === "delivered"
                ? "delivered"
                : ["undelivered", "failed", "canceled"].includes(r.status)
                  ? "failed"
                  : "accepted",
            ],
          );
          await db.query(
            `UPDATE intelligence_settings SET enabled=false,revision=revision+1 WHERE workspace_id=$1 AND monthly_limit_micros<
    (SELECT COALESCE(sum(reserved_micros),0) FROM intelligence_spend WHERE workspace_id=$1 AND month=date_trunc('month',now() AT TIME ZONE 'America/New_York')::date)`,
            [job["workspace_id"]],
          );
        });
      } catch {
        await pool.query(
          "UPDATE intelligence_alerts SET cost_error_code='price_check_failed' WHERE id=$1",
          [job["id"]],
        );
      }
    }),
  );
  return jobs.length;
}
