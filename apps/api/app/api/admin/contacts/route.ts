import { residentialContactCondition } from "@/lib/commercial-context";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  getDb,
  contacts,
  contactProperties,
  properties,
  appointments,
  quotes,
  crmPipeline,
  crmTasks,
} from "@/db";
import { getAuditActorFromRequest, recordAuditEvent } from "@/lib/audit";
import { requirePermission } from "@/lib/permissions";
import { isAdminRequest } from "../../web/admin";
import { normalizePhone } from "../../web/utils";
import { forwardGeocode } from "@/lib/geocode";
import {
  isPropertyAddressConflict,
  normalizePropertyAddress,
} from "@/lib/property-write";
import {
  getContactAssigneeMap,
  setContactAssignee,
} from "@/lib/contact-assignees";
import { getDefaultSalesAssigneeMemberId } from "@/lib/sales-scorecard";
import type { SQL } from "drizzle-orm";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  ilike,
  isNull,
  isNotNull,
  or,
  sql,
} from "drizzle-orm";

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 200;
const PIPELINE_STAGES = [
  "new",
  "contacted",
  "quoted",
  "in_person_quote",
  "qualified",
  "won",
  "lost",
] as const;
type PipelineStage = (typeof PIPELINE_STAGES)[number];
const PIPELINE_STAGE_SET = new Set<string>(PIPELINE_STAGES);

function isContactNoteTask(task: {
  status: string | null;
  dueAt: Date | null;
  title: string | null;
  notes: string | null;
}): boolean {
  if (task.status !== "completed") return false;
  if (task.dueAt) return false;
  const body = (task.notes ?? task.title ?? "").trim();
  return body.length > 0;
}

function parseLimit(value: string | null): number {
  if (!value) return DEFAULT_LIMIT;
  const parsed = Number(value);
  if (Number.isNaN(parsed) || parsed <= 0) return DEFAULT_LIMIT;
  return Math.min(Math.floor(parsed), MAX_LIMIT);
}

function parseOffset(value: string | null): number {
  if (!value) return 0;
  const parsed = Number(value);
  if (Number.isNaN(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

function sanitizeSearchTerm(term: string): string {
  return term.replace(/[%_]/g, "\\$&").replace(/\s+/g, " ").trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function extractPgMeta(error: unknown): { code?: string; constraint?: string } {
  const direct = isRecord(error) ? error : null;
  const directCode =
    direct && typeof direct["code"] === "string" ? direct["code"] : undefined;
  const directConstraint =
    direct && typeof direct["constraint_name"] === "string"
      ? direct["constraint_name"]
      : undefined;
  if (directCode || directConstraint)
    return { code: directCode, constraint: directConstraint };

  const cause = direct && isRecord(direct["cause"]) ? direct["cause"] : null;
  const causeCode =
    cause && typeof cause["code"] === "string" ? cause["code"] : undefined;
  const causeConstraint =
    cause && typeof cause["constraint_name"] === "string"
      ? cause["constraint_name"]
      : undefined;
  return { code: causeCode, constraint: causeConstraint };
}

export async function GET(request: NextRequest): Promise<Response> {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const permissionError = await requirePermission(request, "contacts.read");
  if (permissionError) return permissionError;

  const { searchParams } = request.nextUrl;
  const quoteSearch = searchParams.get("purpose") === "quote";
  if (quoteSearch) {
    const quotePermissionError = await requirePermission(
      request,
      "quotes.write",
    );
    if (quotePermissionError) return quotePermissionError;
  }
  const db = getDb();
  const deletedOnly = searchParams.get("deleted") === "only";
  if (deletedOnly) {
    const restorePermissionError = await requirePermission(
      request,
      "contacts.restore",
    );
    if (restorePermissionError) return restorePermissionError;
  }
  const rawSearch = searchParams.get("q");
  const contactIdRaw = searchParams.get("contactId");
  const contactIdFilter =
    contactIdRaw && contactIdRaw.trim().length > 0 ? contactIdRaw.trim() : null;
  const searchTerm = rawSearch ? sanitizeSearchTerm(rawSearch) : null;
  const excludeOutbound = searchParams.get("excludeOutbound") === "1";
  const onlyOutbound = searchParams.get("onlyOutbound") === "1";
  const limit = contactIdFilter ? 1 : parseLimit(searchParams.get("limit"));
  const offset = contactIdFilter ? 0 : parseOffset(searchParams.get("offset"));

  const likePattern =
    searchTerm && searchTerm.length > 0
      ? `%${searchTerm.replace(/\s+/g, "%")}%`
      : null;

  let propertyContactIds: string[] = [];
  if (likePattern) {
    const associationMatches = await db
      .select({ contactId: contactProperties.contactId })
      .from(contactProperties)
      .innerJoin(properties, eq(contactProperties.propertyId, properties.id))
      .where(
        or(
          ilike(properties.addressLine1, likePattern),
          ilike(properties.addressLine2, likePattern),
          ilike(properties.city, likePattern),
          ilike(properties.state, likePattern),
          ilike(properties.postalCode, likePattern),
        ),
      );
    const compatibilityMatches = await db
      .select({ contactId: properties.contactId })
      .from(properties)
      .where(
        or(
          ilike(properties.addressLine1, likePattern),
          ilike(properties.addressLine2, likePattern),
          ilike(properties.city, likePattern),
          ilike(properties.state, likePattern),
          ilike(properties.postalCode, likePattern),
        ),
      );
    propertyContactIds = [...associationMatches, ...compatibilityMatches]
      .map((row) => row.contactId)
      .filter((id): id is string => Boolean(id));
    propertyContactIds = Array.from(new Set(propertyContactIds));
  }

  // Soft-deleted contacts stay linked for recovery and historical records.
  // They are excluded by default and are exposed only through the explicit,
  // separately permission-gated recovery query.
  const filters: SQL<unknown>[] = [
    deletedOnly ? isNotNull(contacts.deletedAt) : isNull(contacts.deletedAt),
  ];

  if (contactIdFilter) {
    filters.push(eq(contacts.id, contactIdFilter));
  } else if (likePattern) {
    const searchFilters: SQL<unknown>[] = [
      ilike(contacts.firstName, likePattern),
      ilike(contacts.lastName, likePattern),
      ilike(contacts.email, likePattern),
      ilike(contacts.phone, likePattern),
      ilike(contacts.phoneE164, likePattern),
      ilike(contacts.company, likePattern),
    ];
    if (propertyContactIds.length > 0) {
      searchFilters.push(inArray(contacts.id, propertyContactIds));
    }
    filters.push(or(...searchFilters)!);
  }

  if (onlyOutbound && !contactIdFilter) {
    filters.push(sql`coalesce(${contacts.source}, '') ilike ${"outbound:%"}`);
  } else if (excludeOutbound && !contactIdFilter) {
    filters.push(
      sql`coalesce(${contacts.source}, '') not ilike ${"outbound:%"}`,
    );
  }

  // Quoting supports both household and business clients. The ordinary
  // Contacts workspace retains its residential filter and classification.
  if (searchParams.get("scope") === "customers" && !contactIdFilter)
    filters.push(
      sql`coalesce(${contacts.source}, '') not ilike ${"outbound:%"}`,
    );
  if (
    searchParams.get("scope") !== "customers" &&
    !quoteSearch &&
    !onlyOutbound &&
    !contactIdFilter
  )
    filters.push(residentialContactCondition());

  const whereClause =
    filters.length === 0
      ? undefined
      : filters.length === 1
        ? filters[0]
        : and(...filters);

  const totalResult = whereClause
    ? await db
        .select({ count: sql<number>`count(*)` })
        .from(contacts)
        .where(whereClause)
    : await db.select({ count: sql<number>`count(*)` }).from(contacts);
  const total = Number(totalResult[0]?.count ?? 0);

  const fallbackAssignees = await getContactAssigneeMap(db);

  const selectWithSalesperson = {
    id: contacts.id,
    firstName: contacts.firstName,
    lastName: contacts.lastName,
    company: contacts.company,
    email: contacts.email,
    phone: contacts.phone,
    phoneE164: contacts.phoneE164,
    salespersonMemberId: contacts.salespersonMemberId,
    source: contacts.source,
    deletedAt: contacts.deletedAt,
    purgeEligibleAt: contacts.purgeEligibleAt,
    createdAt: contacts.createdAt,
    updatedAt: contacts.updatedAt,
  } as const;

  const selectWithoutSalesperson = {
    id: contacts.id,
    firstName: contacts.firstName,
    lastName: contacts.lastName,
    company: contacts.company,
    email: contacts.email,
    phone: contacts.phone,
    phoneE164: contacts.phoneE164,
    source: contacts.source,
    deletedAt: contacts.deletedAt,
    purgeEligibleAt: contacts.purgeEligibleAt,
    createdAt: contacts.createdAt,
    updatedAt: contacts.updatedAt,
  } as const;

  let contactRows: Array<{
    id: string;
    firstName: string;
    lastName: string;
    company: string | null;
    email: string | null;
    phone: string | null;
    phoneE164: string | null;
    salespersonMemberId: string | null;
    source: string | null;
    deletedAt: Date | null;
    purgeEligibleAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }> = [];

  try {
    const baseQuery = db.select(selectWithSalesperson).from(contacts);
    const rows = await (whereClause
      ? baseQuery
          .where(whereClause)
          .orderBy(desc(contacts.updatedAt))
          .limit(limit)
          .offset(offset)
      : baseQuery
          .orderBy(desc(contacts.updatedAt))
          .limit(limit)
          .offset(offset));
    contactRows = rows.map((row) => ({
      ...row,
      salespersonMemberId:
        row.salespersonMemberId ?? fallbackAssignees[row.id] ?? null,
    }));
  } catch (error) {
    const meta = extractPgMeta(error);
    if (meta.code !== "42703") throw error;
    const baseQuery = db.select(selectWithoutSalesperson).from(contacts);
    const rows = await (whereClause
      ? baseQuery
          .where(whereClause)
          .orderBy(desc(contacts.updatedAt))
          .limit(limit)
          .offset(offset)
      : baseQuery
          .orderBy(desc(contacts.updatedAt))
          .limit(limit)
          .offset(offset));
    contactRows = rows.map((row) => ({
      ...row,
      salespersonMemberId: fallbackAssignees[row.id] ?? null,
    }));
  }

  const contactIds = contactRows.map((row) => row.id);

  const propertySelection = {
    id: properties.id,
    addressLine1: properties.addressLine1,
    addressLine2: properties.addressLine2,
    city: properties.city,
    state: properties.state,
    postalCode: properties.postalCode,
    createdAt: properties.createdAt,
  } as const;
  const associatedPropertyRows =
    contactIds.length > 0
      ? await db
          .select({
            ...propertySelection,
            contactId: contactProperties.contactId,
          })
          .from(contactProperties)
          .innerJoin(
            properties,
            eq(contactProperties.propertyId, properties.id),
          )
          .where(inArray(contactProperties.contactId, contactIds))
      : [];
  const compatibilityPropertyRows =
    contactIds.length > 0
      ? await db
          .select({ ...propertySelection, contactId: properties.contactId })
          .from(properties)
          .where(inArray(properties.contactId, contactIds))
      : [];
  const propertyRows = Array.from(
    new Map(
      [...associatedPropertyRows, ...compatibilityPropertyRows].map((row) => [
        `${row.contactId ?? "unlinked"}:${row.id}`,
        row,
      ]),
    ).values(),
  );

  const pipelineRows =
    contactIds.length > 0
      ? await db
          .select({
            contactId: crmPipeline.contactId,
            stage: crmPipeline.stage,
            notes: crmPipeline.notes,
            updatedAt: crmPipeline.updatedAt,
          })
          .from(crmPipeline)
          .where(inArray(crmPipeline.contactId, contactIds))
      : [];

  const taskRows =
    contactIds.length > 0
      ? await db
          .select({
            id: crmTasks.id,
            contactId: crmTasks.contactId,
            title: crmTasks.title,
            dueAt: crmTasks.dueAt,
            assignedTo: crmTasks.assignedTo,
            status: crmTasks.status,
            notes: crmTasks.notes,
            createdAt: crmTasks.createdAt,
            updatedAt: crmTasks.updatedAt,
          })
          .from(crmTasks)
          .where(inArray(crmTasks.contactId, contactIds))
          .orderBy(
            sql`case when ${crmTasks.status} = 'open' then 0 else 1 end`,
            asc(crmTasks.dueAt),
            desc(crmTasks.createdAt),
          )
      : [];

  const appointmentStats =
    contactIds.length > 0
      ? await db
          .select({
            contactId: appointments.contactId,
            count: sql<number>`count(*)`,
            latest: sql<Date | null>`max(coalesce(${appointments.updatedAt}, ${appointments.startAt}))`,
          })
          .from(appointments)
          .where(inArray(appointments.contactId, contactIds))
          .groupBy(appointments.contactId)
      : [];

  const quoteStats =
    contactIds.length > 0
      ? await db
          .select({
            contactId: quotes.contactId,
            count: sql<number>`count(*)`,
            latest: sql<Date | null>`max(${quotes.updatedAt})`,
          })
          .from(quotes)
          .where(inArray(quotes.contactId, contactIds))
          .groupBy(quotes.contactId)
      : [];

  const propertyMap = new Map<string, typeof propertyRows>();
  for (const property of propertyRows) {
    if (!property.contactId) continue;
    if (!propertyMap.has(property.contactId)) {
      propertyMap.set(property.contactId, []);
    }
    propertyMap.get(property.contactId)!.push(property);
  }

  const pipelineMap = new Map<
    string,
    { stage: string; notes: string | null; updatedAt: Date | null }
  >();
  for (const pipeline of pipelineRows) {
    if (!pipeline.contactId) continue;
    pipelineMap.set(pipeline.contactId, {
      stage: pipeline.stage ?? "new",
      notes: pipeline.notes ?? null,
      updatedAt: pipeline.updatedAt ?? null,
    });
  }

  const tasksMap = new Map<string, typeof taskRows>();
  for (const task of taskRows) {
    if (!task.contactId) continue;
    if (!tasksMap.has(task.contactId)) {
      tasksMap.set(task.contactId, []);
    }
    tasksMap.get(task.contactId)!.push(task);
  }

  const appointmentMap = new Map<
    string,
    { count: number; latest: Date | null }
  >();
  for (const stat of appointmentStats) {
    if (!stat.contactId) continue;
    appointmentMap.set(stat.contactId, {
      count: Number(stat.count),
      latest: stat.latest,
    });
  }

  const quoteMap = new Map<string, { count: number; latest: Date | null }>();
  for (const stat of quoteStats) {
    if (!stat.contactId) continue;
    quoteMap.set(stat.contactId, {
      count: Number(stat.count),
      latest: stat.latest,
    });
  }

  const contactsDto = contactRows.map((contact) => {
    const propertiesForContact = propertyMap.get(contact.id) ?? [];
    const appointmentStat = appointmentMap.get(contact.id);
    const quoteStat = quoteMap.get(contact.id);
    const pipeline = pipelineMap.get(contact.id);
    const tasksForContact = tasksMap.get(contact.id) ?? [];

    const reminderTasks = tasksForContact
      .filter((task) => task.status === "open" && task.dueAt instanceof Date)
      .sort(
        (a, b) => (a.dueAt?.getTime?.() ?? 0) - (b.dueAt?.getTime?.() ?? 0),
      );
    const reminders = reminderTasks.slice(0, 3).map((task) => ({
      id: task.id,
      title: task.title ?? "Reminder",
      notes: task.notes ?? null,
      dueAt: task.dueAt ? task.dueAt.toISOString() : null,
      assignedTo: task.assignedTo ?? null,
      status: task.status,
      createdAt: task.createdAt.toISOString(),
      updatedAt: task.updatedAt.toISOString(),
    }));

    const noteTasks = tasksForContact.filter(isContactNoteTask);

    const notes = noteTasks
      .slice()
      .sort(
        (a, b) =>
          (b.updatedAt?.getTime?.() ?? 0) - (a.updatedAt?.getTime?.() ?? 0),
      )
      .map((task) => ({
        id: task.id,
        body: (task.notes ?? task.title ?? "").trim(),
        createdAt: task.createdAt.toISOString(),
        updatedAt: task.updatedAt.toISOString(),
      }));

    const latestNoteUpdatedAt =
      noteTasks
        .map((task) => task.updatedAt)
        .filter((value): value is Date => value instanceof Date)
        .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

    const dates = [
      toDate(contact.updatedAt),
      toDate(appointmentStat?.latest ?? null),
      toDate(quoteStat?.latest ?? null),
      toDate(latestNoteUpdatedAt),
    ];
    const lastActivity =
      dates
        .filter((value): value is Date => value instanceof Date)
        .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

    const fullName = `${contact.firstName} ${contact.lastName}`.trim();

    return {
      id: contact.id,
      name: fullName,
      firstName: contact.firstName,
      lastName: contact.lastName,
      companyName: contact.company,
      email: contact.email,
      phone: contact.phone,
      phoneE164: contact.phoneE164,
      salespersonMemberId: contact.salespersonMemberId ?? null,
      source: contact.source ?? null,
      deletedAt: contact.deletedAt?.toISOString() ?? null,
      recoverableUntil: contact.purgeEligibleAt?.toISOString() ?? null,
      createdAt: contact.createdAt.toISOString(),
      updatedAt: contact.updatedAt.toISOString(),
      lastActivityAt: lastActivity ? lastActivity.toISOString() : null,
      pipeline: {
        stage: pipeline?.stage ?? "new",
        notes: pipeline?.notes ?? null,
        updatedAt: pipeline?.updatedAt
          ? pipeline.updatedAt.toISOString()
          : null,
      },
      properties: propertiesForContact.map((property) => ({
        id: property.id,
        addressLine1: property.addressLine1,
        addressLine2: property.addressLine2,
        city: property.city,
        state: property.state,
        postalCode: property.postalCode,
        createdAt: property.createdAt.toISOString(),
      })),
      notes,
      notesCount: notes.length,
      reminders,
      remindersCount: reminderTasks.length,
      stats: {
        appointments: appointmentStat?.count ?? 0,
        quotes: quoteStat?.count ?? 0,
      },
    };
  });

  const nextOffset = offset + contactsDto.length;

  return NextResponse.json({
    contacts: contactsDto,
    pagination: {
      limit,
      offset,
      total,
      nextOffset: nextOffset < total ? nextOffset : null,
    },
  });
}

export async function POST(request: NextRequest): Promise<Response> {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const permissionError = await requirePermission(request, "contacts.write");
  if (permissionError) return permissionError;

  const payload = (await request.json().catch(() => null)) as unknown;
  if (!payload || typeof payload !== "object") {
    return NextResponse.json({ error: "invalid_payload" }, { status: 400 });
  }

  const {
    firstName,
    lastName,
    email,
    phone,
    source,
    salespersonMemberId,
    pipelineStage,
    pipelineNotes,
    property: propertyInput,
  } = payload as Record<string, unknown>;

  if (typeof firstName !== "string" || firstName.trim().length === 0) {
    return NextResponse.json({ error: "first_name_required" }, { status: 400 });
  }
  if (typeof lastName !== "string" || lastName.trim().length === 0) {
    return NextResponse.json({ error: "last_name_required" }, { status: 400 });
  }

  const stageValue =
    typeof pipelineStage === "string" ? pipelineStage.trim() : "";
  const resolvedStage: PipelineStage = PIPELINE_STAGE_SET.has(stageValue)
    ? (stageValue as PipelineStage)
    : "new";
  const resolvedNotes =
    typeof pipelineNotes === "string" && pipelineNotes.trim().length > 0
      ? pipelineNotes.trim()
      : null;

  const hasProperty = Boolean(
    propertyInput && typeof propertyInput === "object",
  );
  const propertyValues = hasProperty
    ? (propertyInput as Record<string, unknown>)
    : null;
  const addressLine1 = hasProperty ? propertyValues?.["addressLine1"] : null;
  const addressLine2 = hasProperty ? propertyValues?.["addressLine2"] : null;
  const city = hasProperty ? propertyValues?.["city"] : null;
  const state = hasProperty ? propertyValues?.["state"] : null;
  const postalCode = hasProperty ? propertyValues?.["postalCode"] : null;

  if (hasProperty) {
    if (typeof addressLine1 !== "string" || addressLine1.trim().length === 0) {
      return NextResponse.json({ error: "address_required" }, { status: 400 });
    }
    if (typeof city !== "string" || city.trim().length === 0) {
      return NextResponse.json({ error: "city_required" }, { status: 400 });
    }
    if (typeof state !== "string" || state.trim().length === 0) {
      return NextResponse.json({ error: "state_required" }, { status: 400 });
    }
    if (typeof postalCode !== "string" || postalCode.trim().length === 0) {
      return NextResponse.json(
        { error: "postal_code_required" },
        { status: 400 },
      );
    }
  }

  let normalizedPhone: { raw: string; e164: string } | null = null;
  if (typeof phone === "string" && phone.trim().length > 0) {
    try {
      normalizedPhone = normalizePhone(phone);
    } catch {
      return NextResponse.json({ error: "invalid_phone" }, { status: 400 });
    }
  }

  const normalizedSalespersonMemberId =
    typeof salespersonMemberId === "string" &&
    salespersonMemberId.trim().length > 0
      ? salespersonMemberId.trim()
      : salespersonMemberId === null
        ? null
        : undefined;

  if (
    normalizedSalespersonMemberId !== undefined &&
    normalizedSalespersonMemberId !== null &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      normalizedSalespersonMemberId,
    )
  ) {
    return NextResponse.json({ error: "invalid_salesperson" }, { status: 400 });
  }

  const actor = getAuditActorFromRequest(request);
  const db = getDb();
  const resolvedSource =
    typeof source === "string" && source.trim().length > 0
      ? source.trim().slice(0, 120)
      : "manual";

  try {
    const result = await db.transaction(async (tx) => {
      const defaultAssigneeMemberId = await getDefaultSalesAssigneeMemberId(tx);
      const baseValues: typeof contacts.$inferInsert = {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email:
          typeof email === "string" && email.trim().length
            ? email.trim()
            : null,
        phone:
          normalizedPhone?.raw ??
          (typeof phone === "string" ? phone.trim() : null),
        phoneE164: normalizedPhone?.e164 ?? null,
        salespersonMemberId:
          normalizedSalespersonMemberId !== undefined
            ? normalizedSalespersonMemberId
            : defaultAssigneeMemberId,
        source: resolvedSource,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const returningWithSalesperson = {
        id: contacts.id,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        email: contacts.email,
        phone: contacts.phone,
        phoneE164: contacts.phoneE164,
        salespersonMemberId: contacts.salespersonMemberId,
        createdAt: contacts.createdAt,
        updatedAt: contacts.updatedAt,
      } as const;

      const returningWithoutSalesperson = {
        id: contacts.id,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        email: contacts.email,
        phone: contacts.phone,
        phoneE164: contacts.phoneE164,
        createdAt: contacts.createdAt,
        updatedAt: contacts.updatedAt,
      } as const;

      let contact:
        | ({
            id: string;
            firstName: string;
            lastName: string;
            email: string | null;
            phone: string | null;
            phoneE164: string | null;
            createdAt: Date;
            updatedAt: Date;
          } & { salespersonMemberId?: string | null })
        | null = null;

      try {
        const values: typeof contacts.$inferInsert =
          normalizedSalespersonMemberId !== undefined
            ? {
                ...baseValues,
                salespersonMemberId: normalizedSalespersonMemberId,
              }
            : baseValues;

        const [row] = await tx
          .insert(contacts)
          .values(values)
          .returning(returningWithSalesperson);
        contact = row ?? null;
      } catch (error) {
        const meta = extractPgMeta(error);
        if (meta.code !== "42703") {
          throw error;
        }
        const [row] = await tx
          .insert(contacts)
          .values(baseValues)
          .returning(returningWithoutSalesperson);
        contact = row ? { ...row, salespersonMemberId: null } : null;
      }

      if (!contact) {
        throw new Error("contact_insert_failed");
      }

      if (normalizedSalespersonMemberId !== undefined) {
        const shouldFallback = contact.salespersonMemberId == null;
        if (shouldFallback) {
          await setContactAssignee(tx, {
            contactId: contact.id,
            memberId: normalizedSalespersonMemberId,
            actorId: actor.id ?? null,
          });
          contact.salespersonMemberId = normalizedSalespersonMemberId;
        }
      }

      let property: typeof properties.$inferSelect | null = null;
      let propertyCreated = false;
      if (hasProperty) {
        const normalizedAddress = normalizePropertyAddress({
          addressLine1: addressLine1 as string,
          addressLine2: typeof addressLine2 === "string" ? addressLine2 : null,
          city: city as string,
          state: state as string,
          postalCode: postalCode as string,
        });
        const geo = await forwardGeocode(normalizedAddress);

        const [existingProperty] = await tx
          .select()
          .from(properties)
          .where(eq(properties.addressKey, normalizedAddress.addressKey))
          .limit(1);
        property = existingProperty ?? null;

        if (!property) {
          const [createdProperty] = await tx
            .insert(properties)
            .values({
              contactId: contact.id,
              addressKey: normalizedAddress.addressKey,
              addressLine1: normalizedAddress.addressLine1,
              addressLine2: normalizedAddress.addressLine2,
              city: normalizedAddress.city,
              state: normalizedAddress.state,
              postalCode: normalizedAddress.postalCode,
              lat:
                geo?.lat !== undefined && geo?.lat !== null
                  ? geo.lat.toString()
                  : null,
              lng:
                geo?.lng !== undefined && geo?.lng !== null
                  ? geo.lng.toString()
                  : null,
            })
            .onConflictDoNothing()
            .returning();
          property = createdProperty ?? null;
          propertyCreated = Boolean(property);
        }

        if (!property) {
          const [concurrentProperty] = await tx
            .select()
            .from(properties)
            .where(eq(properties.addressKey, normalizedAddress.addressKey))
            .limit(1);
          property = concurrentProperty ?? null;
        }

        if (!property) {
          throw new Error("property_resolve_failed");
        }

        await tx
          .insert(contactProperties)
          .values({
            contactId: contact.id,
            propertyId: property.id,
            relationship: "customer",
          })
          .onConflictDoNothing();
      }

      await tx
        .insert(crmPipeline)
        .values({
          contactId: contact.id,
          stage: resolvedStage,
          notes: null,
        })
        .onConflictDoNothing({
          target: crmPipeline.contactId,
        });

      if (resolvedNotes) {
        await tx.insert(crmTasks).values({
          contactId: contact.id,
          title: "Note",
          status: "completed",
          notes: resolvedNotes,
          dueAt: null,
          assignedTo: null,
        });
      }

      return { contact, property, propertyCreated };
    });

    const { contact, property, propertyCreated } = result;

    await recordAuditEvent({
      actor,
      action: "contact.created",
      entityType: "contact",
      entityId: contact.id,
      meta: {
        propertyId: property?.id ?? null,
        source: resolvedSource,
      },
    });

    if (property?.id) {
      await recordAuditEvent({
        actor,
        action: propertyCreated ? "property.created" : "property.linked",
        entityType: "property",
        entityId: property.id,
        meta: { contactId: contact.id, propertyCreated },
      });
    }

    return NextResponse.json({
      contact: {
        id: contact.id,
        firstName: contact.firstName,
        lastName: contact.lastName,
        email: contact.email,
        phone: contact.phone,
        phoneE164: contact.phoneE164,
        salespersonMemberId: contact.salespersonMemberId ?? null,
        createdAt: contact.createdAt.toISOString(),
        updatedAt: contact.updatedAt.toISOString(),
        pipeline: {
          stage: resolvedStage,
          notes: null,
          updatedAt: contact.updatedAt.toISOString(),
        },
        property: property
          ? {
              id: property.id,
              addressLine1: property.addressLine1,
              addressLine2: property.addressLine2,
              city: property.city,
              state: property.state,
              postalCode: property.postalCode,
            }
          : null,
      },
    });
  } catch (error) {
    const meta = extractPgMeta(error);
    if (isPropertyAddressConflict(error)) {
      return NextResponse.json(
        {
          error: "property_already_exists",
          message:
            "A property with this street, state, and postal code already exists.",
        },
        { status: 409 },
      );
    }

    if (meta.code === "23505") {
      const normalizedEmail =
        typeof email === "string" && email.trim().length ? email.trim() : null;
      const normalizedPhoneRaw =
        typeof phone === "string" && phone.trim().length ? phone.trim() : null;
      const normalizedPhoneE164 = normalizedPhone?.e164 ?? null;

      const conditions: SQL[] = [];
      if (normalizedEmail) conditions.push(eq(contacts.email, normalizedEmail));
      if (normalizedPhoneE164)
        conditions.push(eq(contacts.phoneE164, normalizedPhoneE164));
      if (normalizedPhoneRaw)
        conditions.push(eq(contacts.phone, normalizedPhoneRaw));

      const whereClause =
        conditions.length === 0
          ? undefined
          : conditions.length === 1
            ? conditions[0]
            : or(...conditions);

      const existing = whereClause
        ? await db
            .select({
              id: contacts.id,
              firstName: contacts.firstName,
              lastName: contacts.lastName,
              email: contacts.email,
              phone: contacts.phone,
              phoneE164: contacts.phoneE164,
            })
            .from(contacts)
            .where(whereClause)
            .limit(1)
            .then((rows) => rows[0] ?? null)
        : null;

      return NextResponse.json(
        {
          error: "contact_already_exists",
          existingContact: existing,
        },
        { status: 409 },
      );
    }

    const message =
      error instanceof Error ? error.message : "contact_create_failed";
    const status = message === "contact_insert_failed" ? 500 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
function toDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  const parsed = new Date(value as string);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
