# Outbox Event Index

Generated from production TypeScript sources. Fingerprint: `c54f41d27fd8125f`.

Literal event types discovered: 81

Outbox events are durable asynchronous jobs stored in `outbox_events`. This index reports literal queue sites and switch handlers; computed event names and delegated workers still require curated review.

| Type | Queued by (up to 3 examples) | Handler candidates |
| --- | --- | --- |
| `ads.openai.consent_revoked` | `apps/api/src/lib/openai-ads-consent.ts:48` | Not found by literal scan |
| `ads.openai.conversion` | `apps/api/src/lib/openai-ads-capture.ts:142` | `apps/api/src/lib/outbox-processor.ts:3844` |
| `appointment_media.attach_appointment` | `apps/api/src/lib/outbox-processor.ts:4978` | `apps/api/src/lib/outbox-processor.ts:4755` |
| `appointment_media.import_message` | `apps/api/src/lib/inbox.ts:1262` | `apps/api/src/lib/outbox-processor.ts:4728` |
| `appointment.calendar_sync_requested` | `apps/api/app/api/appointments/[id]/convert/route.ts:1095`<br>`apps/api/app/api/appointments/[id]/status/route.ts:1710`<br>`apps/api/app/api/portal/v2/jobs/[jobId]/cancel/route.ts:769` | `apps/api/src/lib/outbox-processor.ts:4725` |
| `call.recording.delete` | `apps/api/src/lib/call-recording-persistence.ts:374` | `apps/api/src/lib/outbox-processor.ts:7456` |
| `call.recording.process` | `apps/api/app/api/webhooks/twilio/call-status/route.ts:765`<br>`apps/api/src/lib/manual-call-callbacks.ts:125`<br>`apps/api/src/lib/sales-escalation-call-operations.ts:1316` | `apps/api/src/lib/outbox-processor.ts:7142` |
| `contact.alert` | `apps/api/src/lib/inbox.ts:472` | `apps/api/src/lib/outbox-processor.ts:5835` |
| `crm.reminder.sms` | `apps/api/app/api/admin/crm/reminders/[taskId]/route.ts:371`<br>`apps/api/app/api/admin/crm/reminders/route.ts:335`<br>`apps/api/app/api/admin/outbound/bulk/route.ts:118` | `apps/api/src/lib/outbox-processor.ts:6364` |
| `estimate.reminder` | `apps/api/src/lib/notifications.ts:645`<br>`apps/api/src/lib/outbox-processor.ts:3423` | `apps/api/src/lib/outbox-processor.ts:6883` |
| `estimate.requested` | `apps/api/app/api/admin/booking/book/route.ts:1045`<br>`apps/api/src/lib/quote-scheduling.ts:1151` | `apps/api/src/lib/outbox-processor.ts:4952` |
| `estimate.rescheduled` | `apps/api/app/api/web/appointments/[id]/reschedule/route.ts:423` | `apps/api/src/lib/outbox-processor.ts:5135` |
| `estimate.status_changed` | `apps/api/app/api/appointments/[id]/convert/route.ts:1073`<br>`apps/api/app/api/appointments/[id]/status/route.ts:1688`<br>`apps/api/app/api/portal/v2/jobs/[jobId]/cancel/route.ts:758` | `apps/api/src/lib/outbox-processor.ts:5303` |
| `expense.receipt.analyze` | `apps/api/src/lib/expense-receipt-captures.ts:686` | `apps/api/src/lib/outbox-processor.ts:4166` |
| `facebook.dm.echo` | `apps/api/app/api/webhooks/facebook/route.ts:189` | `apps/api/src/lib/outbox-processor.ts:4782` |
| `facebook.dm.inbound` | `apps/api/app/api/webhooks/facebook/route.ts:205` | `apps/api/src/lib/outbox-processor.ts:4817` |
| `facebook.dm.postback` | `apps/api/app/api/webhooks/facebook/route.ts:231` | `apps/api/src/lib/outbox-processor.ts:4866` |
| `facebook.leadgen.created` | `apps/api/app/api/webhooks/facebook/route.ts:268` | `apps/api/src/lib/outbox-processor.ts:4921` |
| `facebook.sales.action.execute` | Not found by literal scan | `apps/api/src/lib/outbox-processor.ts:7610` |
| `facebook.sales.action.proposed` | Not found by literal scan | `apps/api/src/lib/outbox-processor.ts:7609` |
| `facebook.sales.evaluate` | `apps/api/src/lib/outbox-processor.ts:7576` | `apps/api/src/lib/outbox-processor.ts:7583` |
| `facebook.sales.human_review` | Not found by literal scan | `apps/api/src/lib/outbox-processor.ts:7611` |
| `facebook.sales.shadow_decision` | Not found by literal scan | `apps/api/src/lib/outbox-processor.ts:7612` |
| `followup.schedule` | `apps/api/app/api/brush-quote/route.ts:833`<br>`apps/api/app/api/demo-quote/route.ts:689`<br>`apps/api/app/api/junk-quote/route.ts:1241` | `apps/api/src/lib/outbox-processor.ts:6928` |
| `followup.send` | `apps/api/src/lib/outbox-processor.ts:3351` | `apps/api/src/lib/outbox-processor.ts:6958` |
| `google.ads_analyst.run` | `apps/api/app/api/admin/google/ads/analyst/run/route.ts:42`<br>`apps/api/src/lib/google-ads-analyst-scheduler.ts:63` | `apps/api/src/lib/outbox-processor.ts:6833` |
| `google.ads_insights.sync` | `apps/api/app/api/admin/google/ads/sync/route.ts:60`<br>`apps/api/src/lib/google-ads-scheduler.ts:43` | `apps/api/src/lib/outbox-processor.ts:6756` |
| `lead.alert` | `apps/api/app/api/brush-quote/route.ts:793`<br>`apps/api/app/api/demo-quote/route.ts:649`<br>`apps/api/app/api/junk-quote/book/route.ts:582` | `apps/api/src/lib/outbox-processor.ts:5706` |
| `lead.created` | `apps/api/src/lib/facebook-webhooks.ts:809` | `apps/api/src/lib/outbox-processor.ts:5304` |
| `message.received` | `apps/api/src/lib/inbox.ts:1247` | `apps/api/src/lib/outbox-processor.ts:7531` |
| `message.send` | `apps/api/app/api/admin/inbox/messages/[messageId]/retry/route.ts:297`<br>`apps/api/app/api/admin/inbox/messages/[messageId]/retry/route.ts:336`<br>`apps/api/app/api/admin/inbox/threads/[threadId]/messages/route.ts:603` | `apps/api/src/lib/outbox-processor.ts:7654` |
| `meta.ads_insights.sync` | `apps/api/app/api/admin/meta/ads/sync/route.ts:60` | `apps/api/src/lib/outbox-processor.ts:6690` |
| `meta.lead_event` | `apps/api/src/lib/facebook-webhooks.ts:820` | `apps/api/src/lib/outbox-processor.ts:6533` |
| `partner.access_application.email` | `apps/api/src/lib/partner-access-application-email-delivery.ts:162` | `apps/api/src/lib/outbox-processor.ts:4060` |
| `partner.account_invitation.email` | `apps/api/src/lib/partner-account-invitations.ts:1087`<br>`apps/api/src/lib/partner-account-invitations.ts:770` | `apps/api/src/lib/outbox-processor.ts:3980` |
| `partner.approval.decided` | `apps/api/src/lib/partner-portal-v2-approvals.ts:2595` | `apps/api/src/lib/outbox-processor.ts:3976` |
| `partner.approval.requested` | `apps/api/src/lib/partner-multi-service.ts:549`<br>`apps/api/src/lib/partner-portal-v2-scheduling/service.ts:4481`<br>`apps/api/src/lib/partner-portal-v2-scheduling/service.ts:4942` | `apps/api/src/lib/outbox-processor.ts:3975` |
| `partner.auth.email` | `apps/api/src/lib/partner-purpose-auth.ts:272` | `apps/api/src/lib/outbox-processor.ts:4014` |
| `partner.billing_dispute.requested` | `apps/api/src/lib/partner-billing-dispute-requests.ts:773` | `apps/api/src/lib/outbox-processor.ts:4251` |
| `partner.billing_dispute.resolved` | `apps/api/src/lib/partner-billing-dispute-requests.ts:1051` | `apps/api/src/lib/outbox-processor.ts:4321` |
| `partner.billing.document.generate` | `apps/api/src/lib/partner-billing-documents.ts:114` | `apps/api/src/lib/outbox-processor.ts:3951` |
| `partner.billing.refund.submit` | `apps/api/src/lib/partner-billing-administration.ts:959` | `apps/api/src/lib/outbox-processor.ts:3860` |
| `partner.bulk_import.process` | `apps/api/src/lib/partner-repeat-work.ts:3635`<br>`apps/api/src/lib/partner-repeat-work.ts:3914`<br>`apps/api/src/lib/partner-repeat-work.ts:3976` | `apps/api/src/lib/outbox-processor.ts:3846` |
| `partner.cancellation_request.resolved` | `apps/api/src/lib/partner-cancellation-request-lifecycle.ts:531` | `apps/api/src/lib/outbox-processor.ts:4528` |
| `partner.cancellation_review_requested` | `apps/api/app/api/portal/v2/jobs/[jobId]/cancel/route.ts:556` | `apps/api/src/lib/outbox-processor.ts:4409` |
| `partner.document.scan` | `apps/api/src/lib/partner-portal-v2-media.ts:1600` | `apps/api/src/lib/outbox-processor.ts:3934` |
| `partner.invoice.credited` | Not found by literal scan | `apps/api/src/lib/outbox-processor.ts:3967` |
| `partner.invoice.issued` | Not found by literal scan | `apps/api/src/lib/outbox-processor.ts:3966` |
| `partner.job_change_order.resolved` | `apps/api/src/lib/partner-job-change-orders.ts:573`<br>`apps/api/src/lib/partner-job-change-orders.ts:674` | Not found by literal scan |
| `partner.job_change_request.requested` | `apps/api/src/lib/partner-job-change-request-lifecycle.ts:429` | `apps/api/src/lib/outbox-processor.ts:4576` |
| `partner.job_change_request.resolved` | `apps/api/src/lib/partner-job-change-request-lifecycle.ts:599`<br>`apps/api/src/lib/partner-job-change-request-lifecycle.ts:963` | `apps/api/src/lib/outbox-processor.ts:4622` |
| `partner.job_references.updated` | `apps/api/src/lib/partner-job-change-request-lifecycle.ts:1190` | `apps/api/src/lib/outbox-processor.ts:4677` |
| `partner.job.completed` | Not found by literal scan | `apps/api/src/lib/outbox-processor.ts:3973` |
| `partner.job.en_route` | `apps/api/src/lib/eta-agent.ts:663` | `apps/api/src/lib/outbox-processor.ts:3974` |
| `partner.job.status_committed` | `apps/api/src/lib/partner-job-lifecycle.ts:154`<br>`apps/api/src/lib/partner-multi-service.ts:1088`<br>`apps/api/src/lib/partner-multi-service.ts:1291` | `apps/api/src/lib/outbox-processor.ts:3872` |
| `partner.notification_endpoint.sms_code` | `apps/api/src/lib/partner-notification-endpoints.ts:579` | `apps/api/src/lib/outbox-processor.ts:4101` |
| `partner.notification.dispatch` | `apps/api/src/lib/partner-notification-delivery.ts:734` | `apps/api/src/lib/outbox-processor.ts:4144` |
| `partner.owner_alert.evaluate` | `apps/api/src/lib/partner-owner-alerts.ts:253` | `apps/api/src/lib/outbox-processor.ts:4181` |
| `partner.owner_alert.reminder` | `apps/api/src/lib/partner-owner-alerts.ts:578` | `apps/api/src/lib/outbox-processor.ts:4184` |
| `partner.payment.failed` | Not found by literal scan | `apps/api/src/lib/outbox-processor.ts:3970` |
| `partner.payment.processing` | Not found by literal scan | `apps/api/src/lib/outbox-processor.ts:3968` |
| `partner.payment.refunded` | Not found by literal scan | `apps/api/src/lib/outbox-processor.ts:3971` |
| `partner.payment.settled` | Not found by literal scan | `apps/api/src/lib/outbox-processor.ts:3969` |
| `partner.proof.prepare` | `apps/api/app/api/portal/v2/jobs/[jobId]/proof/packages/route.ts:153`<br>`apps/api/src/lib/partner-document-scan.ts:232`<br>`apps/api/src/lib/partner-job-lifecycle.ts:164` | `apps/api/src/lib/outbox-processor.ts:3917` |
| `partner.proof.ready` | `apps/api/src/lib/partner-completion-record.ts:439` | `apps/api/src/lib/outbox-processor.ts:3972` |
| `pipeline.auto_stage_change` | `apps/api/app/api/admin/booking/book/route.ts:1080`<br>`apps/api/app/api/appointments/[id]/convert/route.ts:1036`<br>`apps/api/app/api/brush-quote/route.ts:818` | Not found by literal scan |
| `quote.accepted_and_booked.v2` | `apps/api/src/lib/quote-v2-scheduling-service.ts:1659`<br>`apps/api/src/lib/quote-v2-scheduling-service.ts:1664` | `apps/api/src/lib/outbox-processor.ts:5250`<br>`apps/api/src/lib/quote-v2-outbox-worker.ts:709` |
| `quote.change_requested` | `apps/api/app/api/public/quotes/[token]/changes/route.ts:368` | Not found by literal scan |
| `quote.change_requested.v2` | `apps/api/src/lib/quote-v2-public-service.ts:1128`<br>`apps/api/src/lib/quote-v2-public-service.ts:673`<br>`apps/api/src/lib/quote-v2-public-service.ts:907` | `apps/api/src/lib/outbox-processor.ts:5247`<br>`apps/api/src/lib/quote-v2-outbox-worker.ts:683` |
| `quote.decision` | `apps/api/app/api/public/quotes/[token]/route.ts:716`<br>`apps/api/src/lib/notifications.ts:888`<br>`apps/api/src/lib/notifications.ts:922` | `apps/api/src/lib/outbox-processor.ts:5253` |
| `quote.deposit_checkout_requested.v2` | `apps/api/src/lib/quote-v2-deposit-service.ts:349`<br>`apps/api/src/lib/quote-v2-deposit-service.ts:354` | `apps/api/src/lib/outbox-processor.ts:5249`<br>`apps/api/src/lib/quote-v2-outbox-worker.ts:700` |
| `quote.response_recorded.v2` | `apps/api/src/lib/quote-v2-terminal-decision.ts:101`<br>`apps/api/src/lib/quote-v2-terminal-decision.ts:104` | `apps/api/src/lib/outbox-processor.ts:5248`<br>`apps/api/src/lib/quote-v2-outbox-worker.ts:691` |
| `quote.send_requested.v2` | `apps/api/src/lib/quote-v2-issue-persistence.ts:473`<br>`apps/api/src/lib/quote-v2-issue-persistence.ts:478`<br>`apps/api/src/lib/quote-v2-send-attempt-service.ts:1183` | `apps/api/src/lib/outbox-processor.ts:5244` |
| `quote.sent` | `apps/api/app/api/quotes/[id]/send/route.ts:311`<br>`apps/api/src/lib/notifications.ts:745`<br>`apps/api/src/lib/notifications.ts:780` | `apps/api/src/lib/outbox-processor.ts:5203` |
| `review.request` | `apps/api/app/api/appointments/[id]/status/route.ts:1728` | `apps/api/src/lib/outbox-processor.ts:5542` |
| `sales.autopilot.autosend` | `apps/api/src/lib/outbox-processor.ts:3243`<br>`apps/api/src/lib/sales-autopilot.ts:1143` | `apps/api/src/lib/outbox-processor.ts:7631` |
| `sales.autopilot.draft` | `apps/api/src/lib/outbox-processor.ts:7565` | `apps/api/src/lib/outbox-processor.ts:7615` |
| `sales.escalation.call` | `apps/api/src/lib/outbox-processor.ts:1711`<br>`apps/api/src/lib/outbox-processor.ts:1968`<br>`apps/api/src/lib/sales-escalation-call-operations.ts:1962` | `apps/api/src/lib/outbox-processor.ts:5868` |
| `sales.queue.nudge.sms` | Not found by literal scan | `apps/api/src/lib/outbox-processor.ts:6224` |
| `seed.initialized` | `scripts/seed-e2e.ts:354` | Not found by literal scan |
| `staff_notification.dispatch` | `apps/api/src/lib/partner-owner-alerts.ts:386`<br>`apps/api/src/lib/staff-notification-operations.ts:183` | `apps/api/src/lib/outbox-processor.ts:4187` |
