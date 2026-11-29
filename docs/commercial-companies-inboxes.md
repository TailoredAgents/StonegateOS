# Commercial companies and inbox separation

Companies are saved in `partner_accounts`. The shared Companies workspace runs in `/team/partners?p_admin=accounts` and `/mobile?screen=partners`. Business activation, directory archiving, portal access, and each employee’s follow-up mark are independent states.

## Context rules

- `contact_contexts` is authoritative. One person can have residential and multiple company associations. The compatibility `contacts.partner_account_id` is retained; linking an existing person does not move their history or overwrite their identity.
- Every conversation has an `inbox_segment` and `conversation_kind`. Ordinary commercial SMS/email uses the existing messaging delivery path. Portal job messages use the portal path. Restricted billing remains outside the general inbox.
- List/search/timeline requests without a segment default to Residential. A company send requires the expected segment and account; stale mismatches fail. Drafts, list positions, and snapshots include employee and conversation context.
- An incoming verified reply reference wins. Otherwise a single exact contact association resolves the context. Unknown or conflicting associations become Unassigned. Staff assign selected messages or a verified whole thread through the audited context mutation. Message IDs, attachments, and delivery records survive assignment.
- Residential automation checks context when scheduling and at dispatch. The worker records `message.context.blocked` or `automation.context.blocked` when it rejects queued work. Contact opt-outs remain global. Outbound’s commercial draft history is restricted to its company and remains available for manual review in the composer.
- Follow-up marks use `(member_id, account_id)` as their primary key. Marking, clearing, and reading do not update shared activity or schedule anything.

## Migration and release

The migration is `0184_commercial_company_inboxes.sql`. It adds associations, company notes, personal marks, relationship/archive state, context columns, indexes, constraints, and compatibility triggers. It reuses company/contact identities, backfills explicit contact, task, portal-administrator and residential relationships, classifies explicit partner threads, and leaves uncertain histories for staff review. It does not send invitations or publish old CRM history to the portal.

1. Run the read-only report against the intended target **before** changing its classifications:

   ```sh
   pnpm commercial:context-report --output /secure/path/commercial-context-dry-run.json
   ```

   Supply `DATABASE_URL` through the normal secret environment. The report uses a read-only repeatable-read transaction, exports counts and at most 500 review IDs per group, and excludes message contents and contact details. Review the full unresolved queue after migration; the sample is not an exhaustive export. The report in `artifacts/commercial-workspace` is from a disposable local fixture database, not production.

2. Use a coordinated maintenance cutover. Pause old API/webhook consumers and workers while retaining provider retries, apply the additive migration using the repository migration runner, and bring up the context-aware API and worker together. Do not serve old inbox APIs against the migrated database: older implementations do not enforce segment filters. Enable the updated site after the backend is ready. Keep external dispatch paused until smoke checks pass with `TEAM_KILL_OUTBOX_DISPATCH=1` and `TEAM_KILL_EXTERNAL_SENDS=1` using the existing operation controls. Remove these cutover settings once smoke checks pass.
3. Verify name-only capture, a dual-context contact, an ambiguous incoming reply, both inbox sides, personal marks under two employees, activation without invitation, optional existing portal setup, and archived-company incoming messages. Confirm billing and internal CRM notes remain restricted.
4. Resume dispatch and monitor routing, deliveries and query latency. No production migration or deployment is performed by the implementation/test scripts.

Rollback must preserve these additive columns, associations and classifications. The minimum rollback backend must retain segment filtering, send validation, and worker context guards. Rolling back to the former unrestricted inbox/API is not safe; pause affected functionality while repairing it instead of deleting context data.

## Validation

```sh
pnpm --filter api typecheck
pnpm --filter site typecheck
pnpm test:team-inbox
pnpm test:outbound
pnpm test:partners-workspace
pnpm test:commercial:postgres
pnpm test:commercial:browser
```

The PostgreSQL suite requires a disposable, fully migrated local `DATABASE_URL`; its guard rejects ordinary/remote databases. It tests actual transactions, concurrent identity/company capture, personal-mark isolation, activation, scoped API queries/sends, permissions, idempotent retries, selected-message assignment, and queued-delivery context enforcement. It does not send provider messages.

The browser harness runs the actual Next site from a temporary copy against a loopback API fixture. It covers creation recovery, activation, notes, company messaging, recipient selection, personal marks across surfaces, separate drafts, staff assignment, mobile capture, keyboard interaction, 320/390/768/1440 layouts, supported themes and a 200% viewport simulation. Screenshots and request/error logs are written under `artifacts/commercial-workspace`. These are local integration and visual checks; the simulated keyboard/zoom checks do not replace a real-device acceptance pass during release.

## Operational checks

Use existing logs, database inspection and request telemetry rather than adding everyday dashboards:

```sql
-- Unresolved messages remain visible until staff handle them.
SELECT count(DISTINCT t.id) AS conversations, count(m.id) AS messages
FROM conversation_threads t
JOIN conversation_messages m ON m.thread_id=t.id
WHERE t.inbox_segment='unassigned' AND t.staff_scope='general';

-- Context blocks and assignment activity.
SELECT action, count(*)
FROM audit_logs
WHERE created_at >= now()-interval '24 hours'
  AND action IN ('message.context.blocked','automation.context.blocked','inbox.context.assign')
GROUP BY action;

-- Delivery failures by context, excluding drafts.
SELECT t.inbox_segment, count(*)
FROM conversation_messages m
JOIN conversation_threads t ON t.id=m.thread_id
WHERE m.created_at >= now()-interval '24 hours'
  AND m.delivery_status='failed'
  AND coalesce(m.metadata->>'draft','false') <> 'true'
GROUP BY t.inbox_segment;
```

Track classification/webhook failures in ingestion logs, rejected stale/context operations in API responses, and company/inbox query latency in existing request telemetry. The company directory fetches 26 bounded summaries to return 25 rows, with no request per row. Portal setup data is loaded only when opening that secondary workflow. Inbox refresh reuses the existing polling loop.
