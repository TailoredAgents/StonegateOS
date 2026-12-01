# Environment Catalog (Curated)

Single source of truth for all env vars:

- `StonegateOS/.env.example`

This doc highlights the **high-impact** env vars and which runtime they affect.

---

## Service: Site (`apps/site`)

Required for normal operation:

- `NEXT_PUBLIC_SITE_URL` (canonical + metadata)
- `NEXT_PUBLIC_API_BASE_URL` (browser calls to API)
- `API_BASE_URL` (server actions calling API)
- `ADMIN_API_KEY` (Team Console server actions → API)

Partner Portal photos (Site build-time setting):

- `PARTNER_MEDIA_STORAGE_ORIGIN` — exact HTTPS origin of the private upload and
  preview URLs issued by the API, with no trailing slash, path, or credentials.
  Configure it in production and rebuild the Site so photo uploads and previews
  continue to work after navigating from Billing. This is a nonsecret browser
  allowlist value; storage credentials remain on the API. Bucket CORS must also
  allow the canonical portal origin and the signed upload's method and headers.

Public branding (build-time, keeps marketing pages cacheable):

- `NEXT_PUBLIC_COMPANY_NAME`
- `NEXT_PUBLIC_COMPANY_PHONE_E164`, `NEXT_PUBLIC_COMPANY_PHONE_DISPLAY`
- `NEXT_PUBLIC_COMPANY_EMAIL`
- `NEXT_PUBLIC_COMPANY_LOGO_PATH`
- `NEXT_PUBLIC_COMPANY_SERVICE_AREA`
- `NEXT_PUBLIC_COMPANY_HOURS_SUMMARY`
- `NEXT_PUBLIC_COMPANY_HQ_CITY`, `NEXT_PUBLIC_COMPANY_HQ_STATE`, `NEXT_PUBLIC_COMPANY_HQ_COUNTRY`
- `NEXT_PUBLIC_GOOGLE_BUSINESS_PROFILE_URL`
- `NEXT_PUBLIC_FACEBOOK_PAGE_URL`, `NEXT_PUBLIC_INSTAGRAM_URL`

Ad tracking:

- `NEXT_PUBLIC_GOOGLE_ADS_TAG_ID`
- `NEXT_PUBLIC_GOOGLE_ADS_LEAD_SEND_TO`, `NEXT_PUBLIC_GOOGLE_ADS_CALL_SEND_TO`, `NEXT_PUBLIC_GOOGLE_ADS_CONTACT_SEND_TO`
- `NEXT_PUBLIC_META_PIXEL_ID`
- `NEXT_PUBLIC_GA4_ID`
- `NEXT_PUBLIC_OPENAI_ADS_PIXEL_ID`, `NEXT_PUBLIC_OPENAI_ADS_REQUIRE_CONSENT`

Public chat/agent endpoints (if enabled):

- `OPENAI_API_KEY`, `OPENAI_MODEL`

---

## Service: API (`apps/api`)

Always required:

- `DATABASE_URL`
- `ADMIN_API_KEY`
- `API_BASE_URL` (public base URL for links and callbacks; must be correct in production)

Cross-origin:

- `CORS_ALLOW_ORIGINS` (typically includes the site origin)

Quote/booking behavior:

- `INSTANT_QUOTE_DISCOUNT` (percent, e.g. `0.15`)
- `INSTANT_QUOTE_DISCOUNT_JUNK_PERCENT` (percent, e.g. `0.25`)
- `INSTANT_QUOTE_DISCOUNT_DEMO_AMOUNT` (fixed dollars)
- `APPOINTMENT_CAPACITY` (1 = no double-booking; 2 = two trailers; etc.)

Providers:

- Controlled provider tests: nonproduction uses `E2E_RUN_ID` or
  `TEAM_CRM_AUDIT_MODE`; a production-build E2E run requires both a nonempty
  `E2E_RUN_ID` and exact `TEAM_CRM_AUDIT_MODE=1`. This permits only local
  provider fakes and LocalStack; either sentinel alone remains fail-closed.

- Twilio: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`, `TWILIO_WEBHOOK_PUBLIC_BASE_URL` (required exact public API origin for signed callbacks; HTTPS in production)
- SMTP: `SMTP_HOST`, `SMTP_PORT`, optional paired `SMTP_USER` / `SMTP_PASS`,
  `SMTP_FROM`, `SMTP_SECURE`, `SMTP_TIMEOUT_MS`; deterministic local/CI
  control plane: `EMAIL_FAKE_CONTROL_URL`
- Meta: `FB_*`, `META_*`; deterministic local/CI provider boundary: `FACEBOOK_GRAPH_API_BASE_URL`, `META_FAKE_CONTROL_URL`
- Google Ads: `GOOGLE_ADS_*`
- ChatGPT Ads: `OPENAI_ADS_ENABLED`, `OPENAI_ADS_PIXEL_ID`,
  `OPENAI_ADS_CONVERSIONS_API_KEY`, `OPENAI_ADS_PHONE_MIN_DURATION_SECONDS`,
  `OPENAI_ADS_API_KEY` (API-only, read-only campaign reporting).
  Configure the API and outbox worker together; the conversion secret must never
  use a `NEXT_PUBLIC_` prefix. See [ChatGPT Ads setup](../chatgpt-ads.md).
- Google Calendar: `GOOGLE_CALENDAR_ENABLED`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `GOOGLE_CALENDAR_ID`, `GOOGLE_CALENDAR_WEBHOOK_URL`; deterministic local/CI provider boundary: `GOOGLE_CALENDAR_API_BASE_URL`, `GOOGLE_CALENDAR_TOKEN_URL`, `GOOGLE_CALENDAR_FAKE_CONTROL_URL`
- Square: `SQUARE_ENVIRONMENT`, `SQUARE_ACCESS_TOKEN`, `SQUARE_LOCATION_ID`; deterministic local/CI read boundary: `SQUARE_API_BASE_URL`, `SQUARE_FAKE_CONTROL_URL`
- OpenAI: `OPENAI_API_KEY` (+ optional model overrides). Receipt extraction
  uses optional `OPENAI_EXPENSE_MODEL` and `OPENAI_EXPENSE_TIMEOUT_MS`.

Expense Tracking V2 rollout controls (all default off in production):

- `EXPENSE_RECEIPT_CAPTURE_ENABLED`
- `EXPENSE_RECEIPT_WORKER_ENABLED` (must match on API and outbox worker)
- `EXPENSE_RECEIPT_CREW_ENABLED` (keep off during the owner-only pilot)
- `EXPENSE_AD_SPEND_ENABLED`
- `EXPENSE_REIMBURSEMENT_ENABLED`
- `EXPENSE_OVERVIEW_ENABLED`
- `EXPENSE_DUMP_TICKETS_ENABLED` (gates new dump-ticket review, mutations, and
  History filtering; stored dump facts remain readable when disabled)
- `EXPENSE_FIXED_COSTS_ENABLED` (gates owner setup and mutations; existing
  schedules continue to affect Overview when disabled)

Receipt capture also requires the existing private media-object/R2 credentials.

---

## Service: Outbox Worker (root script)

Entrypoint:

- `StonegateOS/scripts/outbox-worker.ts`

Important:

- Worker must have DB + provider credentials, because it sends messages and runs sync jobs.
- Receipt analysis additionally uses `OPENAI_API_KEY`, optional
  `OPENAI_EXPENSE_MODEL` / `OPENAI_EXPENSE_TIMEOUT_MS`, private R2 credentials,
  `EXPENSE_RECEIPT_CAPTURE_ENABLED`, and `EXPENSE_RECEIPT_WORKER_ENABLED`.
  `EXPENSE_RECEIPT_CREW_ENABLED` is API-only and remains off until the owner
  receipt pilot passes.

Worker tuning:

- `OUTBOX_BATCH_SIZE`
- `OUTBOX_POLL_INTERVAL_MS`
- `OUTBOX_HEARTBEAT_INTERVAL_MS`
- `SEO_AUTOPUBLISH_INTERVAL_MS`, `SEO_AUTOPUBLISH_DISABLED`
- `GOOGLE_ADS_SYNC_INTERVAL_MS`, `GOOGLE_ADS_SYNC_DISABLED`

Sales automation toggles:

- `SALES_ESCALATION_CALL_ENABLED` (`0` disables)
- `SALES_AUTO_FIRST_TOUCH_SMS_ENABLED` (`0` disables)
- `SPEED_TO_LEAD_SLA_SMS_ENABLED` (`1` allows speed-to-lead SLA SMS notifications to send; default off)

---

## Service: Discord agent worker (“Jarvis”)

Entrypoint:

- `StonegateOS/scripts/discord-agent-bot.ts`

Required:

- `DISCORD_BOT_TOKEN`
- `DISCORD_AGENT_SITE_URL`
- `AGENT_BOT_SHARED_SECRET`

High-impact UX controls:

- `DISCORD_COMMAND_PREFIX`
- `DISCORD_REQUIRE_MENTION`
- `DISCORD_WAKE_WORDS`
- `DISCORD_RESPOND_ALL`
- `DISCORD_DM_ONLY`
- `DISCORD_CONTEXT_MESSAGE_LIMIT`

Scheduled reports/monitoring (optional):

- `DISCORD_REPORTS_ENABLED`, `DISCORD_DAILY_REPORT_AT`, `DISCORD_REPORT_TIMEZONE`
- `DISCORD_MONITOR_ENABLED`, `DISCORD_MONITOR_CHECK_MS`
