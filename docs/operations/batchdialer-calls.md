# BatchDialer and Calls rollout

The shared Calls workspace is available at `/team/sales/outbound` and `/mobile?screen=calls`. Intake, phone sessions, and headset calling ship disabled. Local tests do not establish that Stonegate's account fields, live audio, or recordings work; complete the account check and controlled device pilot before enabling campaigns.

## Deploy and configure

1. Apply migrations through `0189_outbound_call_sessions` before deploying the API, site, and continuous outbox worker. This is an additive migration; preserve the existing call-operation ledger. Use the repository's normal database backup and deployment process.
2. Add `BATCHDIALER_API_KEY` to the API and worker secret environments. Keep all three enable flags false initially. No BatchDialer key is sent to the browser.
3. In Calls → Setup, enter permitted campaign IDs, the default assignee, and the exact handoff/DNC result values. Default labels are Ready for owner, Owner callback requested, and Do not contact. In BatchDialer, configure both handoff results with Do not Redial Contact. Owner callbacks are scheduled in Stonegate.
4. Save settings, create representative test handoffs in BatchDialer, then select Check sample handoffs. Confirm the business, called phone, notes, callback time, campaign, and VA attribution. Confirm mapping only after comparing the preview with the account. Changing configuration invalidates verification.
5. Enable `BATCHDIALER_INTAKE_ENABLED=true` on the API and continuous worker for the pilot campaign. Set `OUTBOX_POLL_INTERVAL_MS` to a positive value for a continuous worker (for example 5000); a one-shot worker requires an external scheduler. The continuous worker checks every 30 seconds; successful syncs wait at least 60 seconds before the next scan. The two-minute visibility target must be measured under real campaign volume and API limits.
6. Verify the existing Twilio account, authentication token, outbound caller number, and `TWILIO_WEBHOOK_PUBLIC_BASE_URL`. Ensure the signed callbacks under `/api/webhooks/twilio/call-session/{agent,customer,status,recording}` reach the API. Preserve the existing outbound recording notice in company policy. Add the owner's saved calling phone in Access, then enable `OUTBOUND_PHONE_SESSIONS_ENABLED=true` on API and worker.
7. For desktop headsets, configure a Twilio Voice application with a POST Voice URL of `<public API origin>/api/webhooks/twilio/call-session/agent`. Add `TWILIO_VOICE_APP_SID`, `TWILIO_VOICE_API_KEY_SID`, and `TWILIO_VOICE_API_KEY_SECRET` to the API. Use a key belonging to the configured Twilio account. Enable `OUTBOUND_BROWSER_CALLING_ENABLED=true` only for headset testing first.

## Validate account fields

The default call-history result path is `disposition`. Public examples use telephony values such as ANSWER, so do not assume the tenant's custom call-result labels appear there. Setup allows another dotted call-history result path. A nested object's label must be mapped to its string property. If the account does not expose the handoff result in call history, keep intake disabled until the account contract is resolved.

Business and callback paths default to `customfields.company` and `customfields.callback` on the enriched contact. The connector never uses the tenant's `client.name` as a business. If Lead Sheet answers are unavailable, enter this template once in the BatchDialer call notes:

```text
Business: Example Property Management
Contact: Casey Morgan
Callback: 2026-11-02 09:00
Notes: Requested a call about regular cleanouts.
```

Callback is required only for a callback handoff. Include an explicit offset for ambiguous daylight-saving times; times without an offset use America/New_York. A business name without conversation notes is incomplete. Missing information appears in Setup exceptions; correct the source and retry. For an ambiguous identity, select the matching existing business/contact in the exception and confirm that match. Existing relationships and suppression remain authoritative.

The native client uses `X-ApiKey`, replayable `/v2/cdrs` pages, and `/contact/{id}` enrichment. Default dispositions are filtered at the provider to avoid scanning ordinary cold attempts. Custom result paths scan history and therefore need a volume/latency check. Modified-contact scans and the nightly open-handoff refresh catch later edits. Pages are persisted before the durable cursor advances; rate limits postpone polling without discarding saved work.

## Import existing work

Use Setup → Import existing open handoffs. Preview each relevant date and history page. The preview shows matching/new records and exclusions or conflicts. Select only handoffs explicitly verified as still open. Applying a preview saves selected events durably before marking that preview used; repeated imports cannot create duplicate active handoffs. A new source handoff for an already closed lead requires review. Use the company workspace's Add to Calls action when an intentional new handoff is required, then retry its source exception.

## Run the device pilot

Use ten representative handoffs and controlled destination numbers. Confirm on a real iPhone or Android phone that the owner's phone rings once, press 1 is required, the audio survives returning to the browser, customer hangup preserves the owner connection, and End session disconnects it. Test desktop microphone denial, reconnect, headset calls, and phone audio. Confirm customer recordings are separate and attach to the right business, contact, task, and operation; inspect transcription/summary processing too.

Save an interested call as Prepare quote or Arrange meeting and confirm a task appears in Calls → Next steps and company history. These actions create tasks, not draft quotes or appointments. Confirm callbacks leave the due list until their requested time. Three consecutive unanswered attempts require review. Wrong number invalidates only that person's association with the number; DNC suppresses the number and contact.

Try double taps, two tabs, a page refresh during a call, loss of connectivity, a late callback, and an uncertain Twilio response. None may start a replacement prospect call automatically. The prior outcome must remain saved if dispatch of the next call fails. Resolve uncertain prospect operations through Sales HQ → Call reconciliation before continuing. Phone/headset setup failure must not count as a prospect attempt.

## Operate and recover

Setup shows the latest successful source scan, pending processing count, and errors. Check this during the pilot, especially with custom result fields or large backlogs. Resolve exceptions before expanding permitted campaigns. Draft notes are saved to the server and temporarily to session storage for refresh recovery. A lost connection prevents new dialing; the user explicitly resumes. Idle audio pauses after five minutes between calls.

Owner-selected DNC is enforced locally immediately. Automatic BatchDialer writeback is intentionally disabled until a field-preserving update contract is verified. Calls creates an assigned Update BatchDialer DNC task with the provider contact ID; complete the provider update and then mark the task done. The VA campaign's Do not Redial Contact rule must remain in force.

Turn off an enable flag to stop that component's new work. Do not delete handoffs or call records. Session cleanup continues with calling flags disabled. Keep the worker running so idle audio, late status reconciliation, and recording processing continue. Twilio charges can include connected owner audio between customer calls.

## Repeatable local verification

`pnpm test:calls:browser` runs real Next pages against a synthetic loopback API, with external fetches blocked. Screenshots are written under `artifacts/calls-workspace`.

For database tests, provision a disposable local PostgreSQL database whose name starts with `portal_` and contains `test`. Apply the complete migration chain with `DOTENV_CONFIG_PATH=/dev/null` and an explicit local `DATABASE_URL`, then run `pnpm test:calls:postgres` with those same variables. The database guard rejects remote and ordinary database names. API/site TypeScript checks and the existing Twilio adapter and outbound workspace tests complement these tests.
