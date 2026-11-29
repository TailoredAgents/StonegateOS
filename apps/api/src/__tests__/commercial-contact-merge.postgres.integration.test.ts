import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import {
  getDb,
  closeDbForTests,
  contacts,
  contactContexts,
  partnerAccounts,
  outboundPhoneRestrictions,
  teamMembers,
} from "@/db";
import { getMergePreview, mergeContactsInTransaction } from "@/lib/merge-queue";

// The dedicated commercial config enforces a disposable loopback database.
afterAll(async () => {
  await closeDbForTests();
});

async function pair() {
  const sourceContactId = randomUUID(),
    targetContactId = randomUUID();
  await getDb()
    .insert(contacts)
    .values([
      {
        id: sourceContactId,
        firstName: "Merge fixture",
        lastName: "Source",
        updatedAt: sql`'2026-11-29T12:00:00.123456Z'::timestamptz`,
      },
      {
        id: targetContactId,
        firstName: "Merge fixture",
        lastName: "Target",
        updatedAt: sql`'2026-11-29T12:00:00.654321Z'::timestamptz`,
      },
    ]);
  return { sourceContactId, targetContactId };
}
async function merge(ids: Awaited<ReturnType<typeof pair>>) {
  const actorMemberId = randomUUID();
  await getDb()
    .insert(teamMembers)
    .values({ id: actorMemberId, name: "Fixture reviewer" });
  const preview = await getMergePreview(ids);
  expect(preview.unresolvedDependencies).toEqual([]);
  await getDb().transaction((tx) =>
    mergeContactsInTransaction(tx, {
      ...ids,
      expectedSourceUpdatedAt: preview.source.updatedAt,
      expectedTargetUpdatedAt: preview.target.updatedAt,
      expectedPreviewHash: preview.previewHash,
      recovery: {
        actorMemberId,
        actorRole: "owner",
        actorLabel: "Fixture reviewer",
        sessionId: randomUUID(),
        authMethod: "team_session",
        operationId: randomUUID(),
        correlationId: randomUUID(),
        idempotencyKeyHash: "a".repeat(64),
      },
    }),
  );
}

it.each([false, true])(
  "preserves residential context and recovery evidence when target context exists=%s",
  async (targetHasContext) => {
    const ids = await pair();
    const sourceContextId = randomUUID(),
      targetContextId = randomUUID();
    await getDb()
      .insert(contactContexts)
      .values({
        id: sourceContextId,
        contactId: ids.sourceContactId,
        kind: "residential",
      });
    if (targetHasContext)
      await getDb()
        .insert(contactContexts)
        .values({
          id: targetContextId,
          contactId: ids.targetContactId,
          kind: "residential",
        });
    await merge(ids);
    const rows = await getDb()
      .select()
      .from(contactContexts)
      .where(eq(contactContexts.contactId, ids.targetContactId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(
      targetHasContext ? targetContextId : sourceContextId,
    );
    expect(
      await getDb()
        .select()
        .from(contactContexts)
        .where(eq(contactContexts.contactId, ids.sourceContactId)),
    ).toHaveLength(0);
    const evidence = await getDb().execute(
      sql`select change_kind from contact_merge_recovery_entries where entity_type='contact_contexts' and entity_snapshot_id=${sourceContextId}`,
    );
    expect(evidence).toHaveLength(1);
    expect(evidence[0]?.["change_kind"]).toBe(
      targetHasContext ? "deduplicated" : "moved",
    );
  },
);

it("requires review before merging company associations or calling restrictions", async () => {
  const ids = await pair(),
    accountId = randomUUID();
  await getDb()
    .insert(partnerAccounts)
    .values({
      id: accountId,
      name: "Merge fixture company",
      normalizedName: `merge fixture company ${accountId}`,
    });
  await getDb()
    .insert(contactContexts)
    .values({
      contactId: ids.sourceContactId,
      kind: "partners",
      partnerAccountId: accountId,
    });
  await getDb()
    .insert(outboundPhoneRestrictions)
    .values({
      contactId: ids.sourceContactId,
      phoneE164: "+12025550101",
      reason: "do_not_call",
      source: "fixture",
    });
  const preview = await getMergePreview(ids);
  expect(preview.unresolvedDependencies).toEqual(
    expect.arrayContaining([
      "company associations require review before merging",
      "calling restrictions require review",
    ]),
  );
  const [source] = await getDb()
    .select()
    .from(contacts)
    .where(eq(contacts.id, ids.sourceContactId));
  expect(source?.deletedAt).toBeNull();
});
