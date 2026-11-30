import { inspectUnknownStart } from "./collection-recovery";
import type { RunRow, SettingsRow, SourceRow, OpportunityRow } from "./rows";
import { randomUUID } from "node:crypto";
import { getDatabasePool } from "./db";
import { transaction, reserve, lockSettings } from "./service";
import { apify, startCollection, qualifyPost } from "./provider";
import { normalizePost, facebookUrl, type Post } from "./contract";
import { serviceFacts } from "./qualification-policy";
import { runAlert } from "./alerts";
import { reconcileSmsCosts } from "./sms-costs";
import {
  collectionHours,
  collectionWindowOpen,
  nextCollectionAt,
  freshOpportunityOrder,
} from "./collection-policy";
type Source = {
  id: string;
  url: string;
};
const providerId = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Za-z0-9]{5,40}$/.test(v);
export async function importPost(
  workspaceId: string,
  source: Source,
  raw: unknown,
) {
  const p = normalizePost(raw, source.url);
  const result = await getDatabasePool().query(
    `INSERT INTO intelligence_opportunities(id,workspace_id,source_id,source_key,post_url,original_text,author_name,author_id,comments,posted_at,time_verified)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11) ON CONFLICT(workspace_id,source_key) DO UPDATE SET comments=CASE WHEN intelligence_opportunities.qualification->'assessment'->>'sourceCommentId' IS NOT NULL AND NOT(EXCLUDED.comments @> jsonb_build_array(jsonb_build_object('id',intelligence_opportunities.qualification->'assessment'->>'sourceCommentId'))) THEN EXCLUDED.comments || COALESCE((SELECT jsonb_agg(c) FROM jsonb_array_elements(intelligence_opportunities.comments)c WHERE c->>'id'=intelligence_opportunities.qualification->'assessment'->>'sourceCommentId'),'[]'::jsonb) ELSE EXCLUDED.comments END,updated_at=now() RETURNING (xmax=0) AS inserted`,
    [
      randomUUID(),
      workspaceId,
      source["id"],
      p.key,
      p.url,
      p.text,
      p.authorName,
      p.authorId,
      JSON.stringify(p.comments),
      p.postedAt,
      p.timeVerified,
    ],
  );
  return result.rows[0]?.["inserted"] as boolean;
}
export async function collect() {
  const pool = getDatabasePool();
  // Expired creation leases are uncertain, never an excuse for a second charged POST.
  await pool.query(
    "UPDATE intelligence_runs SET status='unknown',error_code='collection_start_unknown',updated_at=now() WHERE status='starting' AND lease_until<now()",
  );

  // Resolve an old uncertain start from complete provider history before allowing another paid run.
  const held = (
    await pool.query<{
      id: string;
      workspace_id: string;
      spend_id: string;
      created_at: Date | string;
      source_snapshot: Source[];
    }>(
      "SELECT id,workspace_id,spend_id,created_at,source_snapshot FROM intelligence_runs WHERE status='unknown' AND provider_id IS NULL AND created_at<now()-interval '1 hour' ORDER BY created_at LIMIT 1",
    )
  ).rows[0];
  if (held && process.env["APIFY_API_TOKEN"]) {
    const result = await inspectUnknownStart(
      held.created_at,
      held.source_snapshot.map((s) => s.url),
      (path) => apify(path),
    ).catch(() => null);
    if (result)
      await transaction(async (db) => {
        await lockSettings(db, held.workspace_id);
        const current = (
          await db.query(
            "SELECT id FROM intelligence_runs WHERE id=$1 AND status='unknown' AND provider_id IS NULL FOR UPDATE",
            [held.id],
          )
        ).rows[0];
        if (!current) return;
        if (result.kind === "found") {
          if (
            (
              await db.query(
                "SELECT 1 FROM intelligence_runs WHERE provider_id=$1",
                [result.providerId],
              )
            ).rowCount
          )
            return;
          await db.query(
            "UPDATE intelligence_runs SET provider_id=$2,dataset_id=$3,status='running',error_code=NULL,lease_until=NULL,updated_at=now() WHERE id=$1",
            [held.id, result.providerId, result.datasetId],
          );
        } else {
          await db.query(
            "UPDATE intelligence_spend SET reserved_micros=0,actual_micros=0 WHERE id=$1",
            [held.spend_id],
          );
          await db.query(
            "UPDATE intelligence_runs SET status='failed',error_code='collection_start_not_created',lease_until=NULL,updated_at=now() WHERE id=$1",
            [held.id],
          );
        }
      });
  }

  const job = await transaction(async (db) => {
    const row = (
      await db.query<RunRow>(
        `SELECT r.* FROM intelligence_runs r JOIN intelligence_settings s ON s.workspace_id=r.workspace_id WHERE r.status IN ('running','importing') AND (r.lease_until IS NULL OR r.lease_until<now()) ORDER BY r.created_at LIMIT 1 FOR UPDATE OF r SKIP LOCKED`,
      )
    ).rows[0];
    if (row) {
      row["token"] = randomUUID();
      await db.query(
        "UPDATE intelligence_runs SET lease_token=$2,lease_until=now()+interval '2 minutes' WHERE id=$1",
        [row["id"], row["token"]],
      );
      return row;
    }
    if (!process.env["APIFY_API_TOKEN"]) return null;
    const s = (
      await db.query<SettingsRow>(
        `SELECT s.* FROM intelligence_settings s WHERE s.enabled AND s.next_run_at<=now() AND EXISTS(SELECT 1 FROM intelligence_sources g WHERE g.workspace_id=s.workspace_id AND g.enabled) AND NOT EXISTS(SELECT 1 FROM intelligence_runs r WHERE r.workspace_id=s.workspace_id AND r.status IN ('starting','running','importing','unknown')) ORDER BY s.next_run_at LIMIT 1 FOR UPDATE OF s SKIP LOCKED`,
      )
    ).rows[0];
    if (!s) return null;
    const now = new Date();
    await db.query(
      "UPDATE intelligence_settings SET next_run_at=$2 WHERE workspace_id=$1",
      [s["workspace_id"], nextCollectionAt(now, s["interval_minutes"])],
    );
    if (!collectionWindowOpen(now, s["interval_minutes"])) return null;
    const spend = await reserve(db, s["workspace_id"], "collection", 500000);
    if (!spend) return null;
    const groups = (
      await db.query<SourceRow>(
        `SELECT g.id,g.url,(SELECT max(r.created_at) FROM intelligence_runs r WHERE r.workspace_id=g.workspace_id AND r.status='completed' AND r.source_snapshot @> jsonb_build_array(jsonb_build_object('id',g.id::text))) AS checkpoint FROM intelligence_sources g WHERE g.workspace_id=$1 AND g.enabled ORDER BY g.id LIMIT 100`,
        [s["workspace_id"]],
      )
    ).rows;
    const hours = collectionHours(
      groups.map((g) => g["checkpoint"]),
      now,
    );
    const sources = groups.map(({ id, url }) => ({ id, url })) as Source[];
    // Rotate the first group so a capped batch does not always favor the same sources.
    const previous = (
      await db.query(
        "SELECT source_snapshot FROM intelligence_runs WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 1",
        [s["workspace_id"]],
      )
    ).rows[0]?.["source_snapshot"] as Source[] | undefined;
    const first = previous?.[0]?.["id"],
      index = sources.findIndex((source) => source["id"] === first);
    if (index >= 0) sources.push(...sources.splice(0, index + 1));
    const id = randomUUID(),
      token = randomUUID();
    await db.query(
      "INSERT INTO intelligence_runs(id,workspace_id,spend_id,source_snapshot,lease_token,lease_until,lookback_hours,new_posts,duplicate_posts) VALUES($1,$2,$3,$4::jsonb,$5,now()+interval '2 minutes',$6,0,0)",
      [id, s["workspace_id"], spend, JSON.stringify(sources), token, hours],
    );
    return {
      id,
      workspace_id: s["workspace_id"],
      status: "starting",
      provider_id: null,
      dataset_id: null,
      item_offset: 0,
      new_posts: 0,
      duplicate_posts: 0,
      imported: 0,
      created_at: now,
      lease_token: token,
      source_snapshot: sources,
      spend_id: spend,
      token,
      lookback_hours: hours,
    };
  });
  if (!job) return false;
  const sources = job["source_snapshot"] as Source[];
  try {
    if (job["status"] === "starting") {
      const r = await startCollection(
        sources.map((s) => s.url),
        job["lookback_hours"],
      );
      if (!providerId(r?.["id"]) || !providerId(r?.defaultDatasetId))
        throw Error("invalid_provider_identity");
      await pool.query(
        "UPDATE intelligence_runs SET provider_id=$2,dataset_id=$3,status='running',lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$4 AND status IN ('starting','unknown')",
        [job["id"], r["id"], r.defaultDatasetId, job["token"]],
      );
      return true;
    }
    if (!providerId(job["provider_id"]) || !providerId(job["dataset_id"]))
      throw Error("invalid_provider_identity");
    if (job["status"] === "running") {
      const r = (await apify(`actor-runs/${job["provider_id"]}`)).data;
      if (
        r?.["id"] !== job["provider_id"] ||
        r?.defaultDatasetId !== job["dataset_id"]
      )
        throw Error("invalid_provider_identity");
      if (
        ["READY", "RUNNING", "ABORTING", "TIMING-OUT"].includes(r["status"])
      ) {
        await pool.query(
          "UPDATE intelligence_runs SET lease_until=NULL WHERE id=$1 AND lease_token=$2",
          [job["id"], job["token"]],
        );
        return true;
      }
      if (
        !["SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"].includes(r["status"])
      )
        throw Error("unknown_provider_status");
      // Only release the unused reservation when the provider confirms a final cost.
      await transaction(async (db) => {
        await lockSettings(db, job["workspace_id"]);
        if (
          typeof r.usageTotalUsd === "number" &&
          Number.isFinite(r.usageTotalUsd) &&
          r.usageTotalUsd >= 0
        ) {
          const cost = Math.ceil(r.usageTotalUsd * 1e6);
          await db.query(
            "UPDATE intelligence_spend SET reserved_micros=$2,actual_micros=$2 WHERE id=$1",
            [job["spend_id"], cost],
          );
          if (cost > 500000)
            await db.query(
              "UPDATE intelligence_settings SET enabled=false,revision=revision+1 WHERE workspace_id=$1",
              [job["workspace_id"]],
            );
        }
        await db.query(
          "UPDATE intelligence_runs SET status=$3,error_code=$4,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
          [
            job["id"],
            job["token"],
            r["status"] === "SUCCEEDED" ? "importing" : "failed",
            r["status"] !== "SUCCEEDED"
              ? "provider_run_failed"
              : typeof r.usageTotalUsd !== "number" || r.usageTotalUsd >= 0.49
                ? "collection_coverage_uncertain"
                : null,
          ],
        );
      });
      return true;
    }
    const offset = Number(job["item_offset"]),
      limit = Math.min(100, 500 - offset);
    const rows = await apify<unknown[]>(
      `datasets/${job["dataset_id"]}/items?format=json&clean=true&offset=${offset}&limit=${limit}`,
    );
    if (!Array.isArray(rows) || rows.length > limit)
      throw Error("invalid_dataset");
    let imported = 0,
      rejected = 0,
      newPosts = 0;
    const counts = new Map<string, number>();
    for (const raw of rows) {
      let source: Source | undefined;
      try {
        const value =
          raw && typeof raw === "object"
            ? (raw as Record<string, unknown>)
            : {};
        const rawUrl = value["inputUrl"] || value["facebookUrl"];
        if (typeof rawUrl !== "string") throw Error("source_url_missing");
        const input = facebookUrl(rawUrl, true);
        source = sources.find((s) => s.url === input);
      } catch {
        /* A malformed source is counted as rejected below. */
      }
      if (!source) {
        rejected++;
        continue;
      }
      counts.set(source["id"], (counts.get(source["id"]) || 0) + 1);
      // A group paused while a collection was running no longer imports new opportunities.
      if (
        !(
          await pool.query(
            "SELECT 1 FROM intelligence_sources WHERE workspace_id=$1 AND id=$2 AND enabled",
            [job["workspace_id"], source["id"]],
          )
        ).rowCount
      )
        continue;
      try {
        if (await importPost(job["workspace_id"], source, raw)) newPosts++;
        imported++;
      } catch (e) {
        if (
          e instanceof Error &&
          (e.message.includes("Post") ||
            e.message.includes("URL") ||
            e.message.includes("post") ||
            e.name === "ZodError")
        )
          rejected++;
        else throw e;
      }
    }
    const done = rows.length < limit || offset + rows.length >= 500;
    // Full pages are conservatively incomplete too: a group's rows can straddle pages.
    const warning = rejected
      ? "some_rows_rejected"
      : rows.length === limit || [...counts.values()].some((n) => n >= 20)
        ? "collection_coverage_uncertain"
        : null;
    await pool.query(
      "UPDATE intelligence_runs SET item_offset=item_offset+$3,imported=imported+$4,status=$5,error_code=COALESCE($6,error_code),new_posts=COALESCE(new_posts,0)+$7,duplicate_posts=COALESCE(duplicate_posts,0)+$8,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
      [
        job["id"],
        job["token"],
        rows.length,
        imported,
        done ? "completed" : "importing",
        warning,
        newPosts,
        imported - newPosts,
      ],
    );
  } catch {
    await pool.query(
      "UPDATE intelligence_runs SET status=$3,error_code=$4,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
      [
        job["id"],
        job["token"],
        job["status"] === "starting" ? "unknown" : "failed",
        job["status"] === "starting"
          ? "collection_start_unknown"
          : "collection_read_failed",
      ],
    );
  }
  return true;
}
export async function qualify() {
  if (!process.env["OPENAI_API_KEY"]) return false;
  const pool = getDatabasePool();
  await pool.query(
    "UPDATE intelligence_opportunities SET qualification_status='failed',error_code='qualification_unknown',lease_until=NULL WHERE qualification_status='working' AND lease_until<now()",
  );
  const job = await transaction(async (db) => {
    const o = (
      await db.query<OpportunityRow>(
        `SELECT o.*,s.focus,g.notes source_rules FROM intelligence_opportunities o JOIN intelligence_settings s ON s.workspace_id=o.workspace_id JOIN intelligence_sources g ON g.id=o.source_id AND g.enabled WHERE s.enabled AND o.qualification_status='pending' AND o.status<>'dismissed' ORDER BY ${freshOpportunityOrder} LIMIT 1 FOR UPDATE OF o SKIP LOCKED`,
      )
    ).rows[0];
    if (!o) return null;
    const spend = await reserve(db, o["workspace_id"], "ai", 10000);
    if (!spend) return null;
    const token = randomUUID();
    await db.query(
      "UPDATE intelligence_opportunities SET qualification_status='working',lease_token=$2,lease_until=now()+interval '2 minutes' WHERE id=$1",
      [o["id"], token],
    );
    return Object.assign(o, { token, spend });
  });
  if (!job) return false;
  const p: Post = {
    key: job["source_key"],
    url: job["post_url"],
    text: job["original_text"],
    authorName: job["author_name"],
    authorId: job["author_id"],
    postedAt: job["posted_at"]
      ? new Date(job["posted_at"]).toISOString()
      : null,
    timeVerified: job["time_verified"],
    comments: job["comments"],
  };
  try {
    const result = await qualifyPost(
        p,
        job["focus"] +
          "\nGroup rules/context: " +
          (job["source_rules"] || "Unknown") +
          "\n" +
          (await serviceFacts()),
      ),
      q = result["qualification"];
    await transaction(async (db) => {
      await lockSettings(db, job["workspace_id"]);
      if (result.costMicros !== null) {
        await db.query(
          "UPDATE intelligence_spend SET reserved_micros=$2,actual_micros=$2 WHERE id=$1",
          [job.spend, result.costMicros],
        );
        if (result.costMicros > 10000)
          await db.query(
            "UPDATE intelligence_settings SET enabled=false,revision=revision+1 WHERE workspace_id=$1",
            [job["workspace_id"]],
          );
      }
      await db.query(
        "UPDATE intelligence_opportunities SET qualification_status='completed',qualification=$3::jsonb,score=$4,draft=CASE WHEN revision=$6 THEN $5 ELSE draft END,revision=revision+1,error_code=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2 AND qualification_status='working'",
        [
          job["id"],
          job["token"],
          JSON.stringify(q),
          q["score"],
          q.suggestedComment,
          job["revision"],
        ],
      );
    });
  } catch {
    await pool.query(
      "UPDATE intelligence_opportunities SET qualification_status='failed',error_code='qualification_failed',updated_at=now() WHERE id=$1 AND lease_token=$2 AND qualification_status='working'",
      [job["id"], job["token"]],
    );
  }
  return true;
}
/** Bounded parallel qualification; the existing cron can drain another batch only after progress. */
export async function runIntelligenceWorker() {
  if (process.env["LEAD_INTELLIGENCE_ENABLED"] === "false")
    return { checked: 0, more: false };
  // Settle existing charges even when the workspace has paused collection/sending.
  await reconcileSmsCosts().catch(() => 0);
  const results = await Promise.allSettled([
    collect(),
    qualify(),
    qualify(),
    qualify(),
  ]);
  const alert = await runAlert().catch(() => false);
  return {
    checked:
      results.filter((r) => r["status"] === "fulfilled" && r.value).length +
      Number(alert),
    failed: results.filter((r) => r["status"] === "rejected").length,
    more: results
      .slice(1)
      .every((r) => r["status"] === "fulfilled" && r.value === true),
  };
}
