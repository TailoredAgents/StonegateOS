import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import {
  getDb,
  partnerAccounts,
  contacts,
  contactContexts,
  companyNotes,
  companyFollowUps,
} from "@/db";
import { normalizePartnerAccountName } from "./partner-accounts";
import {
  TeamMutationFailure,
  type TeamMutationTransaction,
} from "./team-mutation";

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().default("");
export const CompanyWriteSchema = z
  .object({
    action: z.enum([
      "create",
      "update",
      "contact",
      "note",
      "activate",
      "followup",
      "archive",
      "portal-prepare",
      "contact-update",
      "primary",
    ]),
    accountId: z.string().uuid().optional(),
    name: optionalText(160),
    contactName: optionalText(160),
    email: optionalText(254),
    phone: optionalText(40),
    contactId: z.string().uuid().optional(),
    note: optionalText(5000),
    marked: z.boolean().optional(),
    archived: z.boolean().optional(),
    contactVersion: z.string().optional(),
    ownerId: z.string().uuid().nullable().optional(),
  })
  .strict();
export type CompanyWrite = z.infer<typeof CompanyWriteSchema>;
export function normalizeCompanyName(value: string) {
  return (
    normalizePartnerAccountName(value) ||
    value.normalize("NFKC").trim().toLowerCase()
  );
}
function phone(value: string) {
  if (!value) return null;
  const parsed = parsePhoneNumberFromString(value, "US");
  if (!parsed?.isValid())
    throw new TeamMutationFailure("invalid", "Enter a valid phone number.");
  return parsed.number;
}
export async function companyDirectory(
  memberId: string,
  input: { q: string; accountId?: string; archived?: boolean; offset?: number },
) {
  const query = `%${input.q.replace(/[\\%_]/g, "\\$&")}%`;
  const offset = Math.max(0, Math.min(100_000, input.offset ?? 0));
  const rows = await getDb().execute(sql`
    select a.id,a.name,a.relationship_active as "relationshipActive",a.company_revision as revision,
      a.directory_archived_at as "archivedAt",a.owner_member_id as "ownerId",a.last_touch_at as "lastActivityAt",
      (a.service_contact_email is not null) as "portalSetupStarted", a.portal_access_enabled as "portalEnabled",a.portal_setup_status as "portalSetupStatus",a.portal_lifecycle_status as "portalLifecycle",
      exists(select 1 from partner_account_memberships pm where pm.partner_account_id=a.id and pm.status='active' and pm.accepted_at is not null) as "portalAccepted",
      exists(select 1 from partner_account_invitations pi where pi.partner_account_id=a.id and pi.status='pending' and pi.expires_at>now()) as "invitationPending",
      exists(select 1 from company_follow_ups f where f.account_id=a.id and f.member_id=${memberId}::uuid) as "followUp",
      coalesce((select jsonb_agg(cj.item order by cj.primary_contact desc,cj.created_at,cj.id) from (
        select c.id,cc.is_primary as primary_contact,cc.created_at,jsonb_build_object('id',c.id,'name',case when cc.is_general_contact then 'General contact' else trim(c.first_name||' '||c.last_name) end,'general',cc.is_general_contact,'updatedAt',c.updated_at,'email',c.email,'phone',coalesce(c.phone_e164,c.phone),'primary',cc.is_primary) item
        from contact_contexts cc join contacts c on c.id=cc.contact_id where cc.partner_account_id=a.id and c.deleted_at is null
        order by cc.is_primary desc,cc.created_at,c.id limit ${input.accountId ? 100 : 1}) cj),'[]'::jsonb) as contacts
    from partner_accounts a
    where a.portal_lifecycle_status <> 'merged'
      and (${input.accountId ?? null}::uuid is null or a.id=${input.accountId ?? null}::uuid)
      and (${Boolean(input.accountId)} or (a.directory_archived_at is not null)=${input.archived === true})
      and (${input.q === ""} or a.name ilike ${query} or exists(select 1 from contact_contexts cc join contacts c on c.id=cc.contact_id
        where cc.partner_account_id=a.id and c.deleted_at is null and (concat_ws(' ',c.first_name,c.last_name,c.email,c.phone,c.phone_e164) ilike ${query})))
    order by "followUp" desc,a.last_touch_at desc nulls last,a.created_at desc,a.id
    limit 26 offset ${offset}`);
  return {
    items: rows.slice(0, 25),
    page: { offset, nextOffset: rows.length > 25 ? offset + 25 : null },
  };
}
export async function companyActivity(accountId: string) {
  const [notes, threads, owners, outbound] = await Promise.all([
    getDb().execute(
      sql`select * from (select n.id,n.body,n.created_at as "createdAt",m.name as author from company_notes n left join team_members m on m.id=n.author_id where n.account_id=${accountId}::uuid union all select id,notes,created_at,'Company note' from partner_accounts where id=${accountId}::uuid and nullif(trim(notes),'') is not null) history order by "createdAt" desc,id desc limit 30`,
    ),
    getDb().execute(
      sql`select t.id,t.subject,t.channel,t.last_message_preview as preview,t.last_message_at as "createdAt",t.conversation_kind as kind from conversation_threads t where t.partner_account_id=${accountId}::uuid and t.inbox_segment='partners' and t.staff_scope='general' order by t.last_message_at desc nulls last,t.id desc limit 30`,
    ),
    getDb().execute(
      sql`select id,name from team_members where active=true order by name,id limit 250`,
    ),
    getDb().execute(
      sql`select id,title,notes as body,updated_at as "createdAt" from crm_tasks where partner_account_id=${accountId}::uuid and status='completed' order by updated_at desc,id desc limit 20`,
    ),
  ]);
  return { notes, threads, owners, outbound };
}
async function attachContact(
  tx: TeamMutationTransaction,
  accountId: string,
  companyName: string,
  input: CompanyWrite,
) {
  const normalizedPhone = phone(input.phone);
  const email = input.email.toLowerCase() || null;
  if (email && !z.string().email().safeParse(email).success)
    throw new TeamMutationFailure("invalid", "Enter a valid email address.");
  if (!input.contactId && !input.contactName && !email && !normalizedPhone)
    return;
  // Serialize identity creation across company forms and cooperate with unique contact keys.
  for (const value of [email, normalizedPhone].filter(Boolean).sort())
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${"company-contact:" + value}))`,
    );
  let contactId = input.contactId;
  let createdIdentity = false;
  if (!contactId) {
    const matches = await tx.execute(
      sql`select id from contacts where deleted_at is null and ((${email}::text is not null and lower(email)=${email}) or (${normalizedPhone}::text is not null and phone_e164=${normalizedPhone})) limit 2`,
    );
    if (matches.length)
      throw new TeamMutationFailure(
        "conflict",
        matches.length > 1
          ? "The phone and email belong to different contacts. Choose the correct person."
          : "This contact is already saved. Link the existing contact to this company.",
        {
          fieldErrors:
            matches.length === 1
              ? { existingContactId: String(matches[0]!["id"]) }
              : {},
        },
      );
    const parts = (input.contactName || companyName).split(/\s+/);
    const [created] = await tx
      .insert(contacts)
      .values({
        firstName: parts.shift()!,
        lastName: parts.join(" "),
        company: companyName,
        email,
        phone: normalizedPhone,
        phoneE164: normalizedPhone,
        source: "commercial_company",
        partnerStatus: "prospect",
      })
      .returning({ id: contacts.id });
    contactId = created!.id;
    createdIdentity = true;
  } else {
    const [existing] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(eq(contacts.id, contactId), sql`${contacts.deletedAt} is null`),
      )
      .limit(1);
    if (!existing)
      throw new TeamMutationFailure("invalid", "That contact is unavailable.");
  }
  const existing = await tx
    .select({ id: contactContexts.id })
    .from(contactContexts)
    .where(eq(contactContexts.partnerAccountId, accountId))
    .limit(1);
  await tx
    .insert(contactContexts)
    .values({
      contactId,
      kind: "partners",
      partnerAccountId: accountId,
      isPrimary: existing.length === 0,
      isGeneralContact: !input.contactId && !input.contactName,
    })
    .onConflictDoNothing();
  if (createdIdentity)
    await tx
      .update(contacts)
      .set({ partnerAccountId: accountId })
      .where(eq(contacts.id, contactId));
}
export async function writeCompany(
  tx: TeamMutationTransaction,
  memberId: string,
  input: CompanyWrite,
  expectedVersion: string | null | undefined,
) {
  let accountId = input.accountId;
  if (input.action === "create") {
    if (!input.name)
      throw new TeamMutationFailure("invalid", "Enter a company name.");
    const normalizedName = normalizeCompanyName(input.name);
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${"company:" + normalizedName}))`,
    );
    const [existing] = await tx
      .select({ id: partnerAccounts.id })
      .from(partnerAccounts)
      .where(eq(partnerAccounts.normalizedName, normalizedName))
      .limit(1);
    if (existing)
      throw new TeamMutationFailure(
        "conflict",
        "This company is already saved. Open it to continue.",
        { fieldErrors: { existingAccountId: existing.id } },
      );
    const [created] = await tx
      .insert(partnerAccounts)
      .values({
        name: input.name,
        normalizedName,
        ownerMemberId: memberId,
        source: "commercial_company",
        status: "imported",
        portalAccessEnabled: false,
        portalSetupStatus: "rates_required",
      })
      .returning({ id: partnerAccounts.id });
    accountId = created!.id;
    await attachContact(tx, accountId, input.name, input);
  } else if (!accountId)
    throw new TeamMutationFailure("invalid", "Choose a company.");
  const [account] = await tx
    .select()
    .from(partnerAccounts)
    .where(eq(partnerAccounts.id, accountId!))
    .for("update")
    .limit(1);
  if (!account || account.portalLifecycleStatus === "merged")
    throw new TeamMutationFailure("invalid", "This company is unavailable.");
  if (
    input.action !== "create" &&
    input.action !== "followup" &&
    String(account.companyRevision) !== expectedVersion
  )
    throw new TeamMutationFailure(
      "conflict",
      "This company changed. Review the latest details and save again.",
      { fieldErrors: { version: "Use the latest company version." } },
    );
  if (input.action === "followup") {
    if (typeof input.marked !== "boolean")
      throw new TeamMutationFailure("invalid", "Choose marked or unmarked.");
    if (input.marked)
      await tx
        .insert(companyFollowUps)
        .values({ accountId: account.id, memberId })
        .onConflictDoNothing();
    else
      await tx
        .delete(companyFollowUps)
        .where(
          and(
            eq(companyFollowUps.accountId, account.id),
            eq(companyFollowUps.memberId, memberId),
          ),
        );
    return {
      accountId: account.id,
      revision: account.companyRevision,
      followUp: input.marked,
    };
  }
  if (input.action === "primary" || input.action === "contact-update") {
    if (!input.contactId)
      throw new TeamMutationFailure("invalid", "Choose a contact.");
    const [association] = await tx
      .select()
      .from(contactContexts)
      .where(
        and(
          eq(contactContexts.contactId, input.contactId),
          eq(contactContexts.partnerAccountId, account.id),
        ),
      )
      .limit(1);
    if (!association)
      throw new TeamMutationFailure(
        "invalid",
        "That contact is not linked to this company.",
      );
    if (input.action === "primary") {
      await tx
        .update(contactContexts)
        .set({ isPrimary: false })
        .where(eq(contactContexts.partnerAccountId, account.id));
      await tx
        .update(contactContexts)
        .set({ isPrimary: true })
        .where(eq(contactContexts.id, association.id));
    } else {
      const [person] = await tx
        .select()
        .from(contacts)
        .where(eq(contacts.id, input.contactId))
        .for("update")
        .limit(1);
      if (
        !person ||
        person.deletedAt ||
        person.updatedAt.getTime() !== Date.parse(input.contactVersion ?? "")
      )
        throw new TeamMutationFailure(
          "conflict",
          "This contact changed. Review the latest details and save again.",
          { fieldErrors: { version: "Use the latest contact version." } },
        );
      const email = input.email.toLowerCase() || null;
      if (email && !z.string().email().safeParse(email).success)
        throw new TeamMutationFailure("invalid", "Enter a valid email.");
      const normalizedPhone = phone(input.phone);
      const matches = await tx.execute(
        sql`select id from contacts where id<>${input.contactId}::uuid and ((${email}::text is not null and lower(email)=${email}) or (${normalizedPhone}::text is not null and phone_e164=${normalizedPhone})) limit 1`,
      );
      if (matches.length)
        throw new TeamMutationFailure(
          "conflict",
          "These details belong to another contact. Link that person instead.",
        );
      const parts = (input.contactName || account.name).split(/\s+/);
      await tx
        .update(contacts)
        .set({
          firstName: parts.shift()!,
          lastName: parts.join(" "),
          email,
          phone: normalizedPhone,
          phoneE164: normalizedPhone,
          updatedAt: new Date(),
        })
        .where(eq(contacts.id, input.contactId));
      await tx
        .update(contactContexts)
        .set({ isGeneralContact: !input.contactName })
        .where(eq(contactContexts.id, association.id));
    }
  }
  if (
    input.action === "contact" &&
    !input.contactId &&
    !input.contactName &&
    !input.phone &&
    !input.email
  )
    throw new TeamMutationFailure(
      "invalid",
      "Add a name, phone number, or email.",
    );
  if (input.action === "contact")
    await attachContact(tx, account.id, account.name, input);
  if (input.action === "archive" && typeof input.archived !== "boolean")
    throw new TeamMutationFailure("invalid", "Choose archive or restore.");
  if (input.action === "note" && !input.note)
    throw new TeamMutationFailure("invalid", "Enter a note.");
  if (input.note)
    await tx
      .insert(companyNotes)
      .values({ accountId: account.id, authorId: memberId, body: input.note });
  if (input.ownerId) {
    const members = await tx.execute(
      sql`select id from team_members where id=${input.ownerId}::uuid and active=true`,
    );
    if (!members.length)
      throw new TeamMutationFailure("invalid", "Choose an active employee.");
  }
  if (input.action === "portal-prepare" && !account.relationshipActive)
    throw new TeamMutationFailure(
      "invalid",
      "Activate the partner relationship first.",
    );
  if (input.action === "portal-prepare" && (!input.contactName || !input.email))
    throw new TeamMutationFailure(
      "invalid",
      "Enter the administrator name and email.",
    );
  if (
    input.action === "portal-prepare" &&
    !z.string().email().safeParse(input.email).success
  )
    throw new TeamMutationFailure(
      "invalid",
      "Enter a valid administrator email.",
    );
  if (input.action === "update" && input.name) {
    const normalizedName = normalizeCompanyName(input.name);
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${"company:" + normalizedName}))`,
    );
    const duplicate = await tx.execute(
      sql`select id from partner_accounts where normalized_name=${normalizedName} and id<>${account.id}::uuid limit 1`,
    );
    if (duplicate.length)
      throw new TeamMutationFailure(
        "conflict",
        "This company name is already saved.",
        { fieldErrors: { existingAccountId: String(duplicate[0]!["id"]) } },
      );
  }
  await tx
    .update(partnerAccounts)
    .set({
      ...(input.action === "update"
        ? {
            ...(input.name
              ? {
                  name: input.name,
                  normalizedName: normalizeCompanyName(input.name),
                }
              : {}),
            ...(input.ownerId !== undefined
              ? { ownerMemberId: input.ownerId }
              : {}),
          }
        : {}),
      ...(input.action === "activate" ? { relationshipActive: true } : {}),
      ...(input.action === "archive"
        ? { directoryArchivedAt: input.archived ? new Date() : null }
        : {}),
      ...(input.action === "portal-prepare"
        ? {
            serviceContactName: input.contactName,
            serviceContactEmail: input.email.toLowerCase(),
            ...(account.portalAccessEnabled
              ? {}
              : { portalSetupStatus: "rates_required" as const }),
          }
        : {}),
      ...(input.note ? { lastTouchAt: new Date() } : {}),
      companyRevision: account.companyRevision + 1,
      updatedAt: new Date(),
    })
    .where(eq(partnerAccounts.id, account.id));
  return { accountId: account.id, revision: account.companyRevision + 1 };
}
