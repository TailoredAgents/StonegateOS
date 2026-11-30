# Lead Intelligence

Stonegate's public Facebook group review queue is at `/team/sales/intelligence`, under Sales. It identifies direct requests and plausible implied removal, cleanout, debris and referral needs. Garage/yard/estate sales can qualify when there is evidence of leftovers or a cleanup need; ordinary sale listings alone should not qualify.

## Approved pilot

Austin approved a separate $50 monthly allowance across Apify, AI and staff SMS; alerts at priority 70+; Jeffrey at +17705108806; no optional daily alert cap. Start with Acworth Connects, the North Fulton FAMILY & friends group, and Alpharetta-Milton-Roswell Real Estate Connections. Save the remaining research recommendations paused (the handoff has since expanded to 11 candidates). Additional researched groups can be added through Team or MCP without deployment.

The default schedule checks at 9 AM, noon and 3 PM Eastern, with an overlapping 2-48-hour window and a shared $1.50 daily allowance. Collection is bounded to 20 posts per group and $0.50 per run. The monthly allowance can interrupt this schedule. Coverage is not exhaustive or real-time. Inline comments are incomplete; private groups need separate manual review. Group rules inform the suggested response and do not establish permission to solicit.

Jeffrey receives one staff alert per new qualifying opportunity, containing its score, original post link, short suggested comment and authenticated review link. Longer drafts remain available in the queue. This feature never posts on Facebook, messages prospects, or automatically enrolls/contacts a newly linked CRM contact.

## MCP operations

Use existing tools `owner_api_discover`, `owner_api_read`, and `owner_api_write`. No new connector/token is needed for an existing owner connection. Rediscover after deployment; reconnect only if the client caches the catalog.

```json
{"search":"lead-intelligence"}
```

Read using `owner_api_read`:

```json
{"operation":"GET /api/admin/lead-intelligence","query":{"page":"1","filter":"active"}}
```

Optional query fields: `opportunity` (exact UUID deep detail), `search` (existing contact search), `page`, `filter` (`active`, `all`, `new`, `reviewed`, `contacted`, `replied`, `dismissed`, `converted`). The response includes settings/revision, sources/rules/research/last attempt, opportunities, runs, allowance consumption, pending reservations and configuration readiness. Preserve returned record IDs and revisions.

Writes use `owner_api_write`, operation `POST /api/admin/lead-intelligence`, a unique `requestKey`, and one command in `body`:

```json
{
  "operation":"POST /api/admin/lead-intelligence",
  "requestKey":"source-example-unique-uuid",
  "body":{
    "operation":"source",
    "url":"https://www.facebook.com/groups/123456789/",
    "name":"Fictional local group",
    "enabled":false,
    "notes":"Researched participation rules and limitations",
    "research":{"inspectedAt":"2026-11-29","public":true}
  }
}
```

Include `id` to update a source. Omitting optional notes/research on an update preserves them. URLs are canonicalized and duplicates are ignored. Sources support up to 100 saved groups; review actual coverage/cost before expanding.

Other `body` commands:

| operation | Fields |
| --- | --- |
| `settings` | Current `revision`, `enabled`, `alerts_enabled`, `monthly_limit_micros` (50,000,000 = $50), `minimum_score`, `interval_minutes` (30 selects the daytime schedule), `daily_alert_limit` (null = none), active `recipient_user_id`, `recipient_phone`, `focus` |
| `review` | Exact opportunity `id`, current `revision`, `status` (except converted), exact edited `draft`, `notes` |
| `prospect` | Opportunity `id`; existing `leadId` (CRM contact UUID), optionally existing `salesOpportunityId`; or `name`, optional `company`, `email`, `phone` to create a contact. No name-only automatic merge. |
| `recover` | `kind: "qualification"`, failed opportunity `id`; or `kind: "collection"`, held run `id`, original `providerId` and `datasetId` for an uncertain start. Run actor/time/input identity is verified before reconnecting. |

Writes return the normal audited mutation envelope/operation ID. Retrying the same request key and body returns its receipt. CRM linking returns `contactId` and `salesOpportunityId`. A stale revision returns conflict; refresh instead of overwriting another review. Settings and sources require the owner role; regular review uses Sales permissions, and CRM conversion also requires contact/pipeline write access.

## Runtime and deployment

- Additive migration `0190_lead_intelligence` creates its own sources, opportunities, runs, reviews, alerts and spending records. Apply with `pnpm db:migrate:release-latest` through the existing API pre-deploy process.
- Deploy API, Site and the existing outbox worker from the same release. The worker runs a bounded intelligence pass once a minute after ordinary outbox work.
- Set `APIFY_API_TOKEN` securely on API and worker. Reuse Stonegate's existing `OPENAI_API_KEY`, Twilio account/sender and signed callback base. Do not change the business number or registration.
- `LEAD_INTELLIGENCE_ENABLED=false` is an emergency process-level stop. Normal pause uses the settings toggles and keeps existing cost reconciliation running.
- Model default: `gpt-6-luna`; `LEAD_INTELLIGENCE_INPUT_USD_PER_MILLION=0.125` and `LEAD_INTELLIGENCE_OUTPUT_USD_PER_MILLION=0.5` are usage-based estimates adapted from TA, not provider invoices. Override these when model/rates change. `LEAD_INTELLIGENCE_REVIEW_ORIGIN=https://stonegatejunkremoval.com` keeps SMS links on the Team site.
- Public Twilio callback: `/api/webhooks/twilio/intelligence?alertId=...`; shared signature verification runs before lookup/update. API and worker must share the same database/configuration.
- Enable the approved sources and settings only after checking recipient, provider readiness, migrations and release health. Fresh installations default to paused until configured.

## Accounting and recovery

All paid lanes reserve under the same locked allowance row. Apify actual run charges and verified Twilio USD prices replace reservations. AI usage is an estimate. Null/unknown prices remain reserved. A timeout never automatically repeats a paid send/start. An original run can be reattached through recovery; uncertain SMS needs its original signed callback/provider identity. Pausing does not delete receipts or imported leads.

Rollback: pause collection/alerts, reconcile in-flight work, then roll back compatible application code. Keep the additive tables and receipts. Do not delete uncertain messages to force a retry.

## Local verification

`pnpm test:lead-intelligence` requires an isolated database named `stonegate_intelligence_test` at loopback port 55475 (CI also permits 5432). Apply migrations first. Its provider adapter rejects unexpected network calls and uses fictional contacts and credentials.

It exercises import/deduplication, AI fit versus buying intent, concurrent once-only staff alerts, delivery/cost reconciliation, audited review/revision conflicts, CRM linking without outbound automation, actual MCP discovery/read/write receipts, uncertain starts/sends, exhausted allowance and owner access.

`pnpm test:lead-intelligence:ui` renders the actual review component with a simulated API in Chromium and WebKit at desktop, 375px and 320px. Screenshots are written to ignored `artifacts/lead-intelligence`. These are simulated provider/component checks; live activation evidence is recorded separately.

## Release verification — November 30, 2026

Local API and Site production builds passed; full API/Site TypeScript checks and focused lint passed. The real PostgreSQL/simulated-provider MCP integration passed, all six component/browser combinations passed, and 492 authorization/Twilio/worker/navigation regression tests passed. All 188 migrations, including 0190, applied successfully to a fresh isolated database. GitHub Actions reuses the existing agent integration and Team UI jobs for these checks.

Actor input was verified against the current official build: `onlyPostsNewerThan` is a relative time string; `maxItems` is per group; `includeComments` captures only curated inline comments. References: [actor input contract](https://apify.com/memo23/facebook-public-group-posts-scraper/input-schema), [Apify run API](https://docs.apify.com/api/v2/actors-runs-post).

## Spending and collection update - November 30, 2026

Austin approved $1.50 per Eastern calendar day for this project's collection, AI and SMS combined, retaining the existing monthly allowance. All new paid reservations check both limits under the same workspace row lock, including pending charges. Existing scans and price reconciliation can finish when the allowance is exhausted. These are limits on tracked usage/reservations, not an Apify invoice cap: subscription fees, taxes, unrelated use and unforeseen provider overcharges are separate. Today already exceeded the new daily allowance before this release, so new paid work waits for the next Eastern day.

Saved daytime mode (interval value 30, retained for compatibility) now means 9 AM, noon and 3 PM Eastern. Overdue starts cannot launch overnight; the morning scan covers overnight activity. Other explicitly selected fixed intervals retain their meaning, with the daily cap always enforced. The UI displays today's usage including reservations.

Completed bounded imports now advance the next search window even with skipped-row or coverage warnings. Failed/incomplete runs do not. A new group still requests the initial 48-hour window; subsequent scans overlap their last completed attempt by an hour. The 20-post/group and $0.50/run bounds remain, so this is forward monitoring, not a guarantee of exhaustive group history; coverage warnings remain visible. Duplicate posts are not reassessed or texted again.

Old uncertain starts are reconciled using read-only, paginated actor history after a one-hour settling period. Exact group-set matching can reconnect one original provider run. Complete history proving no matching run releases the unused hold and records collection_start_not_created; ambiguous, malformed or incomplete evidence stays held. No replacement start is sent by reconciliation.

Verification: isolated PostgreSQL concurrency tests cover the daily allowance shared across scraping/AI/SMS, Eastern-day accounting and the existing monthly cap. Scheduling tests cover the morning/day slots and DST. Simulated provider tests cover uncertain-start absence, matching and ambiguity. Deployment and live observation are recorded separately.
