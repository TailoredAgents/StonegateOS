import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import {
  getDb,
  contacts,
  contactContexts,
  crmTasks,
  partnerAccounts,
  companyNotes,
} from "@/db";
import { normalizeCompanyName } from "./company-workspace";
import {
  type TeamMutationTransaction,
  TeamMutationFailure,
} from "./team-mutation";
import {
  type BatchConfig,
  type BatchHandoff,
  batchConfigSchema,
  batchFingerprint,
  batchObject,
  batchGet,
  batchPage,
  mapBatchHandoff,
  BatchApiError,
} from "./batchdialer";
import { callPhone, callsFeatures } from "./outbound-calls-policy";

type Tx = TeamMutationTransaction;
export async function getBatchIntegration() {
  const [row] = await getDb().execute(
    sql`select config,version,verified_at as "verifiedAt",last_scan_at as "lastScanAt",last_processed_at as "lastProcessedAt",last_error as "lastError",next_poll_at as "nextPollAt" from batchdialer_integration where id='stonegate'`,
  );
  const [counts] = await getDb().execute(
    sql`select count(*) filter(where state='pending')::int pending,count(*) filter(where state='review')::int review from batchdialer_events`,
  );
  const issues = await getDb().execute(
    sql`select id,payload,error,updated_at as "updatedAt" from batchdialer_events where state='review' order by updated_at desc limit 50`,
  );
  for (const issue of issues) {
    const h = issue["payload"] as BatchHandoff;
    issue["candidates"] = await getDb().execute(
      sql`select c.id as "contactId",a.id as "companyId",a.name as business,trim(c.first_name||' '||c.last_name) as name from contacts c join contact_contexts cc on cc.contact_id=c.id join partner_accounts a on a.id=cc.partner_account_id where c.deleted_at is null and not c.do_not_contact and a.directory_archived_at is null and a.portal_lifecycle_status<>'merged' and (c.phone_e164=${h.phone} or (${h.email}::text is not null and lower(c.email)=${h.email})) order by a.name,c.first_name limit 20`,
    );
  }
  return {
    ...row,
    counts,
    issues,
    configured: Boolean(process.env["BATCHDIALER_API_KEY"]),
    enabled: callsFeatures().intake,
  };
}
export async function saveBatchConfig(
  tx: Tx,
  config: BatchConfig,
  version: string | null,
) {
  const [member] = await tx.execute(
    sql`select id from team_members where id=${config.assigneeId}::uuid and active`,
  );
  if (!member)
    throw new TeamMutationFailure(
      "invalid",
      "Choose an active owner for handoffs.",
    );
  const [row] = await tx.execute(
    sql`update batchdialer_integration set config=${JSON.stringify(config)}::jsonb,version=version+1,verified_at=null,cursor='{}',last_error=null,updated_at=now() where id='stonegate' and version::text=${version} and (lease_until is null or lease_until<now()) returning version`,
  );
  if (!row)
    throw new TeamMutationFailure(
      "conflict",
      "The integration changed or is syncing. Refresh and try again.",
    );
  return row;
}
export async function suppressBatchPhone(
  tx: Tx,
  phone: string,
  source: string,
) {
  await tx.execute(
    sql`insert into outbound_phone_restrictions(phone_e164,reason,source) values(${phone},'dnc',${source}) on conflict do nothing`,
  );
  await tx.execute(
    sql`update outbound_call_handoffs set state='closed',review_reason='Do not contact',version=version+1,updated_at=now() where phone_e164=${phone} and state<>'closed'`,
  );
  await tx.execute(
    sql`update crm_tasks t set status='completed',updated_at=now() from outbound_call_handoffs h where h.task_id=t.id and h.phone_e164=${phone} and t.status='open'`,
  );
}

async function resolveIdentity(
  tx: Tx,
  handoff: BatchHandoff,
  assigneeId: string,
) {
  const [link] = await tx.execute(
    sql`select l.contact_id as "contactId",l.company_id as "companyId" from batchdialer_contact_links l join contacts c on c.id=l.contact_id join partner_accounts a on a.id=l.company_id where l.source_id=${handoff.sourceContactId} and c.deleted_at is null and a.directory_archived_at is null and a.portal_lifecycle_status<>'merged'`,
  );
  if (link) {
    const [blocked] = await tx.execute(
      sql`select id from contacts where id=${String(link["contactId"])}::uuid and do_not_contact`,
    );
    if (blocked) throw new Error("Contact is marked Do not contact");
  }
  if (link)
    return {
      contactId: String(link["contactId"]),
      companyId: String(link["companyId"]),
    };
  const normalizedName = normalizeCompanyName(handoff.business);
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${"company:" + normalizedName}))`,
  );
  for (const identity of [handoff.email, handoff.phone]
    .filter((v): v is string => Boolean(v))
    .sort())
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${"company-contact:" + identity}))`,
    );
  const [company] = await tx
    .select()
    .from(partnerAccounts)
    .where(eq(partnerAccounts.normalizedName, normalizedName))
    .limit(1);
  if (
    company?.directoryArchivedAt ||
    company?.portalLifecycleStatus === "merged"
  )
    throw new Error("Company is archived or merged");
  const matches = await tx.execute(
    sql`select c.id,c.company,c.do_not_contact as "doNotContact",coalesce(jsonb_agg(cc.partner_account_id) filter(where cc.partner_account_id is not null),'[]') as companies from contacts c left join contact_contexts cc on cc.contact_id=c.id where c.deleted_at is null and (c.phone_e164=${handoff.phone} or (${handoff.email}::text is not null and lower(c.email)=${handoff.email})) group by c.id limit 3`,
  );
  if (matches.length > 1)
    throw new Error("Phone and email match multiple contacts");
  const matched = matches[0];
  if (matched) {
    if (matched["doNotContact"])
      throw new Error("Contact is marked Do not contact");
    const companies = matched["companies"] as string[];
    if (!company || !companies.includes(company.id))
      throw new Error("Existing contact needs an explicit company match");
  }
  let companyId = company?.id;
  if (!companyId) {
    const [created] = await tx
      .insert(partnerAccounts)
      .values({
        name: handoff.business,
        normalizedName,
        ownerMemberId: assigneeId,
        source: "batchdialer",
        status: "imported",
        portalAccessEnabled: false,
        portalSetupStatus: "rates_required",
      })
      .returning({ id: partnerAccounts.id });
    companyId = created!.id;
  }
  let contactId = matched ? String(matched["id"]) : undefined;
  if (!contactId) {
    const parts = (handoff.contactName || handoff.business).split(/\s+/);
    const [created] = await tx
      .insert(contacts)
      .values({
        firstName: parts.shift()!,
        lastName: parts.join(" "),
        company: handoff.business,
        phone: handoff.phone,
        phoneE164: handoff.phone,
        email: handoff.email,
        source: "batchdialer",
        partnerStatus: "prospect",
        partnerAccountId: companyId,
      })
      .returning({ id: contacts.id });
    contactId = created!.id;
    const [primary] = await tx.execute(
      sql`select id from contact_contexts where partner_account_id=${companyId}::uuid limit 1`,
    );
    await tx
      .insert(contactContexts)
      .values({
        contactId,
        partnerAccountId: companyId,
        kind: "partners",
        isPrimary: !primary,
        isGeneralContact: !handoff.contactName,
      })
      .onConflictDoNothing();
  }
  await tx.execute(
    sql`insert into batchdialer_contact_links(source_id,contact_id,company_id) values(${handoff.sourceContactId},${contactId}::uuid,${companyId}::uuid) on conflict do nothing`,
  );
  return { contactId, companyId };
}

export async function persistBatchHandoff(
  handoff: BatchHandoff,
  enriched = false,
  db: Tx | ReturnType<typeof getDb> = getDb(),
) {
  if (!/^\d+$/.test(handoff.sourceEventId))
    throw new BatchApiError("missing_event_id");
  const hash = batchFingerprint(handoff);
  if (enriched) {
    await db.execute(
      sql`update batchdialer_events set payload=${JSON.stringify(handoff)}::jsonb,payload_hash=${hash} where id=${handoff.sourceEventId} and state='pending'`,
    );
    return;
  }
  await db.execute(
    sql`insert into batchdialer_events(id,contact_source_id,campaign_id,payload,payload_hash,source_hash) values(${handoff.sourceEventId},${handoff.sourceContactId},${handoff.campaignId},${JSON.stringify(handoff)}::jsonb,${hash},${hash}) on conflict(id) do update set payload=excluded.payload,payload_hash=excluded.payload_hash,source_hash=excluded.source_hash,state='pending',error=null,updated_at=now() where batchdialer_events.source_hash<>excluded.source_hash`,
  );
}

export async function processBatchEvent(id: string, config: BatchConfig) {
  try {
    // Source suppression is authoritative even when the associated handoff is incomplete.
    await getDb().transaction(async (tx) => {
      const [event] = await tx.execute(
        sql`select payload from batchdialer_events where id=${id} and state='pending' for update`,
      );
      const h = event?.["payload"] as BatchHandoff | undefined;
      if (h && config.campaignIds.includes(h.campaignId))
        for (const phone of h.dncPhones)
          await suppressBatchPhone(tx, phone, "batchdialer:" + id);
    });
    return await getDb().transaction(async (tx) => {
      const [event] = await tx.execute(
        sql`select * from batchdialer_events where id=${id} and state='pending' for update`,
      );
      if (!event) return;
      const h = event["payload"] as BatchHandoff;
      if (!config.campaignIds.includes(h.campaignId)) {
        await tx.execute(
          sql`update batchdialer_events set state='ignored',processed_at=now() where id=${id}`,
        );
        return;
      }
      if (h.kind === "dnc") {
        if (!h.phone) throw new Error("DNC result has no valid phone");
        await tx.execute(
          sql`update batchdialer_events set state='processed',processed_at=now(),error=null where id=${id}`,
        );
        return;
      }
      if (h.errors.length) throw new Error(h.errors.join("; "));
      const [blocked] = await tx.execute(
        sql`select id from outbound_phone_restrictions where phone_e164=${h.phone} and reason='dnc' limit 1`,
      );
      if (blocked) {
        await tx.execute(
          sql`update batchdialer_events set state='ignored',error='Do not contact',processed_at=now() where id=${id}`,
        );
        return;
      }
      const identity = await resolveIdentity(tx, h, config.assigneeId);
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${identity.contactId},0))`,
      );
      const [existing] = await tx.execute(
        sql`select h.*,t.status as task_status from outbound_call_handoffs h join crm_tasks t on t.id=h.task_id where h.company_id=${identity.companyId}::uuid and h.contact_id=${identity.contactId}::uuid order by h.created_at desc limit 1 for update of h,t`,
      );
      let handoffId: string;
      if (existing) {
        handoffId = String(existing["id"]);
        if (
          existing["state"] === "closed" ||
          (existing["state"] === "open" && existing["task_status"] !== "open")
        ) {
          if (event["handoff_id"] === existing["id"]) {
            await tx.execute(
              sql`update batchdialer_events set state='processed',processed_at=now() where id=${id}`,
            );
            return;
          }
          throw new Error(
            "New handoff for a closed lead; review before reopening",
          );
        }
        await tx.execute(
          sql`update outbound_call_handoffs set reason=${h.notes},va_name=${h.vaName},version=version+1,updated_at=now() where id=${handoffId}::uuid`,
        );
        // A VA edit must not replace an owner's chosen retry/callback date.
        if (h.kind === "callback") {
          await tx.execute(
            sql`update outbound_call_handoffs h set kind='callback' where h.id=${handoffId}::uuid and not exists(select 1 from outbound_call_outcomes o where o.handoff_id=h.id)`,
          );
          await tx.execute(
            sql`update crm_tasks t set due_at=${h.callbackAt}::timestamptz,updated_at=now() from outbound_call_handoffs h where h.id=${handoffId}::uuid and h.task_id=t.id and not exists(select 1 from outbound_call_outcomes o where o.handoff_id=h.id)`,
          );
        }
      } else {
        const [task] = await tx
          .insert(crmTasks)
          .values({
            contactId: identity.contactId,
            partnerAccountId: identity.companyId,
            title: "Call " + h.business,
            assignedTo: config.assigneeId,
            dueAt: h.callbackAt ? new Date(h.callbackAt) : new Date(),
            status: "open",
            notes: `kind=outbound\ncampaign=batchdialer\ncompany=${h.business.replace(/\n/g, " ")}\n${h.notes}`,
          })
          .returning({ id: crmTasks.id });
        const [created] = await tx.execute(
          sql`insert into outbound_call_handoffs(task_id,company_id,contact_id,phone_e164,source_id,campaign_id,campaign_name,va_name,reason,kind) values(${task!.id}::uuid,${identity.companyId}::uuid,${identity.contactId}::uuid,${h.phone},${h.sourceContactId},${h.campaignId},${h.campaignName},${h.vaName},${h.notes},${h.kind}) returning id`,
        );
        handoffId = String(created!["id"]);
        await tx.insert(companyNotes).values({
          accountId: identity.companyId,
          authorId: config.assigneeId,
          body: `VA handoff${h.vaName ? " from " + h.vaName : ""}\n${h.notes}`,
        });
      }
      await tx.execute(
        sql`update batchdialer_events set state='processed',handoff_id=${handoffId}::uuid,processed_at=now(),error=null where id=${id}`,
      );
      await tx.execute(
        sql`update batchdialer_integration set last_processed_at=now() where id='stonegate'`,
      );
    });
  } catch (error) {
    // Roll back identity/task creation together before recording the exception.
    const message =
      error instanceof Error && !("code" in error)
        ? error.message.slice(0, 240)
        : "Could not match or save this handoff";
    await getDb().execute(
      sql`update batchdialer_events set state='review',error=${message},updated_at=now() where id=${id} and state='pending'`,
    );
  }
}

/** Re-fetch contact fields before retrying a quarantined handoff. */
export async function enrichBatchEvent(id: string, config: BatchConfig) {
  const [event] = await getDb().execute(
    sql`select payload from batchdialer_events where id=${id} and state='pending'`,
  );
  if (!event) return;
  const h = event["payload"] as BatchHandoff;
  if (!/^\d+$/.test(h.sourceContactId)) return;
  const contact = batchObject(await batchGet("/contact/" + h.sourceContactId));
  const raw = {
    id: h.sourceEventId,
    contact: {
      id: h.sourceContactId,
      firstname: h.contactName,
      email: h.email,
    },
    customerNumber: h.phone,
    campaign: { id: h.campaignId, name: h.campaignName },
    agent: { id: h.vaSourceId, firstname: h.vaName },
    comments: h.notes,
    disposition:
      h.kind === "callback"
        ? config.callbackResults[0]
        : h.kind === "dnc"
          ? config.dncResults[0]
          : config.readyResults[0],
    callStartTime: h.callAt,
  };
  const enriched = mapBatchHandoff(raw, contact, {
    ...config,
    resultField: "disposition",
  });
  if (enriched) await persistBatchHandoff(enriched, true);
}

/** Preview matching in the current transaction without retaining identities or tasks. */
export async function previewBatchIdentity(
  tx: Tx,
  h: BatchHandoff,
  config: BatchConfig,
) {
  if (h.errors.length) return "Needs attention";
  await tx.execute(sql`savepoint batch_identity_preview`);
  try {
    const blocked = await tx.execute(
      sql`select id from outbound_phone_restrictions where phone_e164=${h.phone} and reason='dnc' limit 1`,
    );
    if (blocked.length) throw new Error("Do not contact");
    const existing = await tx.execute(
      sql`select id from contacts where phone_e164=${h.phone} or (${h.email}::text is not null and lower(email)=${h.email}) limit 1`,
    );
    await resolveIdentity(tx, h, config.assigneeId);
    return existing.length
      ? "Matches existing contact"
      : "Creates business/contact records";
  } catch (error) {
    h.errors.push(
      error instanceof Error && !("code" in error)
        ? error.message
        : "Matching needs review",
    );
    return "Needs attention";
  } finally {
    await tx.execute(sql`rollback to savepoint batch_identity_preview`);
    await tx.execute(sql`release savepoint batch_identity_preview`);
  }
}

export async function previewBatchMapping(config: BatchConfig) {
  const page = batchPage(await batchGet("/v2/cdrs", { pagelength: "100" }));
  const samples: BatchHandoff[] = [];
  for (const raw of page.items) {
    const mapped = mapBatchHandoff(raw, {}, config);
    if (!mapped) continue;
    const detail = /^\d+$/.test(mapped.sourceContactId)
      ? batchObject(await batchGet("/contact/" + mapped.sourceContactId))
      : {};
    samples.push(mapBatchHandoff(raw, detail, config)!);
    if (samples.length >= 10) break;
  }
  return {
    samples,
    fingerprint: batchFingerprint({ config, samples }),
    canVerify:
      samples.some((s) => s.kind !== "dnc" && !s.errors.length) &&
      samples.every((s) => !s.errors.length),
  };
}

type Cursor = {
  day?: string;
  resultIndex?: number;
  nextPage?: string;
  cycleDay?: string;
  catchupDay?: string;
  modifiedSince?: string;
  modifiedPage?: number;
  modifiedCycleStart?: string;
  reconcileAfter?: string;
};
/** Durable lease and page commit. Never uses the provider's destructive last-poll watermark. */
export async function runBatchDialerSync() {
  if (!callsFeatures().intake) return;
  const db = getDb(),
    token = randomUUID();
  const [lease] = await db.execute(
    sql`update batchdialer_integration set lease_token=${token}::uuid,lease_until=now()+interval '55 seconds' where id='stonegate' and verified_at is not null and (lease_until is null or lease_until<now()) and (next_poll_at is null or next_poll_at<=now()) returning config,cursor`,
  );
  if (!lease) return;
  const parsed = batchConfigSchema.safeParse(lease["config"]);
  if (!parsed.success) {
    await db.execute(
      sql`update batchdialer_integration set last_error='Invalid configuration',lease_until=null where lease_token=${token}::uuid`,
    );
    return;
  }
  const config = parsed.data;
  let cursor = batchObject(lease["cursor"]) as Cursor;
  const started = Date.now(),
    today = new Date().toISOString().slice(0, 10);
  try {
    // Recover every missed day; each normal cycle rereads yesterday and today.
    const yesterday = new Date(Date.now() - 86400000)
      .toISOString()
      .slice(0, 10);
    delete cursor.cycleDay;
    let day = cursor.day ?? yesterday;
    const results =
      config.resultField === "disposition"
        ? [
            ...config.readyResults,
            ...config.callbackResults,
            ...config.dncResults,
          ]
        : [undefined];
    for (let count = 0; count < 12 && Date.now() - started < 30000; count++) {
      const page = batchPage(
        await batchGet("/v2/cdrs", {
          pagelength: "100",
          callDate: day + "T00:00:00Z",
          ...(results[cursor.resultIndex ?? 0]
            ? { disposition: results[cursor.resultIndex ?? 0]! }
            : {}),
          ...(cursor.nextPage ? { next_page: cursor.nextPage } : {}),
        }),
      );
      // Persist mapped records before the page cursor. Contact enrichment runs separately.
      for (const raw of page.items) {
        const h = mapBatchHandoff(raw, {}, config);
        if (!h) continue;
        await persistBatchHandoff(h);
      }
      cursor = { ...cursor, day, nextPage: page.nextPage ?? undefined };
      if (!page.nextPage && (cursor.resultIndex ?? 0) + 1 < results.length)
        cursor.resultIndex = (cursor.resultIndex ?? 0) + 1;
      else if (!page.nextPage) {
        cursor.resultIndex = 0;
        if (day < today)
          day = new Date(Date.parse(day + "T00:00:00Z") + 86400000)
            .toISOString()
            .slice(0, 10);
        else {
          day = yesterday;
          cursor.cycleDay = today;
        }
        cursor.day = day;
        if (day !== yesterday) delete cursor.cycleDay;
      }
      const saved = await db.execute(
        sql`update batchdialer_integration set cursor=${JSON.stringify(cursor)}::jsonb,lease_until=now()+interval '55 seconds',last_scan_at=now(),last_error=null where lease_token=${token}::uuid returning id`,
      );
      if (!saved.length) return;
      if (!page.nextPage && cursor.cycleDay === today) break;
    }
    const pending = await db.execute(
      sql`select id,payload from batchdialer_events where state='pending' order by first_seen_at limit 15`,
    );
    for (const event of pending) {
      if (Date.now() - started > 45000) break;
      await enrichBatchEvent(String(event["id"]), config);
      await processBatchEvent(String(event["id"]), config);
      await db.execute(
        sql`update batchdialer_integration set lease_until=now()+interval '55 seconds' where lease_token=${token}::uuid`,
      );
    }
    if (Date.now() - started < 40000) {
      const since =
        cursor.modifiedSince ?? new Date(Date.now() - 86400000).toISOString();
      const cycleStart = cursor.modifiedCycleStart ?? new Date().toISOString();
      const page = cursor.modifiedPage ?? 1;
      const value = await batchGet("/contacts", {
        datemodified: since,
        page: String(page),
        pagelength: "100",
      });
      const items = Array.isArray(value)
        ? value.map(batchObject)
        : batchPage(value).items;
      for (const contact of items) {
        const linked = await db.execute(
          sql`select source_id from batchdialer_contact_links where source_id=${typeof contact["id"] === "string" || typeof contact["id"] === "number" ? String(contact["id"]) : ""} limit 1`,
        );
        const campaigns = Array.isArray(contact["campaignids"])
          ? contact["campaignids"].map(String)
          : [];
        if (
          !linked.length &&
          !campaigns.some((id) => config.campaignIds.includes(id))
        )
          continue;
        if (Array.isArray(contact["phonenumbers"]))
          for (const rawPhone of contact["phonenumbers"]) {
            const number = batchObject(rawPhone),
              phone = callPhone(number["phonenumber"]);
            if (
              phone &&
              [true, 1, "1"].includes(
                number["dnc"] as boolean | number | string,
              )
            )
              await db.transaction((tx) =>
                suppressBatchPhone(tx, phone, "batchdialer-contact"),
              );
          }
        await db.execute(
          sql`update batchdialer_events set state='pending' where contact_source_id=${typeof contact["id"] === "string" || typeof contact["id"] === "number" ? String(contact["id"]) : ""} and state='review'`,
        );
        // A changed old call may lie outside the normal two-day overlap.
        const date = (
          typeof contact["calldate"] === "string" ? contact["calldate"] : ""
        ).slice(0, 10);
        if (
          /^\d{4}-\d{2}-\d{2}$/.test(date) &&
          date < yesterday &&
          (!cursor.catchupDay || date < cursor.catchupDay)
        )
          cursor.catchupDay = date;
      }
      cursor.modifiedPage = items.length === 100 ? page + 1 : undefined;
      cursor.modifiedCycleStart = items.length === 100 ? cycleStart : undefined;
      if (items.length < 100)
        cursor.modifiedSince = new Date(
          Date.parse(cycleStart) - 120000,
        ).toISOString();
    }
    if (!cursor.nextPage && !cursor.resultIndex && cursor.catchupDay) {
      cursor.day = cursor.catchupDay;
      delete cursor.catchupDay;
      delete cursor.cycleDay;
    }
    if (
      !cursor.reconcileAfter ||
      Date.parse(cursor.reconcileAfter) < Date.now()
    ) {
      await db.execute(
        sql`update batchdialer_events e set state='pending' from outbound_call_handoffs h where e.handoff_id=h.id and h.state='open' and e.state='processed'`,
      );
      cursor.reconcileAfter = new Date(Date.now() + 86400000).toISOString();
    }
    await db.execute(
      sql`update batchdialer_integration set cursor=${JSON.stringify(cursor)}::jsonb,last_error=null,next_poll_at=now()+interval '60 seconds' where lease_token=${token}::uuid`,
    );
  } catch (error) {
    const code =
      error instanceof BatchApiError
        ? error.code
        : "Sync interrupted; saved pages will resume";
    const retry = error instanceof BatchApiError ? error.retryAfterSeconds : 60;
    await db.execute(
      sql`update batchdialer_integration set last_error=${code},next_poll_at=now()+${retry}*interval '1 second' where lease_token=${token}::uuid`,
    );
  } finally {
    await db.execute(
      sql`update batchdialer_integration set lease_until=null,lease_token=null where lease_token=${token}::uuid`,
    );
  }
}
