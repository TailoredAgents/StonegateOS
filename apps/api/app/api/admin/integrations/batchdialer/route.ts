import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { requirePermission } from "@/lib/permissions";
import { getVerifiedRequestActor } from "@/lib/verified-actor-context";
import { callsAtomic } from "@/lib/outbound-calls-http";
import { TeamMutationFailure } from "@/lib/team-mutation";
import {
  batchConfigSchema,
  batchGet,
  batchObject,
  batchPage,
  mapBatchHandoff,
  type BatchHandoff,
} from "@/lib/batchdialer";
import {
  getBatchIntegration,
  saveBatchConfig,
  previewBatchMapping,
  persistBatchHandoff,
  processBatchEvent,
  enrichBatchEvent,
  previewBatchIdentity,
} from "@/lib/batchdialer-store";
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("configure"), config: batchConfigSchema }),
  z.object({ action: z.literal("preview_mapping") }),
  z.object({ action: z.literal("verify"), previewId: z.string().uuid() }),
  z.object({
    action: z.literal("resolve_match"),
    eventId: z.string().regex(/^\d+$/),
    contactId: z.string().uuid(),
    companyId: z.string().uuid(),
  }),
  z.object({ action: z.literal("retry"), eventId: z.string().regex(/^\d+$/) }),
  z.object({
    action: z.literal("backfill_preview"),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    cursor: z.string().max(4000).optional(),
  }),
  z.object({
    action: z.literal("backfill_apply"),
    previewId: z.string().uuid(),
    openEventIds: z.array(z.string().regex(/^\d+$/)).min(1).max(100),
    openConfirmed: z.literal(true),
  }),
]);
export async function GET(request: NextRequest) {
  const denied = await requirePermission(request, "outbound.import");
  if (denied) return denied;
  const actor = getVerifiedRequestActor(request);
  if (!actor?.id)
    return NextResponse.json({ message: "Sign in." }, { status: 401 });
  try {
    const members = await getDb().execute(
      sql`select id,name from team_members where active order by name`,
    );
    return NextResponse.json(
      {
        ok: true,
        ...(await getBatchIntegration()),
        members,
        memberId: actor.id,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json(
      {
        message:
          "Integration setup is unavailable. Check the database migration.",
      },
      { status: 503 },
    );
  }
}
export async function POST(request: NextRequest) {
  return callsAtomic(request, {
    schema,
    permission: "outbound.import",
    action: "batchdialer",
    work: async (tx, input, m) => {
      if (input.action === "configure")
        return saveBatchConfig(tx, input.config, m.expectedVersion);
      const [integration] = await tx.execute(
        sql`select config,version from batchdialer_integration where id='stonegate'`,
      );
      const parsed = batchConfigSchema.safeParse(integration?.["config"]);
      if (!parsed.success)
        throw new TeamMutationFailure(
          "invalid",
          "Save the campaign and owner settings first.",
        );
      const config = parsed.data;
      if (input.action === "resolve_match") {
        const [event] = await tx.execute(
          sql`select * from batchdialer_events where id=${input.eventId} and state='review' and updated_at=${m.expectedVersion}::timestamptz for update`,
        );
        if (!event)
          throw new TeamMutationFailure(
            "conflict",
            "The handoff changed. Refresh the exceptions.",
          );
        const h = event["payload"] as BatchHandoff;
        const valid = await tx.execute(
          sql`select c.id from contacts c join contact_contexts cc on cc.contact_id=c.id join partner_accounts a on a.id=cc.partner_account_id where c.id=${input.contactId}::uuid and cc.partner_account_id=${input.companyId}::uuid and c.deleted_at is null and not c.do_not_contact and a.directory_archived_at is null and a.portal_lifecycle_status<>'merged' and (c.phone_e164=${h.phone} or (${h.email}::text is not null and lower(c.email)=${h.email}))`,
        );
        if (!valid.length || !config.campaignIds.includes(h.campaignId))
          throw new TeamMutationFailure(
            "invalid",
            "Choose a matching contact and its existing business context.",
          );
        const [link] = await tx.execute(
          sql`select contact_id,company_id from batchdialer_contact_links where source_id=${h.sourceContactId}`,
        );
        if (
          link &&
          (link["contact_id"] !== input.contactId ||
            link["company_id"] !== input.companyId)
        )
          throw new TeamMutationFailure(
            "conflict",
            "This source contact already has a different mapping. Review it with an administrator.",
          );
        await tx.execute(
          sql`insert into batchdialer_contact_links(source_id,contact_id,company_id) values(${h.sourceContactId},${input.contactId}::uuid,${input.companyId}::uuid) on conflict do nothing`,
        );
        await tx.execute(
          sql`update batchdialer_events set state='pending',error=null where id=${input.eventId}`,
        );
        return { processIds: [input.eventId], enrich: false, config };
      }
      if (input.action === "retry") {
        const [event] = await tx.execute(
          sql`update batchdialer_events set state='pending',error=null where id=${input.eventId} and state in ('review','pending') returning id`,
        );
        if (!event)
          throw new TeamMutationFailure(
            "conflict",
            "This handoff no longer needs a retry.",
          );
        return { processIds: [input.eventId], config };
      }
      if (input.action === "preview_mapping") {
        const preview = await previewBatchMapping(config);
        const [saved] = await tx.execute(
          sql`insert into batchdialer_previews(member_id,config_version,samples,kind) values(${m.actor.id!}::uuid,${Number(integration!["version"])},${JSON.stringify(preview)}::jsonb,'mapping') returning id`,
        );
        return { ...preview, previewId: String(saved!["id"]) };
      }
      if (input.action === "verify" || input.action === "backfill_apply") {
        const [preview] = await tx.execute(
          sql`select * from batchdialer_previews where id=${input.previewId}::uuid and member_id=${m.actor.id!}::uuid and expires_at>now() and applied_at is null for update`,
        );
        if (!preview || preview["config_version"] !== integration!["version"])
          throw new TeamMutationFailure(
            "conflict",
            "This preview expired or the settings changed. Preview again.",
          );
        const snapshot = batchObject(preview["samples"]);
        if (input.action === "verify") {
          if (preview["kind"] !== "mapping" || snapshot["canVerify"] !== true)
            throw new TeamMutationFailure(
              "invalid",
              "A complete handoff sample must pass the mapping check.",
            );
          await tx.execute(
            sql`update batchdialer_integration set verified_at=now(),version=version+1,last_error=null where id='stonegate' and version=${Number(integration!["version"])}`,
          );
          await tx.execute(
            sql`update batchdialer_previews set applied_at=now() where id=${input.previewId}::uuid`,
          );
          return { verified: true };
        }
        if (preview["kind"] !== "backfill")
          throw new TeamMutationFailure(
            "invalid",
            "Choose a backfill preview.",
          );
        const samples = snapshot["samples"] as BatchHandoff[];
        const selected = samples.filter((s) =>
          input.openEventIds.includes(s.sourceEventId),
        );
        if (
          !selected.length ||
          selected.some((s) => s.errors.length) ||
          new Set(input.openEventIds).size !== selected.length
        )
          throw new TeamMutationFailure(
            "invalid",
            "Select complete, open handoffs from this preview.",
          );
        for (const handoff of selected)
          await persistBatchHandoff(handoff, false, tx);
        await tx.execute(
          sql`update batchdialer_previews set applied_at=now() where id=${input.previewId}::uuid`,
        );
        return {
          processIds: selected.map((h) => h.sourceEventId),
          enrich: false,
          config,
        };
      }
      const page = batchPage(
        await batchGet("/v2/cdrs", {
          callDate: input.date + "T00:00:00Z",
          pagelength: "25",
          ...(input.cursor ? { next_page: input.cursor } : {}),
        }),
      );
      const samples: BatchHandoff[] = [];
      for (const raw of page.items) {
        const h = mapBatchHandoff(raw, {}, config);
        if (!h || h.kind === "dnc") continue;
        const contact = /^\d+$/.test(h.sourceContactId)
          ? batchObject(await batchGet("/contact/" + h.sourceContactId))
          : {};
        const enriched = mapBatchHandoff(raw, contact, config)!;
        const [existing] = await tx.execute(
          sql`select h.state from outbound_call_handoffs h where h.source_id=${h.sourceContactId} order by h.created_at desc limit 1`,
        );
        if (existing)
          enriched.errors.push(
            existing["state"] === "closed"
              ? "Already handled in Stonegate"
              : "Already in Calls",
          );
        const match = await previewBatchIdentity(tx, enriched, config);
        samples.push({ ...enriched, match } as BatchHandoff);
      }
      const snapshot = { samples, nextPage: page.nextPage };
      const [saved] = await tx.execute(
        sql`insert into batchdialer_previews(member_id,config_version,samples,kind) values(${m.actor.id!}::uuid,${Number(integration!["version"])},${JSON.stringify(snapshot)}::jsonb,'backfill') returning id`,
      );
      return { ...snapshot, previewId: String(saved!["id"]) };
    },
    afterCommit: async (data) => {
      const result = data as Record<string, unknown>;
      const parsed = batchConfigSchema.safeParse(result["config"]);
      if (!parsed.success) return;
      const ids = Array.isArray(result["processIds"])
        ? (result["processIds"] as string[])
        : [];
      for (const id of ids) {
        if (result["enrich"] !== false) await enrichBatchEvent(id, parsed.data);
        await processBatchEvent(id, parsed.data);
      }
    },
  });
}
