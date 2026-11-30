import type { SettingsRow, OpportunityRow, RunRow } from "./rows";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { transaction, WORKSPACE, type Database as PoolClient } from "./db";
export { transaction } from "./db";
import { TeamMutationFailure } from "@/lib/team-mutation";
import { permissionMatches, type PermissionContext } from "@/lib/permissions";
function hasPermission(permissions: string[], required: string) {
  return permissions.some((p) => permissionMatches(p, required));
}
export type DashboardContext = {
  workspace: {
    id: string;
  };
  user: {
    id: string;
  };
  permissions: PermissionContext;
};
export function serviceContext(
  permissions: PermissionContext,
): DashboardContext {
  return {
    workspace: { id: WORKSPACE },
    user: { id: permissions.principalId || "delegate" },
    permissions,
  };
}
async function insertAuditLog(
  db: PoolClient,
  input: {
    workspaceId: string;
    actorUserId: string;
    action: string;
    targetType: string;
    targetId?: string;
    metadata?: Record<string, unknown>;
  },
) {
  if (input.targetType === "intelligence_opportunity" && input.targetId)
    await db.query(
      `INSERT INTO intelligence_reviews(id,opportunity_id,actor_id,state) SELECT $1,id,$3,jsonb_build_object('status',status,'draft',draft,'notes',notes,'revision',revision) FROM intelligence_opportunities WHERE id=$2`,
      [randomUUID(), input.targetId, input.actorUserId],
    );
}
class AssistantError extends TeamMutationFailure {
  constructor(code: string, message: string, status = 422) {
    super(
      status === 403
        ? "forbidden"
        : status === 404
          ? "invalid"
          : status === 409
            ? "conflict"
            : "invalid",
      message,
    );
  }
}
import { normalizePhone } from "./phone";
const phoneSchema = z.string().transform(normalizePhone);
import { apify } from "./provider";
import { getTwilioConfiguration } from "./sms-provider";
import {
  facebookUrl,
  statuses,
  type Post,
  type Qualification,
} from "./contract";
export const defaults = {
  revision: 1,
  enabled: false,
  alerts_enabled: false,
  monthly_limit_micros: 50000000,
  minimum_score: 70,
  interval_minutes: 30,
  daily_alert_limit: null as number | null,
  recipient_user_id: "",
  recipient_phone: "",
  focus:
    "Local removal, cleanouts, demolition/debris and referral opportunities. Unknown scope/location warrants clarification, not invented promises.",
};
export type Settings = typeof defaults;
export type Opportunity = {
  id: string;
  source_id: string;
  post_url: string;
  original_text: string;
  author_name: string;
  author_id: string;
  comments: Post["comments"];
  posted_at: string | null;
  time_verified: boolean;
  qualification_status: string;
  qualification: Qualification | null;
  score: number | null;
  error_code: string | null;
  status: (typeof statuses)[number];
  draft: string;
  notes: string;
  revision: number;
  lead_id: string | null;
  sales_opportunity_id: string | null;
  created_at: string;
  source_name: string;
  alert_status: string | null;
  alert_cost_micros: number | null;
  alert_cost_error: string | null;
};
export function access(
  _db: PoolClient,
  c: DashboardContext,
  level: "read" | "write" | "admin" = "read",
) {
  const p = c.permissions;
  if (
    !p.authenticated ||
    !hasPermission(
      p.permissions,
      level === "read" ? "sales.read" : "sales.write",
    ) ||
    (level === "admin" && p.role !== "owner")
  )
    throw new AssistantError(
      "access_denied",
      "Your Stonegate role does not allow this action.",
      403,
    );
  return p.role === "owner"
    ? "owner"
    : hasPermission(p.permissions, "sales.write")
      ? "member"
      : "viewer";
}
export async function lockSettings(db: PoolClient, ws: string) {
  await db.query(
    "INSERT INTO intelligence_settings(workspace_id,interval_minutes) VALUES($1,30) ON CONFLICT DO NOTHING",
    [ws],
  );
  return (
    await db.query(
      "SELECT * FROM intelligence_settings WHERE workspace_id=$1 FOR UPDATE",
      [ws],
    )
  ).rows[0] as Settings;
}
/** All paid lanes lock the same workspace row before reserving. Unknown costs stay reserved. */
export async function reserve(
  db: PoolClient,
  ws: string,
  kind: "collection" | "ai" | "sms",
  micros: number,
) {
  const s = await lockSettings(db, ws);
  const used = Number(
    (
      await db.query(
        "SELECT COALESCE(sum(reserved_micros),0) total FROM intelligence_spend WHERE workspace_id=$1 AND month=date_trunc('month',now() AT TIME ZONE 'America/New_York')::date",
        [ws],
      )
    ).rows[0]?.["total"],
  );
  const dailyUsed = Number(
    (
      await db.query(
        "SELECT COALESCE(sum(reserved_micros),0) total FROM intelligence_spend WHERE workspace_id=$1 AND created_at >= ((now() AT TIME ZONE 'America/New_York')::date AT TIME ZONE 'America/New_York')",
        [ws],
      )
    ).rows[0]?.["total"] ?? 0,
  );
  if (
    !s.enabled ||
    dailyUsed + micros > 1500000 ||
    used + micros > Number(s["monthly_limit_micros"])
  )
    return null;
  const id = randomUUID();
  await db.query(
    "INSERT INTO intelligence_spend(id,workspace_id,month,kind,reserved_micros) VALUES($1,$2,date_trunc('month',now() AT TIME ZONE 'America/New_York')::date,$3,$4)",
    [id, ws, kind, micros],
  );
  return id;
}
export async function workspace(
  c: DashboardContext,
  page = 1,
  filter = "active",
  selected?: string,
) {
  return transaction(async (db) => {
    const role = access(db, c),
      ws = c.workspace["id"],
      admin = ["owner", "admin"].includes(role);
    const saved = (
      await db.query<SettingsRow>(
        "SELECT * FROM intelligence_settings WHERE workspace_id=$1",
        [ws],
      )
    ).rows[0];
    const previous = admin
      ? (
          await db.query<{ user_id: string; phone: string | null }>(
            "SELECT id user_id,phone_e164 phone FROM team_members WHERE active AND name ILIKE 'Jeffrey%' ORDER BY created_at LIMIT 1",
          )
        ).rows[0]
      : null;
    const settings: Settings = {
      ...defaults,
      ...saved,
      monthly_limit_micros: Number(
        saved?.["monthly_limit_micros"] ?? defaults["monthly_limit_micros"],
      ),
      recipient_user_id: admin
        ? (saved?.["recipient_user_id"] ?? previous?.["user_id"] ?? "")
        : "",
      recipient_phone: admin
        ? (saved?.["recipient_phone"] ?? previous?.["phone"] ?? "")
        : "",
    };
    const where =
      filter === "active"
        ? "o.status NOT IN ('dismissed','converted') AND (o.qualification IS NULL OR o.qualification->>'category'<>'irrelevant')"
        : filter === "all"
          ? "true"
          : "o.status=$2";
    const args = filter === "active" || filter === "all" ? [ws] : [ws, filter];
    const select = `SELECT o.*,s.name source_name,a.status alert_status,sp.actual_micros alert_cost_micros,a.cost_error_code alert_cost_error FROM intelligence_opportunities o JOIN intelligence_sources s ON s.id=o.source_id AND s.workspace_id=o.workspace_id LEFT JOIN intelligence_alerts a ON a.opportunity_id=o.id LEFT JOIN intelligence_spend sp ON sp.id=a.spend_id AND sp.workspace_id=o.workspace_id`;
    const items = (
      await db.query(
        `${select} WHERE o.workspace_id=$1 AND ${where} ORDER BY o.score DESC NULLS LAST,o.created_at DESC,o.id LIMIT 30 OFFSET $${args.length + 1}`,
        [...args, (page - 1) * 30],
      )
    ).rows;
    const detail = selected
      ? ((
          await db.query(`${select} WHERE o.workspace_id=$1 AND o.id=$2`, [
            ws,
            selected,
          ])
        ).rows[0] ?? null)
      : null;
    const count = Number(
      (
        await db.query(
          `SELECT count(*) n FROM intelligence_opportunities o WHERE o.workspace_id=$1 AND ${where}`,
          args,
        )
      ).rows[0]?.["n"],
    );
    const sources = (
      await db.query(
        "SELECT g.id,g.url,g.name,g.enabled,g.notes,g.research,r.created_at last_attempt_at,r.status last_status,r.error_code last_error FROM intelligence_sources g LEFT JOIN LATERAL (SELECT created_at,status,error_code FROM intelligence_runs WHERE workspace_id=g.workspace_id AND source_snapshot @> jsonb_build_array(jsonb_build_object('id',g.id::text)) ORDER BY created_at DESC LIMIT 1) r ON true WHERE g.workspace_id=$1 ORDER BY g.created_at,g.id",
        [ws],
      )
    ).rows as {
      id: string;
      url: string;
      name: string;
      enabled: boolean;
      notes: string;
      research: Record<string, unknown>;
      last_attempt_at: string | null;
      last_status: string | null;
      last_error: string | null;
    }[];
    const runs = (
      await db.query(
        "SELECT id,status,imported,new_posts,duplicate_posts,lookback_hours,error_code,created_at,provider_id FROM intelligence_runs WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 8",
        [ws],
      )
    ).rows;
    const spend = (
      await db.query(
        "SELECT COALESCE(sum(reserved_micros),0) total,COALESCE(sum(actual_micros),0) confirmed,COALESCE(sum(reserved_micros) FILTER(WHERE actual_micros IS NULL),0) pending FROM intelligence_spend WHERE workspace_id=$1 AND month=date_trunc('month',now() AT TIME ZONE 'America/New_York')::date",
        [ws],
      )
    ).rows[0];
    const used = Number(spend?.["total"]) / 1e6,
      confirmed = Number(spend?.["confirmed"]) / 1e6,
      pending = Number(spend?.["pending"]) / 1e6;
    const members = admin
      ? ((
          await db.query(
            "SELECT id,name,phone_e164 phone FROM team_members WHERE active ORDER BY name",
          )
        ).rows as {
          id: string;
          name: string;
          phone: string | null;
        }[])
      : [];
    return {
      settings,
      items: JSON.parse(JSON.stringify(items)) as Opportunity[],
      detail: detail
        ? (JSON.parse(JSON.stringify(detail)) as Opportunity)
        : null,
      count,
      sources,
      runs: JSON.parse(JSON.stringify(runs)) as {
        id: string;
        status: string;
        imported: number;
        new_posts: number | null;
        duplicate_posts: number | null;
        lookback_hours: number;
        error_code: string | null;
        created_at: string;
        provider_id: string | null;
      }[],
      dailyLimit: 1.5,
      dailyUsed:
        Number(
          (
            await db.query(
              "SELECT COALESCE(sum(reserved_micros),0) total FROM intelligence_spend WHERE workspace_id=$1 AND created_at >= ((now() AT TIME ZONE 'America/New_York')::date AT TIME ZONE 'America/New_York')",
              [ws],
            )
          ).rows[0]?.["total"] ?? 0,
        ) / 1e6,
      used,
      confirmed,
      pending,
      members,
      admin,
      canEdit: role !== "viewer",
      canConvert:
        hasPermission(c.permissions.permissions, "contacts.write") &&
        hasPermission(c.permissions.permissions, "pipeline.write"),
      configured: {
        worker: process.env["LEAD_INTELLIGENCE_ENABLED"] !== "false",
        apify: !!process.env["APIFY_API_TOKEN"]?.trim(),
        ai: !!process.env["OPENAI_API_KEY"]?.trim(),
        sms: getTwilioConfiguration().enabled,
      },
    };
  });
}
export type Workspace = Awaited<ReturnType<typeof workspace>>;
export const settingsSchema = z.object({
  revision: z.number().int().min(1),
  enabled: z.boolean(),
  alerts_enabled: z.boolean(),
  monthly_limit_micros: z.number().int().min(0).max(10000000000),
  minimum_score: z.number().int().min(0).max(100),
  interval_minutes: z.number().int().min(30).max(1440),
  daily_alert_limit: z.number().int().min(1).max(1000).nullable().default(null),
  recipient_user_id: z.string().max(200),
  recipient_phone: z.string().max(30),
  focus: z.string().trim().min(10).max(1500),
});
export async function saveSettings(c: DashboardContext, input: unknown) {
  const v = settingsSchema.parse(input);
  if (v["recipient_phone"])
    v["recipient_phone"] = phoneSchema.parse(v["recipient_phone"]);
  return transaction(async (db) => {
    access(db, c, "admin");
    const current = await lockSettings(db, c.workspace["id"]);
    if (current.revision !== v.revision)
      throw new AssistantError(
        "conflict",
        "Settings changed. Refresh before saving.",
        409,
      );
    if (
      v["recipient_user_id"] &&
      !z.string().uuid().safeParse(v["recipient_user_id"]).success
    )
      throw new AssistantError("recipient", "Choose a valid active teammate.");
    if (v.alerts_enabled && !getTwilioConfiguration().enabled)
      throw new AssistantError(
        "sender",
        "Configure Stonegate SMS and the review URL before enabling alerts.",
      );
    if (v.alerts_enabled && (!v["recipient_user_id"] || !v["recipient_phone"]))
      throw new AssistantError(
        "recipient",
        "Choose your receiving account and mobile number.",
      );
    if (
      v["recipient_user_id"] &&
      !(
        await db.query(
          "SELECT 1 FROM team_members WHERE id=$2::uuid AND active AND $1::uuid IS NOT NULL FOR SHARE",
          [c.workspace["id"], v["recipient_user_id"]],
        )
      ).rowCount
    )
      throw new AssistantError("recipient", "Choose an active teammate.");
    if (
      v["recipient_phone"] &&
      v["recipient_phone"] === getTwilioConfiguration().phoneNumber
    )
      throw new AssistantError(
        "recipient",
        "Use your mobile number, not the business sending number.",
      );
    if (
      v.enabled &&
      (process.env["LEAD_INTELLIGENCE_ENABLED"] === "false" ||
        !process.env["APIFY_API_TOKEN"]?.trim() ||
        !process.env["OPENAI_API_KEY"]?.trim())
    )
      throw new AssistantError(
        "setup",
        "Finish the server configuration before turning collection on.",
      );
    if (
      v.enabled &&
      !(
        await db.query(
          "SELECT 1 FROM intelligence_sources WHERE workspace_id=$1 AND enabled",
          [c.workspace["id"]],
        )
      ).rowCount
    )
      throw new AssistantError(
        "sources",
        "Add at least one public group first.",
      );
    await db.query(
      `UPDATE intelligence_settings SET revision=revision+1,enabled=$2,alerts_enabled=$3,monthly_limit_micros=$4,minimum_score=$5,interval_minutes=$6,recipient_user_id=NULLIF($7,'')::uuid,recipient_phone=$8,focus=$9,daily_alert_limit=$10,next_run_at=CASE WHEN interval_minutes<>$6 OR (NOT enabled AND $2) THEN LEAST(next_run_at,now()) ELSE next_run_at END,updated_at=now() WHERE workspace_id=$1`,
      [
        c.workspace["id"],
        v.enabled,
        v.alerts_enabled,
        v["monthly_limit_micros"],
        v.minimum_score,
        v["interval_minutes"],
        v["recipient_user_id"],
        v["recipient_phone"],
        v.focus,
        v["daily_alert_limit"],
      ],
    );
    await db.query(
      `UPDATE intelligence_alerts SET status='cancelled',updated_at=now() WHERE workspace_id=$1 AND status='queued' AND (NOT $2 OR NOT $3 OR recipient_user_id<>$4 OR recipient_phone<>$5)`,
      [
        c.workspace["id"],
        v.enabled,
        v.alerts_enabled,
        v["recipient_user_id"],
        v["recipient_phone"],
      ],
    );
    await insertAuditLog(db, {
      workspaceId: c.workspace["id"],
      actorUserId: c.user["id"],
      action: "intelligence.settings_saved",
      targetType: "integration",
      metadata: {
        enabled: v.enabled,
        alerts: v.alerts_enabled,
        limit: v["monthly_limit_micros"],
      },
    });
  });
}
export const sourceSchema = z.object({
  id: z.string().uuid().optional(),
  url: z.string().max(300),
  name: z.string().trim().min(1).max(100),
  enabled: z.boolean(),
  notes: z.string().max(4000).optional(),
  research: z
    .record(z.unknown())
    .refine(
      (v) => JSON.stringify(v).length <= 16000,
      "Research metadata too large",
    )
    .optional(),
});
export async function source(c: DashboardContext, input: unknown) {
  const v = sourceSchema.parse(input);
  let url: string;
  try {
    url = facebookUrl(v.url, true);
  } catch {
    throw new AssistantError(
      "source",
      "Enter a direct public Facebook group URL.",
    );
  }
  return transaction(async (db) => {
    access(db, c, "admin");
    await lockSettings(db, c.workspace["id"]);
    if (v["id"]) {
      const r = await db.query(
        "UPDATE intelligence_sources SET name=$3,enabled=$4,notes=COALESCE($5,notes),research=COALESCE($6::jsonb,research) WHERE workspace_id=$1 AND id=$2 RETURNING id",
        [
          c.workspace["id"],
          v["id"],
          v.name,
          v.enabled,
          v.notes ?? null,
          v.research ? JSON.stringify(v.research) : null,
        ],
      );
      if (!r.rowCount)
        throw new AssistantError("not_found", "Group unavailable.", 404);
      await insertAuditLog(db, {
        workspaceId: c.workspace["id"],
        actorUserId: c.user["id"],
        action: "intelligence.source_updated",
        targetType: "intelligence_source",
        targetId: v["id"],
        metadata: { enabled: v.enabled },
      });
      return;
    }
    const n = Number(
      (
        await db.query(
          "SELECT count(*) n FROM intelligence_sources WHERE workspace_id=$1",
          [c.workspace["id"]],
        )
      ).rows[0]?.["n"],
    );
    if (n >= 100)
      throw new AssistantError(
        "limit",
        "This source list supports up to 100 groups; review coverage and budget before expanding.",
      );
    await db.query(
      "INSERT INTO intelligence_sources(id,workspace_id,url,name,enabled,notes,research) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT(workspace_id,url) DO NOTHING",
      [
        randomUUID(),
        c.workspace["id"],
        url,
        v.name,
        v.enabled,
        v.notes || "",
        JSON.stringify(v.research || {}),
      ],
    );
    await insertAuditLog(db, {
      workspaceId: c.workspace["id"],
      actorUserId: c.user["id"],
      action: "intelligence.source_added",
      targetType: "intelligence_source",
    });
  });
}
export const reviewSchema = z.object({
  id: z.string().uuid(),
  revision: z.number().int(),
  status: z.enum(statuses).exclude(["converted"]),
  draft: z.string().max(1200),
  notes: z.string().max(4000),
});
export async function updateOpportunity(c: DashboardContext, input: unknown) {
  const v = reviewSchema.parse(input);
  return transaction(async (db) => {
    access(db, c, "write");
    const r = await db.query(
      `UPDATE intelligence_opportunities SET status=$4,draft=$5,notes=$6,revision=revision+1,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND revision=$3 AND status<>'converted' RETURNING id`,
      [
        c.workspace["id"],
        v["id"],
        v.revision,
        v["status"],
        v["draft"],
        v["notes"],
      ],
    );
    if (!r.rowCount)
      throw new AssistantError(
        "conflict",
        "This opportunity changed. Refresh before saving.",
        409,
      );
    if (v["status"] === "dismissed")
      await db.query(
        "UPDATE intelligence_alerts SET status='cancelled' WHERE opportunity_id=$1 AND status='queued'",
        [v["id"]],
      );
    await insertAuditLog(db, {
      workspaceId: c.workspace["id"],
      actorUserId: c.user["id"],
      action: "intelligence.reviewed",
      targetType: "intelligence_opportunity",
      targetId: v["id"],
      metadata: { status: v["status"] },
    });
  });
}
export const prospectSchema = z.object({
  id: z.string().uuid(),
  leadId: z.string().uuid().optional(),
  salesOpportunityId: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(120).optional(),
  company: z.string().max(200).default(""),
  email: z.union([z.string().email(), z.literal("")]).default(""),
  phone: z.string().max(30).default(""),
});
export async function prospect(c: DashboardContext, input: unknown) {
  const v = prospectSchema.parse(input);
  if (
    !hasPermission(c.permissions.permissions, "contacts.write") ||
    !hasPermission(c.permissions.permissions, "pipeline.write")
  )
    throw new AssistantError(
      "access",
      "Contact and pipeline write access is required.",
      403,
    );
  const phone = v["phone"] ? normalizePhone(v["phone"]) : null;
  return transaction(async (db) => {
    access(db, c, "write");
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      "intelligence-contact",
    ]);
    const o = (
      await db.query<OpportunityRow>(
        "SELECT * FROM intelligence_opportunities WHERE workspace_id=$1 AND id=$2 FOR UPDATE",
        [WORKSPACE, v["id"]],
      )
    ).rows[0];
    if (!o)
      throw new AssistantError("not_found", "Opportunity unavailable.", 404);
    if (o["lead_id"])
      return {
        contactId: o["lead_id"],
        salesOpportunityId: o["sales_opportunity_id"] as string,
      };
    let id = v.leadId;
    if (id) {
      if (
        !(
          await db.query(
            "SELECT id FROM contacts WHERE id=$1 AND deleted_at IS NULL",
            [id],
          )
        ).rowCount
      )
        throw new AssistantError("not_found", "Contact unavailable.", 404);
    } else {
      if (!v.name)
        throw new AssistantError("name", "Confirm the contact name.");
      const duplicate = (
        await db.query(
          "SELECT id FROM contacts WHERE ($1<>'' AND lower(email)=lower($1)) OR ($2::text IS NOT NULL AND (phone_e164=$2 OR regexp_replace(phone,'[^0-9]','','g')=regexp_replace($2,'[^0-9]','','g'))) LIMIT 1",
          [v.email, phone],
        )
      ).rows[0];
      if (duplicate)
        throw new AssistantError(
          "duplicate",
          "That email or phone already belongs to a contact. Link the existing record.",
          409,
        );
      id = randomUUID();
      const [first, ...last] = v.name.split(/\s+/);
      await db.query(
        "INSERT INTO contacts(id,first_name,last_name,company,email,phone,phone_e164,source) VALUES($1,$2,$3,$4,NULLIF($5,''),$6,$6,'facebook_lead_intelligence')",
        [id, first, last.join(" "), v.company || null, v.email, phone],
      );
    }
    let salesId = v.salesOpportunityId;
    if (salesId) {
      if (
        !(
          await db.query(
            "SELECT id FROM sales_opportunities WHERE id=$1 AND contact_id=$2 AND status='open'",
            [salesId, id],
          )
        ).rowCount
      )
        throw new AssistantError(
          "opportunity",
          "Choose an open opportunity belonging to this contact.",
          409,
        );
    } else {
      salesId = randomUUID();
      await db.query(
        "INSERT INTO sales_opportunities(id,contact_id,name,metadata) VALUES($1,$2,$3,$4::jsonb)",
        [
          salesId,
          id,
          o["qualification"]?.title || "Facebook group opportunity",
          JSON.stringify({
            source: "facebook_lead_intelligence",
            intelligenceId: o["id"],
            postUrl: o["post_url"],
            notes: o["notes"],
          }),
        ],
      );
    }
    await db.query(
      "UPDATE intelligence_opportunities SET lead_id=$2,sales_opportunity_id=$3,status='converted',revision=revision+1,updated_at=now() WHERE id=$1",
      [v["id"], id, salesId],
    );
    await insertAuditLog(db, {
      workspaceId: WORKSPACE,
      actorUserId: c.user["id"],
      action: "intelligence.linked",
      targetType: "intelligence_opportunity",
      targetId: v["id"],
    });
    return { contactId: id, salesOpportunityId: salesId };
  });
}
export async function searchProspects(c: DashboardContext, q: string) {
  return transaction(async (db) => {
    access(db, c);
    if (!hasPermission(c.permissions.permissions, "contacts.read"))
      throw new AssistantError(
        "access",
        "Contact read access is required.",
        403,
      );
    return (
      await db.query(
        "SELECT id,concat_ws(' ',first_name,last_name) name,company organization FROM contacts WHERE deleted_at IS NULL AND (concat_ws(' ',first_name,last_name,company,email) ILIKE $1) ORDER BY updated_at DESC LIMIT 20",
        ["%" + q.replace(/[\\%_]/g, "\\$&") + "%"],
      )
    ).rows as {
      id: string;
      name: string;
      organization: string;
    }[];
  });
}
export const recoverySchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["collection", "qualification"]),
  providerId: z
    .string()
    .regex(/^[A-Za-z0-9]{5,40}$/)
    .optional(),
  datasetId: z
    .string()
    .regex(/^[A-Za-z0-9]{5,40}$/)
    .optional(),
});
export async function recover(c: DashboardContext, input: unknown) {
  const v = recoverySchema.parse(input);
  return transaction(async (db) => {
    access(db, c, "admin");
    if (v.kind === "qualification") {
      const r = await db.query(
        "UPDATE intelligence_opportunities SET qualification_status='pending',error_code=NULL,lease_until=NULL WHERE id=$1 AND qualification_status='failed' RETURNING id",
        [v["id"]],
      );
      if (!r.rowCount)
        throw new AssistantError(
          "conflict",
          "Only failed assessments may be deliberately retried.",
          409,
        );
      return { retry: "new classification will reserve a new allowance" };
    }
    const r = (
      await db.query<RunRow>(
        "SELECT * FROM intelligence_runs WHERE id=$1 FOR UPDATE",
        [v["id"]],
      )
    ).rows[0];
    if (!r || !["failed", "unknown"].includes(r["status"]))
      throw new AssistantError(
        "conflict",
        "Only failed or uncertain runs can be reconciled.",
        409,
      );
    if (r["status"] === "unknown" && (!v.providerId || !v.datasetId))
      throw new AssistantError(
        "identity",
        "Provide the verified original Apify run and dataset IDs; do not launch a replacement.",
      );
    // Reconnect only the verified original run, never an unrelated paid collection.
    const providerId = r["provider_id"] || v.providerId,
      datasetId = r["dataset_id"] || v.datasetId;
    if (!providerId || !datasetId)
      throw new AssistantError(
        "identity",
        "Original run and dataset IDs are required.",
      );
    const verified = (await apify(`actor-runs/${providerId}`)).data;
    if (
      verified?.id !== providerId ||
      verified?.defaultDatasetId !== datasetId ||
      verified?.actId !== "k2EGGSGLdqsrWoS6q" ||
      !Number.isFinite(Date.parse(verified?.startedAt)) ||
      Math.abs(
        Date.parse(verified.startedAt) - new Date(r["created_at"]).getTime(),
      ) > 300000 ||
      !/^[A-Za-z0-9]{5,40}$/.test(verified?.defaultKeyValueStoreId || "")
    )
      throw new AssistantError(
        "identity",
        "Run identity or start time does not match the held request.",
      );
    const original = await apify<{ startUrls: unknown }>(
      `key-value-stores/${verified.defaultKeyValueStoreId}/records/INPUT`,
    );
    const urls = z
      .array(z.object({ url: z.string() }))
      .parse(original.startUrls)
      .map((s) => facebookUrl(s.url, true))
      .sort();
    const expected = (r["source_snapshot"] as { url: string }[])
      .map((s) => s.url)
      .sort();
    if (JSON.stringify(urls) !== JSON.stringify(expected))
      throw new AssistantError(
        "identity",
        "Run input does not match the held groups.",
      );
    await db.query(
      "UPDATE intelligence_runs SET provider_id=COALESCE(provider_id,$2),dataset_id=COALESCE(dataset_id,$3),status='running',error_code=NULL,lease_until=NULL WHERE id=$1",
      [v["id"], v.providerId || null, v.datasetId || null],
    );
    return { reconciled: true };
  });
}
