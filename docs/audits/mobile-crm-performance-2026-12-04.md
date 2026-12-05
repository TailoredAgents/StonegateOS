# Mobile CRM performance audit — December 4, 2026

The changes target switching screens and opening records. All 15 main mobile screens/record views and 22 navigation/drawer samples completed with no browser exceptions, failed HTTP responses, or horizontal overflow in the final production-build run.

## Measured navigation

Three warm-navigation samples per route; table shows medians. Booking drawer has one sample. Timings run from the click through destination content becoming visible and two animation frames. These are controlled lab measurements, not field latency promises.

| Interaction                   |  Before |  After | Faster |
| ----------------------------- | ------: | -----: | -----: |
| Inbox → Schedule              |  896 ms | 597 ms |    33% |
| Schedule → People             | 1814 ms | 380 ms |    79% |
| People → Person               |  680 ms | 397 ms |    42% |
| Inbox → Conversation          | 1045 ms | 595 ms |    43% |
| Schedule → Settings           |  529 ms | 246 ms |    54% |
| Settings → Expenses           |  828 ms | 378 ms |    54% |
| Settings → Quotes             |  678 ms | 365 ms |    46% |
| Conversation → Booking drawer |   79 ms |  82 ms |    -4% |

Customers' first list becomes visible on a cold load in 831 ms, down from 4480 ms. Initial encoded JavaScript for Inbox falls from 416 KiB to 361 KiB. In the synthetic Inbox observation window, upstream API requests fall from 48 to 12. Request counts include background health/poll requests and vary with their timing.

## Load and layout metrics across the CRM

One cold-cache sample per surface. LCP includes late content such as the offline-storage notice. A shell becoming visible is not necessarily the entire screen being interactive.

| Screen       | LCP before | LCP after | CLS after |
| ------------ | ---------: | --------: | --------: |
| Inbox        |    1568 ms |   1472 ms |         0 |
| Conversation |    1600 ms |   1484 ms |     0.029 |
| Schedule     |    3404 ms |   2620 ms |     0.123 |
| Job          |    3420 ms |   2620 ms |     0.194 |
| People       |    3016 ms |   2348 ms |     0.123 |
| Person       |    3180 ms |   2396 ms |     0.125 |
| Companies    |    4244 ms |   2732 ms |         0 |
| Company      |    4248 ms |   2744 ms |         0 |
| Quotes       |    3180 ms |   2348 ms |     0.131 |
| Create quote |    3048 ms |   2384 ms |     0.131 |
| Calls        |    4228 ms |   2740 ms |         0 |
| Expenses     |    3328 ms |   2536 ms |     0.084 |
| Owner        |    3168 ms |   2388 ms |     0.123 |
| Access       |    3160 ms |   2368 ms |     0.084 |
| Settings     |    3016 ms |   2348 ms |     0.123 |

LCP is now below 2.5 seconds on most measured screens; a few remain around 2.6–2.7 seconds. CLS still reaches 0.194, including asynchronous storage guidance and direct-link job dialogs. These remain visible follow-up opportunities. The lab observer recorded 0 ms of long-task duration above 50 ms in the final cold-load windows; this is a blocking-time proxy, not Lighthouse TBT. Field INP, p75 Core Web Vitals, Lighthouse Speed Index, real-device battery use, and peak database load were not measured. The [Core Web Vitals definitions and thresholds](https://web.dev/articles/vitals) distinguish field metrics from these lab observations.

## Changes and why they help

1. Mobile session resolution shares the existing request-scoped Team verification, removing a duplicate authentication round trip without caching identities across requests.
2. Independent screen reads run concurrently. Inbox list and conversation reads overlap, with an authoritative segment correction for cross-segment deep links.
3. The first customer page is server-rendered with the existing contacts permission and customer-scope checks. Search, pagination, restoration and retry controls remain on the client.
4. Offline preparation no longer blocks screen rendering. Schedule/expense views reuse data already loaded; other screens request today's snapshots in the background through an authenticated, no-store endpoint. Failed reads retain the saved day. The endpoint uses the existing DST-aware Eastern-day range.
5. Offline photo warming skips authoritative empty media lists, deduplicates unchanged successful warmups for 60 seconds per employee/job, runs two job warmups at a time, and cancels remaining work on navigation. Failed reads remain retryable. Open job views still fetch current media.
6. Calls, expenses, company workspace and job-detail code load through client dynamic imports. Mobile links immediately show pending feedback. A route loading boundary protects hydration while streamed page content arrives; the final throttled run is free of the intermittent hydration errors found during profiling.

## Reproduction and evidence

Baseline: `dba184105fabb1c8bcce1bfb5a7058e0ee9fec2c`. The aggregate [JSON evidence](../evidence/mobile-crm-performance-2026-12-04.json) is committed with this report. Raw timings, screenshots, API request logs and DevTools trace files are local under `artifacts/mobile-performance/` (baseline and verified).

The harness runs the real Next.js 15.5.24 production application in a disposable local copy. It excludes every `.env` file, blocks external server fetches, uses synthetic customers/conversations and 12 jobs with no existing photos, and makes no production bookings or sends. Nonempty media summaries are separately covered by the bounded/retry/cancellation browser test; large image downloads are not load-tested by this fixture. The benchmark uses a 390×844 Chromium viewport, 4× CPU slowdown, 80 ms network latency, 1.6 Mbps down/0.75 Mbps up, and 150 ms per mock upstream request. Service workers are disabled to isolate application performance. Optional expense capabilities and large real-world datasets are not exercised by this fixture.

```sh
corepack pnpm --filter site typecheck
corepack pnpm test:mobile-performance
corepack pnpm test:mobile-media-warmup
```

The first command generates Contentlayer output required by the production fixture. For labeled runs, use `corepack pnpm exec tsx scripts/test-mobile-audit-page.mts --performance=LABEL`. Add `--performance-serve` to keep the fixture available for Chrome DevTools after measurement. Chrome DevTools CLI (the official MCP daemon) was also used for navigation, trace capture and accessibility snapshots. Its independent Slow 4G trace is supplemental, not the source of the navigation medians above.

## Validation and production context

- Real mobile regression suite: Chromium and WebKit, 14 viewport checks, plus customer pagination, quotes, companies and navigation.
- The WebKit regression checks record its [known document-replacement cancellation error](https://github.com/microsoft/playwright/issues/43120) separately only for the same-origin offline snapshot request during an explicit hard navigation. The endpoint must return 200 in both engines; errors during normal use and errors for other URLs still fail. This does not affect the Chromium performance measurements above.
- Crew job workflow: open/close/reopen, draft restoration, note save, completion and message-to-job return; all mutations target the local fixture.
- Offline warming: two concurrent job reads, failed-read retry, changed-summary refresh, employee isolation, cancellation, authoritative day pruning; Eastern-day and DST mapping tests.
- Team session verification and Inbox loader tests; site typecheck, targeted ESLint, Prettier and diff checks.
- Read-only Render telemetry sampled during the investigation: five-minute average CPU samples stayed below 2% of one CPU on Site/API; memory stayed below 27% of the 2 GiB limit. This does not rule out brief spikes. API-wide p95 buckets included a 4.29-second spike, but filtered mobile/calendar/inbox metrics were unavailable, so it cannot be attributed to these workflows. No authenticated production browsing session or production customer data was used for the lab audit.
