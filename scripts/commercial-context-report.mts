import { createRequire } from "node:module";
import { writeFile } from "node:fs/promises";
const require = createRequire(
  new URL("../apps/api/package.json", import.meta.url),
);
const postgres = require("postgres") as typeof import("postgres").default;
if (!process.env.DATABASE_URL)
  throw new Error(
    "Set DATABASE_URL for the database to inspect. This command is read-only.",
  );
const db = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
try {
  const report = await db.begin(
    "isolation level repeatable read read only",
    async (tx) => {
      const classified = await tx`
    WITH company_links AS (
      SELECT id contact_id,partner_account_id FROM contacts WHERE partner_account_id IS NOT NULL
      UNION SELECT contact_id,partner_account_id FROM crm_tasks WHERE contact_id IS NOT NULL AND partner_account_id IS NOT NULL
      UNION SELECT portal_contact_id,id FROM partner_accounts WHERE portal_contact_id IS NOT NULL
    ), associations AS (
      SELECT c.id,(SELECT count(*) FROM company_links x WHERE x.contact_id=c.id) company_count,
        ((c.partner_account_id IS NULL AND c.partner_status='none' AND (c.source='manual' OR EXISTS(SELECT 1 FROM leads l WHERE l.contact_id=c.id AND coalesce(l.source,'') NOT ILIKE 'outbound:%')))
         OR EXISTS (SELECT 1 FROM leads l WHERE l.contact_id=c.id AND l.source IN ('web','instant_quote','brush_quote','demo_quote','facebook_lead'))
OR EXISTS (SELECT 1 FROM appointments ap WHERE ap.contact_id=c.id AND ap.partner_account_id IS NULL AND NOT EXISTS(SELECT 1 FROM partner_bookings pb WHERE pb.appointment_id=ap.id) AND NOT EXISTS(SELECT 1 FROM partner_booking_visits v WHERE v.appointment_id=ap.id))
OR EXISTS(SELECT 1 FROM quotes q JOIN quote_versions v ON v.quote_id=q.id WHERE q.contact_id=c.id AND v.audience='residential')) residential
      FROM contacts c
    ), classification AS (
      SELECT t.id,t.contact_id,t.staff_scope,
        CASE WHEN t.partner_account_id IS NOT NULL THEN 'partners'
          WHEN a.residential AND a.company_count=0 THEN 'residential'
          WHEN NOT a.residential AND a.company_count=1 THEN 'partners'
          ELSE 'unassigned' END segment,
        (SELECT count(*) FROM conversation_messages m WHERE m.thread_id=t.id) message_count
      FROM conversation_threads t LEFT JOIN associations a ON a.id=t.contact_id
    )
    SELECT segment,staff_scope,count(*)::int threads,sum(message_count)::int messages,
      (array_agg(id ORDER BY id) FILTER(WHERE segment='unassigned'))[1:500] review_thread_ids
    FROM classification GROUP BY segment,staff_scope ORDER BY segment,staff_scope`;
      const [companies] =
        await tx`select count(*)::int total,count(*) filter(where portal_access_enabled or status in ('trial_partner','active_partner','portal_partner','managed_partner'))::int active_relationships from partner_accounts`;
      const [identities] =
        await tx`select count(*)::int total,count(*) filter(where partner_account_id is not null)::int confirmed_company_links from contacts`;
      return {
        generatedAt: new Date().toISOString(),
        mode: "dry-run",
        migration: "0188_commercial_company_inboxes",
        companies,
        identities,
        classification: classified,
        note: "No records changed. Review lists contain up to 500 thread IDs per group; no message contents or contact details are exported.",
      };
    },
  );
  const outputReport = process.argv.includes("--summary-only")
    ? {
        ...report,
        classification: report.classification.map((row) => ({
          segment: row["segment"],
          staffScope: row["staff_scope"],
          threads: row["threads"],
          messages: row["messages"],
        })),
        note: "Read-only preflight. Counts only; no customer identifiers or content exported.",
      }
    : report;
  const output = JSON.stringify(outputReport, null, 2) + "\n";
  const index = process.argv.indexOf("--output");
  if (index >= 0 && process.argv[index + 1])
    await writeFile(process.argv[index + 1]!, output, { mode: 0o600 });
  else process.stdout.write(output);
} finally {
  await db.end();
}
