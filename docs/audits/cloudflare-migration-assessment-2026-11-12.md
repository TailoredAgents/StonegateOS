# StonegateOS Cloudflare migration assessment

Reviewed November 12, 2026 (America/New_York). Scope: the StonegateOS repository and its four active Render application services plus primary database. Other applications in the same Render workspace are excluded.

**Decision:** A migration with no lost committed data is technically feasible, but readiness has not been demonstrated. Preserve PostgreSQL and existing R2 objects. Move the application in stages. Do not convert this system to D1 as part of a hosting-cost reduction. Expected savings are approximately **$30–50/month ($360–600/year)** for the optimized architecture described below, subject to a compatibility trial and a database quote. A conservative container migration saves less.

This is a read-only production assessment. No deployments, DNS changes, database writes, provider messages, or infrastructure changes were performed. This report and its evidence JSON are the only files created for the assessment.

## Verified live inventory

The user confirmed Render workspace `tea-cvl1h0odl3ps738ecuf0`. The connected Cloudflare account contains Stonegate R2 buckets and several unrelated Workers, but no Stonegate-named Worker, Pages project, D1 database, or Hyperdrive configuration was returned.

| Component | Verified configuration | Estimated full-month Render cost |
|---|---|---:|
| stonegate-site | Standard, one instance, Virginia | $25 |
| stonegate-api | Standard, one instance, Virginia | $25 |
| stonegate-outbox-worker | Standard, one instance, Virginia | $25 |
| stonegate-discord-agent | Starter, one instance, Virginia | $7 |
| stonegate-db | PostgreSQL 17, Basic 1 GB, 15 GB allocated, no HA or replicas | $19 compute |
| Database storage | 15 GB allocated | Approximately $4.20–4.50 |
| **Total** | Four services and one database | **Approximately $105/month** |

No persistent disk is attached to these four application services. No Render Key Value instance was returned for the workspace. Prices are current public rates applied to live configurations, not a reconciled invoice. The current pricing page lists 1 GB included database storage; applying that allowance gives $105.20, versus $105.50 without it. Proration, discounts, taxes, credits, workspace charges, bandwidth and build overages can change the invoice. [Render pricing](https://render.com/pricing), [compute plan aliases](https://render.com/docs/compute-plans).

Shared Render workspace fees cannot be counted as savings from migrating StonegateOS while other applications remain. Suspended Stonegate Wholesale/VM Drops services and databases belong to separate repositories and are excluded. Twilio, OpenAI, email, payment-provider, domain and advertising costs continue.

### Existing Cloudflare storage

Authenticated R2 metadata and GraphQL analytics returned:

- `stonegate-appointment-media`: daily maximum of **206 objects / 243,986,041 bytes (about 244 MB)** for November 11 UTC.
- `stonegate`: zero objects in that analytics window.
- Both buckets are Standard storage in ENAM; managed `r2.dev` access is disabled.
- Appointment media has an enabled rule deleting `staging/` objects after **two days**.
- Both buckets abort incomplete multipart uploads after seven days.

These are aggregate analytics, not a complete object manifest or a checksum audit. Custom-domain exposure and every deployed environment binding were not verified. Existing R2 storage is already a Cloudflare expense, so moving compute does not create a second saving for those objects. Keep bucket names, object keys, access controls and links stable. [R2 analytics](https://developers.cloudflare.com/r2/platform/metrics-analytics/), [R2 pricing](https://developers.cloudflare.com/r2/pricing/).

### Observed resource use

Render metrics were queried from November 5 00:00 UTC through November 12 approximately 19:00 UTC at hourly resolution (188 resource samples). They describe the deployed revisions, not pending local changes.

| Service | Mean CPU, cores | Mean memory, MiB | Highest sampled memory, MiB |
|---|---:|---:|---:|
| Site | 0.00298 | 661 | 675 |
| API | 0.00545 | 906 | 970 |
| Outbox | 0.00330 | 375 | 408 |
| Discord | 0.00213 | 283 | 290 |
| PostgreSQL | 0.01247 | 315 | 379 |

HTTP series returned 21,116 site requests and 33,993 API requests in the sampled window; these are service requests, not unique visitors. Database active connections ranged from 1 to 9 in sampled points. Hourly samples can miss peaks. Render process CPU is only a planning proxy for Container CPU billing; it does not establish Workers CPU or memory requirements. No Cloudflare load test has been run.

## What can move

| Component | Suitable destination | Required work |
|---|---|---|
| Site, Team, Mobile and Partner UI | Cloudflare Workers with a supported Next.js deployment path | Validate SSR, server actions, image delivery, Contentlayer, cookies, routing, caching and request/memory limits. |
| API | Cloudflare Container initially | Preserve Node runtime and native libraries; configure health checks, TLS database access and stable callback URLs. |
| Outbox worker | One active Cloudflare Container initially | Reliable start/restart, shutdown, scheduling and heartbeat; preserve database queue and provider-dispatch records. |
| Discord agent | Cloudflare Container initially | Preserve the persistent Discord gateway connection and reconnect behavior. |
| PostgreSQL | Keep Render initially; move to managed PostgreSQL separately if exiting Render | Backup/restore rehearsal, compatibility checks, final synchronization and controlled writer cutover. |
| Media | Existing R2 buckets | Reconcile database references against stored objects; preserve pending phone uploads and staging objects. |

The deployed API source defines **228 PostgreSQL tables**; the uncommitted working tree defines **239**, with 157 JSONB declarations, 41 array declarations and 27 enum declarations. These are source counts, not a verified live database schema inventory. PostgreSQL advisory locks, row locks, transactions, arrays and JSONB are used in business logic.

D1 uses SQLite semantics and has a 10 GB per-database paid-plan limit. The database's 15 GB allocation does **not** prove its actual contents exceed that limit; actual used size could not be queried. The semantic conversion alone makes D1 a separate, substantial project. [D1 limits](https://developers.cloudflare.com/d1/platform/limits/).

The deployed API already includes `@node-rs/argon2`, Sharp, FFmpeg and React PDF. Video analysis launches a child process and media/proof processing uses temporary files. Those native operations need Containers or deliberate replacements; they will not work merely by deploying the existing Node application as a Worker. Current Cloudflare guidance recommends vinext for Next.js; compatibility with this repository must be established before choosing that path. [Next.js guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/), [runtime migration constraints](https://developers.cloudflare.com/workers/static-assets/migration-guides/vercel-to-workers/).

**Hyperdrive connects to PostgreSQL; it does not replace or store the database.** Cloudflare now offers PlanetScale-hosted PostgreSQL creation and billing through Cloudflare, which is a possible way to exit Render without converting to D1. The underlying database remains operated by PlanetScale. [Cloudflare–PlanetScale integration](https://developers.cloudflare.com/hyperdrive/planetscale/).

Use cache-disabled Hyperdrive reads for authentication, permissions, booking availability and other correctness-sensitive state. Refactor the process-wide database client if moving database access into Workers. Transaction advisory locks are supported inside explicit transactions, but the migration runner uses session advisory locks: run migrations using a direct PostgreSQL connection. [Hyperdrive pooling](https://developers.cloudflare.com/hyperdrive/concepts/connection-pooling/), [cache consistency](https://developers.cloudflare.com/hyperdrive/reference/faq/).

Do not place the sole PostgreSQL copy on a Container's local disk. Container disks are ephemeral by default; filesystem snapshots are not a substitute for a managed database with tested recovery. [Container storage behavior](https://developers.cloudflare.com/containers/faq/).

## Cost scenarios

These estimates include the database and an allowance for additional hosting usage. Existing provider bills, shared workspace fees and existing R2 usage are excluded consistently. They assume current modest load, one instance per service, and a 730-hour month.

| Scenario | Estimated total/month | Saving/month vs approximately $105 | Saving/year |
|---|---:|---:|---:|
| Current Render deployment | $105 | — | — |
| Move only site to Workers; retain API, workers and database | $85–90 | $15–20 | $180–240 |
| Move four application processes to custom-sized Containers; retain Render PostgreSQL | $75–90 | $15–30 | $180–360 |
| Exit Render using four Containers plus replacement managed PostgreSQL | $70–95 | $10–35 | $120–420 |
| **Optimized exit: site on Workers, API/outbox/Discord in Containers, replacement PostgreSQL** | **$55–75** | **$30–50** | **$360–600** |

The optimized scenario is a planning estimate, not a quote or validated capacity recommendation. It assumes 2 GiB for API, 1 GiB for outbox and 0.5 GiB for Discord, plus 2 GB disk per container. The outbox reduction from Render's 2 GB allocation must pass media/PDF/job peak-load testing. Container images may require larger disks. The website's Workers conversion must also pass testing. Costs rise if those assumptions fail.

### Reproducible compute calculation

Current Cloudflare rates: Workers Paid $5/account/month; Container memory $0.0000025/GiB-second after 25 GiB-hours; disk $0.00000007/GB-second after 200 GB-hours; active CPU $0.000020/vCPU-second after 375 vCPU-minutes. Workers requests and CPU have included allowances. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Container pricing](https://developers.cloudflare.com/containers/platform/pricing/), [custom sizes](https://developers.cloudflare.com/containers/platform/limits/).

| Monthly item | Four Containers matching current RAM allocations | Site on Workers; three Containers |
|---|---:|---:|
| Provisioned container memory | 6.5 GiB | 3.5 GiB |
| Provisioned container disk | 8 GB | 6 GB |
| Memory charge | $42.48 | $22.77 |
| Disk charge | $1.42 | $1.05 |
| CPU proxy from Render sample | $0.28 | $0.12 |
| Workers base | $5.00 | $5.00 |
| **Subtotal before Durable Objects and extras** | **$49.18** | **$28.95** |
| Durable Object duration allowance | $0–12.50 | $0–12.50 |
| Logs, builds, image/cache/request usage planning allowance | $0–3 | $0–3 |
| Existing Render PostgreSQL, if retained | ~$23.20 | ~$23.20 |
| Replacement PostgreSQL planning allowance, instead | $20–30 | $20–30 |

Durable Object billing rounds excess duration to whole billable units. The allowance covers up to four continuously active coordinating objects at this scale if the included allocation is otherwise available. Hibernation and orchestration determine actual cost. [Durable Object pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/).

The PostgreSQL $20–30 line is a **budget allowance requiring confirmation**, including storage/backups/egress. PlanetScale lists single-node 1 GiB compute at $10/month ARM or $13/month x86 in Virginia, but CPU capacity is lower than the existing Render plan and storage/backups/egress are separate. Do not treat that compute price as a complete database quote. Current Render has no HA; an HA target would increase cost and change these comparisons. [PlanetScale pricing catalog](https://planetscale.com/pricing.md).

Allowances are shared across the Cloudflare account. The table conservatively assigns the full $5 base to StonegateOS; if already paid for other services, marginal cost can be up to $5 lower. Conversely, other projects may consume included usage. Cloudflare subscription details returned HTTP 403, and no invoice was available to reconcile. Do not count account-wide savings twice.

A costly rewrite is difficult to justify solely on these hosting savings: each $1,000 of one-time migration effort takes about 20–33 months to recover at $30–50/month. Running old and new services together temporarily is an additional migration expense.

## Conditions for no lost data

1. **Establish the exact production baseline.** The live site and Discord deploy are `5a90cf8`, API is `0e66a78`, and outbox is `0c0026b`. Preserve the known deployed behavior and record the actual migration journal. The working tree contains substantial uncommitted application/schema changes; review and release those separately from the hosting cutover.

2. **Prove recovery before switching writers.** Verify current Render backup/PITR status and retention, create an encrypted logical export, and restore to an isolated target. Check schemas, tables, functions, triggers, extensions, enums, indexes, constraints, roles/grants and sequences. Compare row counts and deterministic checksums under a consistent snapshot or write freeze, plus payment/billing totals and queue states. A successful dump alone does not prove restorability.

3. **Preserve all durable state.** Include customers, appointments, quotes, ledgers, payment identifiers, messages, call metadata, sessions, MFA/password material, provider synchronization cursors, audit logs, outbox retries, idempotency records and dispatch/reconciliation ledgers. Preserve encryption/signing keys through the cutover so existing encrypted values, links and sessions remain usable. Inventory external recordings and provider-hosted attachments as well as R2 copies.

4. **Account for browser and object-storage state.** Mobile stores media and expense work in IndexedDB and drafts in localStorage. Keep the public origin stable and sync/verify staff devices before changing relevant offline schemas or service-worker behavior. A server database backup does not contain unsynced phone data. Build an R2 key/size/checksum manifest and reconcile references. Resolve or protect unfinished staging uploads before their two-day expiry; do not leave staging as the migration's only copy.

5. **Have exactly one active writer and dispatcher during handoff.** Keep the same PostgreSQL initially for a compute migration. Stop and confirm termination of the old outbox/Discord processes before activating replacements. The outbox is at-least-once and its generic batch selection does not claim every job exclusively; overlapping old/new consumers can duplicate external actions. Preserve uncertain-send reconciliation instead of blindly retrying. Review automatic rolling deployments and autoscaling for singleton jobs.

6. **If the database moves, close the write gap.** Rehearse either a brief maintenance window with all writers frozen and a final export/restore, or logical replication followed by a brief final write freeze, zero-lag verification and sequence synchronization. Freeze API writes, webhooks, workers, scheduled jobs, imports and administrative scripts together. Incoming external events need durable buffering or verified provider retries and reconciliation; a DNS change or an unqualified 200 response is not a durable queue. Zero data loss and zero downtime are different requirements. Render logical replication is not enabled by default and requires support plus Pro-or-higher workspace eligibility. The existing 15 GB allocation meets its storage prerequisite; account eligibility and enablement remain unverified. [Render replication requirements](https://render.com/docs/postgresql-logical-replication).

7. **Validate the complete business flows and rollback.** Exercise login/MFA, booking contention, quotes, payments/reconciliation, media upload/download, phone queue replay, PDF generation, webhook signatures, email/SMS/calls and scheduled jobs in isolation with external-send containment. Preserve domains and update provider callbacks deliberately, including references to `.onrender.com`. For a compute-only rollback, use compatible old code against the same database. After new-database writes begin, do not point back to the stale old database; reverse-sync under a freeze or use a forward fix. Retain old infrastructure and independent backups through an agreed validation period.

## Unresolved evidence and next step

The Render database's empty external IP allowlist blocked the connector's read-only SQL query. Existing local SSH authentication was also rejected. No network access rule was changed. Consequently, actual database bytes, live schema/row counts, extensions, current migration journal, queue backlog and backup restore success remain unverified. The historical repository production-baseline document also leaves backup/restore verification open.

Before approving a cutover, obtain a metadata-only database inventory through an already authorized internal connection, a demonstrated isolated restore, deployed secret/feature-flag parity, an object manifest, and a Cloudflare staging trial measuring functionality, peak memory, latency, restart recovery and billable usage. Obtain the replacement PostgreSQL quote against measured storage and recovery requirements.

**Recommended sequence:** website first; native API/background processes second; PostgreSQL last, and only if fully leaving Render is worth the incremental operational work. Keep existing R2 objects in place. The assessment supports preparing this migration; it does not certify the current deployment ready for a lossless cutover.

