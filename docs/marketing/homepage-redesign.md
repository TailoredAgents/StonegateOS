# Customer homepage and palette refresh

Implemented locally on October 24, 2026 following Jeffrey's approval of the combined Premium & Local mockup. This is a design hypothesis; no conversion lift is claimed or measured yet.

## Scope and preserved behavior

- The homepage receives the approved ivory/forest-green/brass treatment, a direct service headline, original customer before/after photographs, and an optional service starter.
- Existing testimonials, pricing commitments, licensed/insured and background-check reassurance, service descriptions/links, FAQ answers, geographic coverage, local establishment date, response-time claim, and metadata are retained. Repeated presentations of the same policy and duplicate garage tiles are consolidated.
- The original homepage is the control for any future conversion comparison. The implementation does not silently enable an A/B experiment or change how a conversion is counted.
- Other public marketing, booking/estimate, contractor, scheduling, customer-proposal, and public partner pages receive palette changes. Their copy and layout are retained. Authenticated staff and partner application themes are independent.
- The existing quote form remains responsible for uploads, job details, ZIP, contact information, estimate requests, pricing display, and booking. The only state change is an initial, editable pickup selection on `/book`.
- Quote and scheduling layouts remain free of marketing tags and retain their existing privacy metadata.

## Decisions and evidence

| Change | Basis | Limits / validation |
| --- | --- | --- |
| Lead with “Junk removal. We do the lifting.” and describe items and price approval underneath | [NN/g's homepage guidance](https://www.nngroup.com/articles/homepage-design-principles/) recommends stating the service clearly. [Unbounce's professional-services analysis](https://unbounce.com/conversion-benchmark-report/professional-services-conversion-rate/) associates accessible language with conversion. | The [Unbounce methodology](https://unbounce.com/conversion-benchmark-report/methodology/) uses July 2023–July 2024 platform data. The relationship is observational. The exact headline remains a StoneGate hypothesis. |
| Keep the Google rating/link and display named customer quotes in the hero, with all three full testimonials below | [BrightLocal Local Consumer Review Survey, February 11, 2026](https://www.brightlocal.com/research/local-consumer-review-survey/) reports the importance of reviews in local-business decisions. | This is self-reported consumer evidence, not a test of the particular placement. Existing public environment settings supply rating/count; production values must stay current. |
| Carry a starter choice into the form without requiring a choice | [Baymard, June 26, 2024](https://baymard.com/research-articles/checkout-flow-average-form-fields), emphasizes form effort over simply counting screens. | This is ecommerce usability evidence applied as a hypothesis to service inquiries. The selector still adds an interaction; compare its completion/booking outcomes with direct entry. No default service is selected. |
| Use original, side-by-side before/after photos | Existing company evidence plus approved visual direction. | Photos have different camera positions; a draggable overlay could suggest alignment they do not have. AI-generated mockup images are not production proof assets. |
| Preserve No-Surprise Pricing, scope approval, coverage and availability qualifiers | Existing operational policy and customer messaging. | Same-day appointments remain conditional on route capacity and scope; estimate wording does not promise an immediate final price. |
| Prioritize the hero photos; lazy-load lower photos; avoid decorative animation | [Nuvemshop case study, June 24, 2026](https://web.dev/case-studies/nuvemshop), connects image-loading work with improved performance and mobile conversions in its store cohort. | Observational year-over-year ecommerce results do not predict StoneGate outcomes. Check production field performance after release. |

The original copy-research record was not found in the files reviewed. This refresh does not imply that the earlier wording lacked research or that the new version is an established winner.

## Headline and review revision

Jeffrey requested more prominent real reviews and more purposeful taglines after reviewing the first implementation. The revised hero now says:

> **Junk removal. We do the lifting.**
>
> Furniture, appliances, and full cleanouts. You approve the final price before we load and haul.

The service area remains directly above the headline. This combination answers what the company does, where it works, what the customer can remove, who handles the physical work, and when the customer approves pricing. These statements describe existing services and policy.

| Original draft | Revised copy | Purpose |
| --- | --- | --- |
| Less junk. More possibility. | Junk removal. We do the lifting. | Name the service and the work the crew takes off the customer's hands. |
| A clear plan. A clearer space. | How your pickup works | Identify the estimate and booking steps. |
| See the Stonegate difference | Before & after our pickups | Describe the photographic evidence. |
| Clear scope. Clear price. Approved before we haul. | You approve the price before we start. | State the customer's control over the final charge. |

Additional research reviewed for this revision:

- [Rastelli, Pagliara, and Pavia, August 27, 2026](https://onlinelibrary.wiley.com/doi/10.1002/acp.70280): In a 61-person experiment on an Italian smartphone advertisement, more specific wording and explicit conditions improved decision accuracy and speed. This supports spelling out what price approval means instead of relying only on a reassuring slogan. It tested comprehension, not bookings, and changed multiple linguistic features together.
- [Shulman, Markowitz, and Rogers, June 5, 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC11152133): More than 30,000 news-headline experiments favored simpler language; a follow-up examined attention and processing. This supports familiar words, but news clicks do not establish which junk-removal headline will produce booked jobs.
- [Scientific Reports, 2025](https://www.nature.com/articles/s41598-024-81575-9): A registered analysis of 8,977 headline experiments found that the effect of added detail depends on how much the headline already reveals. It does not support an absolute rule that more detail always wins. The application here is to keep the headline brief and put scope and policy in supporting copy.
- [NN/g, March 15, 2024](https://www.nngroup.com/articles/homepage-design-principles/): Its homepage guidance prioritizes a scannable explanation of the offering and value. This is direct UX guidance, not a measured conversion forecast.

The review placement follows the user's request and [BrightLocal's 2026 research](https://www.brightlocal.com/research/local-consumer-review-survey/), a representative survey of 1,002 US adults. Sharon Martin's complete existing quote appears beside the starter. The first two sentences of Ashlyn Hickmon's existing quote appear above the job photos, explicitly labeled as an excerpt. Full original reviews remain further down. Names and quotations come from the original homepage, not generated testimonials; no dates or individual star ratings were added. The shared source is `apps/site/src/lib/home-reviews.ts`.

Two alternatives worth comparing in a future controlled test are “Junk removal. No-Surprise Pricing.” (price reassurance first) and “Junk removal in Woodstock & North Metro Atlanta.” (location first). The implemented headline leads with physical effort, while retaining price and location alongside it. No new research establishes any of these exact lines as the conversion winner for StoneGate.

## Handoff contract

The starter is a native GET form targeting `/book`. It works without JavaScript, and an empty submission goes directly to the normal unselected form.

| `pickup` | Existing form state |
| --- | --- |
| `furniture` | Furniture selected |
| `appliances` | Appliances selected |
| `general_junk` | Mixed household items selected; no load size inferred |
| `other` | Existing Other choice selected and additional choices visible |
| Missing, unknown, or repeated parameter | No preselection |

Only one whitelisted, non-sensitive value is read. Customers can change it and choose additional categories. No job submission happens on the homepage. Existing consent-gated UTM capture is retained, along with the legacy `hero_schedule_cta`, `hero_call_cta`, and `hero_text_cta` GA labels. The starter also records `cta_click` / `home_estimate_start` through the existing consent-aware analytics helper. Existing form and booking events remain unchanged.

## Validation and measurement

Run the local-only regression with the Site preview running:

```sh
SITE_REDESIGN_BASE_URL=http://127.0.0.1:3100 node scripts/test-homepage-redesign.mjs
```

It mocks all browser business API requests and blocks nonlocal browser network traffic, so test submissions do not create real customer leads, uploads, bookings, or messages. It checks the selection handoff, invalid/default inputs, editability, existing upload and estimate submission, consent-gated campaign attribution, native navigation without JavaScript, mobile navigation, palette coverage, overflow, and homepage accessibility. Evidence and screenshots are written under `output/stonegate-homepage-implementation/`.

Validation completed on October 24, 2026:

- Next.js production build and TypeScript validation passed; scoped ESLint and `git diff --check` passed.
- All 36 browser checks passed against the local production preview, including the mocked quote flow and 19 additional public-page checks. No browser runtime errors were reported.
- Homepage checks at 320, 390, 768, and 1440 pixels found no horizontal overflow. Axe WCAG A/AA checks of the homepage main content reported no violations at desktop and mobile sizes; this is an automated check, not a complete accessibility certification.
- All 18 existing cookie-consent, tracking, and OpenAI-ad attribution tests passed.
- Desktop and mobile screenshots were captured from the implementation. The live website has not been deployed by this change.

After the headline and review revision, the production build, TypeScript, scoped ESLint, and all 36 browser checks passed again. The revised homepage also passed the same desktop and mobile automated accessibility checks. Revised screenshots are saved in `output/stonegate-homepage-copy-review-2026-10-24/`; its `previous-draft/` folder preserves the earlier screenshots for comparison.

Before judging conversion, establish a baseline for qualified inquiries and booked jobs per eligible visit; use form starts/completion, calls, mobile/desktop, and traffic source as diagnostics. Preserve the existing page as a control when traffic supports a planned experiment. Use an agreed sample/duration and do not declare a winner from early noise. This change does not include production experimentation or live provider verification.
