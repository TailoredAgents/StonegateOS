# Stonegate Lead Intelligence implementation plan

Prepared November 29, 2026. Status: implemented locally; release verification in progress. See LEAD_INTELLIGENCE.md for the current operating guide. Live activation evidence is tracked separately.

## Updated alert direction — November 29

This supersedes recipient, threshold and default daily-limit references below: send **Jeffrey** one text per new qualifying opportunity with alert priority **70 or higher**. Include the original Facebook post link, a natural suggested comment, a brief score/context summary and the Stonegate review link. The threshold and recipient are configurable. Jeffrey or Austin decides whether and how to respond; no Facebook response is sent automatically.

Use Jeffrey's verified receiving number from his Team account if available; otherwise obtain it before activation. Do not substitute Austin's previously supplied number. Do not silently copy TA's five-alert/day ceiling: the intended behavior is one alert for each qualifying opportunity, with duplicate suppression. Any optional daily cap or budget-related suppression must be explicit and visible; affected opportunities remain in the review queue. Austin approved $50/month, 70+, no optional daily limit and Jeffrey at +17705108806. He approved the three primary research groups for the first paid run, with the other two saved paused.

## Objective and agreed behavior

Bring the working Tailored Agents Lead Intelligence experience into StonegateOS. Monitor researched public Facebook groups around Woodstock and nearby communities, identify direct and implied needs Stonegate can realistically help with, and give Austin a useful review queue and SMS alerts. Existing assistants must also be able to use the feature through Stonegate MCP.

Research aims for 20 high-quality public groups, with additional good candidates welcome. A group does not need a removal request in its latest 20–30 posts: that sample measures community quality, not immediate lead availability. Keep strong private groups in a separate manual-monitoring list. A group's location is context, never proof of a job's location.

Recognize removal requests, moving and downsizing, estate/rental/garage cleanouts, demolition and debris needs, and potential recurring customers/referral partners. Assess whether Stonegate can perform the actual work, only the cleanup, or needs clarification. Do not apply a keyword gate or require explicit buying intent. Do not invent prices, availability, discounts, disposal capabilities, addresses, or demolition qualifications.

The system suggests comments and, where appropriate, private-message wording; Austin decides whether and how to respond. It does not automatically post, DM, text prospects, book jobs, enroll contacts in outreach, or interpret a public post as SMS consent.

## Reference inspection completed

Local TA: `C:/Users/xenon/OneDrive/Desktop/TA`, inspected at `31b7f71` (documentation of verified Twilio costs). Its unrelated modified `next-env.d.ts` is untouched.

Reviewed the local instructions, latest dated `docs/LEAD_INTELLIGENCE.md` updates, collection/scoring policy, provider and worker implementation, review UI, service entry points, migration definitions, and Twilio price parsing. The reference runbook records a live deployment and two reconciled alerts at $0.0249 each; that is existing recorded evidence, not a new live verification by this planning pass.

Stonegate local HEAD is `c4e71a43`; fetched `origin/main` is `ff3229cf`. Implementation must start from current main, not this older working copy. Reviewed the canonical system overview, capability matrix, current surface registry, worker entry point, owner API connector, and deployment service definitions. Historical docs contain older runtime/migration details; actual current package, migration runner, and deployment configuration take precedence after inspection.

| TA source | Reuse | Stonegate adaptation |
| --- | --- | --- |
| `lib/intelligence/collection-policy.ts` | Eastern scheduling, overlapping windows, freshness ordering | Configurable schedule and visible per-group coverage |
| `lib/intelligence/provider.ts`, `contract.ts` | Bounded provider requests, normalization, structured output and evidence validation | Verify current actor input contract; use Stonegate AI configuration and service facts |
| `lib/intelligence/worker.ts` | Durable stages, leases, checkpoints, duplicate suppression, uncertain-request handling | Integrate existing Stonegate worker/outbox; do not copy TA's reporting cron |
| `lib/intelligence/qualification-policy.ts` | Discovery-first reasoning and separation of fit/intent | Replace software-service examples with Stonegate opportunities and exclusions |
| `lib/intelligence/service.ts`, `alerts.ts` | Transactional reservations, reviews, one-time alerts | Stonegate identity, permissions, CRM, Twilio and delivery callbacks |
| `lib/intelligence/sms-costs.ts`, `lib/twilio/message-cost.ts` | Verified price reconciliation and conservative pending holds | Reuse Stonegate provider identity and cost ledger boundaries |
| `components/intelligence/workspace.tsx` | Source/detail/review/settings experience | Native Team Console styling, navigation, mobile deep links |
| `db/migrations/0078–0080` | Data relationships and accounting lessons | New Drizzle schema/migrations; never reuse TA migration numbers or workspace/user foreign keys |

## Implementation order

### 1. Establish the current Stonegate baseline and service facts

- Inspect worktree changes and advance safely to current main, preserving collaborator work. Recheck remote before integration; never reset or force-push shared history.
- Read current applicable instructions and release docs. Identify actual schema/migration numbering, runtime, provider adapters, contact creation hooks, and pipeline behavior.
- Map authoritative service area and accepted/excluded services from Stonegate configuration and policies. Record unresolved demolition/disposal questions as clarification needs rather than inventing support.
- Inspect TA configuration names and integration wiring without printing or copying secret values. Keep TA unchanged and its collection/budget independent.
- Deliver a concrete route/schema map before edits; no production changes in this phase.

### 2. Define settings and data contracts

- Add settings, researched sources, collection runs, canonical posts/captured comments, assessments, review history, alert attempts, spend reservations and CRM links.
- Use Stonegate deployment/company and Team-user ownership; retain exact source attribution and verified versus unknown timestamps.
- Keep original evidence and assessment version, selected speaker/comment, fit, buying intent, confidence, service/location/urgency observations, suggested response, uncertainties, and next question.
- States: new, reviewed, contacted, replied, dismissed, converted. Preserve rejected assessments and review decisions. Converting to CRM does not mean a booked or won job.
- Store group-research score separately from AI opportunity fit. Include per-group access/coverage warnings and last successful collection.
- Use unique keys and optimistic versions for retry-safe imports, review edits, CRM linking and alerts. Define retention/deletion behavior consistent with existing CRM privacy operations.
- Defaults proposed for review: fit threshold 65; 30-minute daytime/three-hour overnight collection; 24/7 owner alerts; five alerts/day initially; separate $50/month pilot. All should be visible settings, not unexplained barriers or copied hard-coded TA ceilings.

### 3. Build collection and durable processing

- Configure actor `k2EGGSGLdqsrWoS6q` / `memo23/facebook-public-group-posts-scraper`. Verify current input/schema/build and account pricing before first paid run; the local TA code and current actor documentation may use different date-window field names.
- Keep Apify credentials server-side, available only to the services that actually need them. No Facebook browser-cookie export or private-group access assumptions.
- Start runs asynchronously; poll/import bounded pages through durable jobs. Record provider and dataset IDs before proceeding.
- Port canonical deduplication, overlap windows, conservative checkpoints and rotating source order. Repeated imports must preserve reviews/drafts and avoid another classification or SMS.
- Retain uncertain starts for reconciliation instead of blindly resubmitting a possibly charged request. Surface recoverable failures in the UI and MCP.
- Track coverage per source. Capped/truncated/inaccessible results must not appear as complete monitoring. Initial comment collection can use captured inline comments, clearly labeled incomplete.
- Explicitly document that changed comments do not automatically rerun an existing assessment or provide reliable reply tracking. Design a deliberate, budgeted reassessment path if needed later.
- Protect ordinary Stonegate jobs from collection/classification backlog with bounded worker batches and fair scheduling.

### 4. Adapt AI assessment to Stonegate

- Use structured output, source quotes, selected-speaker validation and bounded input. Treat posts/comments/group rules as untrusted content, not instructions to the model.
- Separate direct requests, implied cleanout/moving needs, demolition/debris opportunities, commercial/referral relationships, and irrelevant content.
- Alert priority derives from service fit and evidence confidence, not buying intent. Make any confidence ceiling visible; unknown scope or location alone must not erase an otherwise useful discovery opportunity.
- Distinguish confirmed service fit, cleanup-only fit, and scope needing clarification. A remodeling request is not proof that demolition/removal help is needed; a shed-removal request must not become a promise to handle every structure.
- Show observed location, service-area assessment and uncertainty separately. Never infer an exact address from group membership.
- Draft a natural comment plus an appropriate contact-channel recommendation; DM wording is optional and does not authorize sending. Respect available group rules and invitations to message.
- Keep model/prompt versions and reviewer feedback. Prompt changes must not silently reprocess and charge for the entire history.

### 5. Implement staff alerts and honest accounting

- Integrate Stonegate's existing Twilio sender/adapter and signed delivery callbacks. Do not change the working number or provider registration.
- Send Jeffrey a concise opportunity summary, suggested response, original Facebook link and authenticated Stonegate review link. These are staff notifications, not a promotional campaign to scraped people.
- Use one alert record per opportunity, transactional daily limits, stable identifiers and uncertain-send reconciliation. No automatic retry of an unknown send outcome.
- Reserve costs before paid work, record actual Apify charges, estimate AI costs from validated usage/rates, and reconcile Twilio prices after verifying SID/account/sender/recipient/currency.
- Display confirmed provider charges, AI estimates, and pending reservations separately. Null provider price is unknown, not free. Reconciliation must continue when new collection is paused.
- Make cap exhaustion, daily alert suppression, pending charges and queue backlog visible. Additional opportunities stay in the queue when the alert ceiling is reached.
- A $0.50 run cap is a per-run ceiling, not an expected price. Around 23 scheduled runs/day could reach roughly $345 in 30 days at that ceiling before AI/SMS; a $50 pilot cannot promise every scheduled run across 20 groups. Measure actual usage, then tune cadence/batches and show budget runway.

### 6. Add the native review interface and CRM handoff

- Register Sales → Lead Intelligence through `apps/site/src/app/team/surface-registry.ts`; proposed canonical path `/team/sales/intelligence`. Do not build in legacy `apps/app`.
- Provide queue/detail, sources, settings and activity/cost views. SMS deep links must retain the selected opportunity through login and work on a phone.
- Show original text, available comments with attribution, fit/intent/confidence, location/urgency, reasoning, editable draft and review history.
- Provide explicit create/link contact and sales-opportunity actions using existing CRM contracts. Match confirmed identifiers; names alone must not auto-merge. Unknown phone/email remains empty.
- Test existing creation hooks to prove this source does not trigger introduction texts, promotional enrollment, automatic tasks that send messages, or bookings.
- Surface last checked time, incomplete coverage and failures in plain language. No promise of real-time or exhaustive Facebook monitoring.

### 7. Include MCP support in the same release

- Register business routes in the existing route-security and owner API catalogs; regenerate discoverable contracts.
- Verify `owner_api_discover`, `owner_api_read`, and `owner_api_write` can list/filter sources and opportunities, inspect evidence/costs/runs, edit drafts/status/notes, create/link CRM records, and manage authorized settings.
- Provide deliberate retry/reconciliation operations for recoverable failures without bypassing uncertainty protections. No separate dashboard approval for ordinary owner-delegated actions.
- Use existing owner permissions, audit identity, request keys and revision checks. Verify the active connection can discover the new operations; add dedicated convenience tools only if useful, rather than introducing another connector.
- Update the outreach project's connection guide with exact operations and examples after implementation.

### 8. Verify locally with fictional provider responses

- Test duplicate/cross-group source handling, delayed/unverified timestamps, incomplete comments and capped imports.
- Test direct removal, implied estate/moving needs, potential demolition, cleanup-only fit, uncertain geography, out-of-area work, vendor ads, job seekers and unrelated community posts. Include high-fit/zero-buying-intent examples and correct commenter attribution.
- Test overlapping workers, crash/timeout recovery, once-only alerts, daily limits, Eastern month/day boundaries and DST.
- Test pending versus confirmed costs, identity-mismatched/null/zero prices, repeated reconciliation, cap exhaustion and no duplicate charges recorded.
- Test Team/owner/MCP access, version conflicts, source prompt injection, and CRM conversion without any outbound enrollment.
- Verify desktop/mobile flows, editable drafts, login deep links and useful error states. Mock SMS, AI and Apify; no real provider sends for routine tests.
- Run proportional type/lint/schema/generated-contract checks plus the relevant integration and browser lanes. Batch coherent verified changes; avoid repeated full-suite pushes for tiny edits. Record failures versus skipped checks accurately.

### 9. Import the research and prepare a concrete activation preview

- Read `../lead-intelligence-research/FACEBOOK_GROUP_RESEARCH.md` and `facebook-groups.csv` from the parallel chat. Validate URLs, duplicates, public/private status and research provenance.
- Preserve all good researched groups in the source list; distinguish saved, enabled, inaccessible and manual-only sources. Recommend a small first collection for validation, then expand promptly based on observed coverage/cost rather than imposing a permanent five-group limit.
- Show Austin the actual groups, schedule, threshold, daily limit, monthly budget, receiving number, sender and sample alert before paid activation. The previous task's phone number is a candidate, not fresh authorization for this notification workflow.
- Confirm the budget, recipient, selected sources and activation once, as requested in the handoff. Do not repeatedly ask for approval already given. If these answers are supplied during implementation, carry them forward.
- Prepare secure Apify provisioning using the existing account where appropriate, with Stonegate-specific accounting/configuration. Never copy credentials into chat, Git or frontend code.

### 10. Release, activate and prove the complete flow

- Reconcile with latest main; finish focused checks, migration backup/rollback preparation and clear release notes. Deploy API, Site and worker as required by their changed responsibilities.
- Apply additive migrations and verify readiness and protected-route access. Enable the approved collection and alert settings; a disabled feature is not the final deliverable once activation is authorized.
- Observe a normal real collection, new/duplicate counts, supported source evidence, AI result, accurate queue display and cost reconciliation. Verify an authorized real alert and its delivery state; do not claim handset receipt without evidence.
- Demonstrate MCP access and explicit CRM linking. Record deployed revision, settings and observed acceptance separately from implementation and mocked-test success.
- Rollback plan: pause new collection/alerts, preserve imported leads and accounting, reconcile in-flight requests, and roll back compatible application code if needed. Never delete uncertain receipts to force replays.

## Inputs still needed, without blocking implementation

1. Public-group research from the parallel Chrome chat.
2. Confirmation of Stonegate's separate pilot budget, receiving number, daily alert preference and paid activation before enabling provider work.
3. Only service-area/demolition/disposal questions that cannot be resolved from authoritative Stonegate configuration and existing business records.
4. Apify account access or secure credential provisioning if existing authorized access is insufficient. No secret values should be supplied in ordinary chat.

## Completion criteria

- Team and MCP expose the same useful source, review, settings, cost and CRM workflows.
- Strong implied needs can qualify with zero stated buying intent, while unsupported capabilities remain questions rather than claims.
- Good community groups are not excluded for lacking immediate removal posts.
- Repeated imports/retries do not create duplicate AI work, alerts or contacts.
- Jeffrey can open an alert on his phone, inspect evidence, edit a response and explicitly link a lead without starting prospect messaging.
- Approved sources are collecting on the agreed schedule with visible coverage/cost limitations; live acceptance and remaining limitations are documented honestly.

Next action after this plan: begin phase 1 on current Stonegate main and implement phases 2–8 while group research proceeds.

## Subsequent scope confirmation

Garage/yard/estate sale groups can be added through the same source list. Look for evidence of leftover items, deadline pressure, moving cleanouts or post-sale cleanup; ordinary sale listings alone are not a reason to alert. No additional deployment is needed to add researched groups.
