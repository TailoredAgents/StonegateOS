import json, pathlib, html
root=pathlib.Path(__file__).parent
checks=json.loads((root/'checklist.json').read_text())
evidence={
'F1':'All Contacts sizes pass; selection, search, empty search and long contact records checked.',
'F2':'Real Inbox browser suite passes: separate drafts, attachments, channels, history, failures, retry and AI draft handoff.',
'F3':'Real Add contact form validation, keyboard focus, Escape and focus restoration checked in both browsers.',
'F4':'Members/Roles/Routing/Sessions panels checked, arrow-key navigation tested, routing form payload and redirect fragment verified against a synthetic response.',
'F5':'All 14 policy editors inspected; category switching, search, direct fragments, preserved edits and revert verified.',
'F6':'Commercial and Calls browser suites pass; quote composer experience tests pass. All quote workspace routes inspected.',
'R1':'29 views × 6 widths × 2 browsers × 2 themes = 696 layout samples; none has horizontal page overflow.',
'R2':'Email checked at 320×568, 390×664, 1024×600 and 1440×650 in both browsers. At least 48px of history remains; Send stays above navigation.',
'R3':'Desktop sidebar stays within viewport; navigation scrolls separately; bottom controls remain reachable.',
'R4':'200% and 400% reflow simulated with 720×450 and 360×225 CSS viewports in both engines. Five primary journeys checked. Inbox scrolls vertically at very short heights.',
'R5':'Chromium and WebKit inspected across repaired screens, both themes and all six widths.',
'A1':'24 component scenarios cover contact dialog focus, keyboard cycling, Escape and return focus; compact conversation drawer also tested.',
'A2':'Access tabs support arrow keys/Home/End. Attachment input has a name; contact and expanded admin controls pass automated accessibility checks.',
'A3':'No automated WCAG violations in the final scanned states: 232 broad scans, 52 expanded/admin checks, 11 special states and 8 short-email scans.',
'A4':'Owner, office, crew and read-only roles checked on Inbox, Contacts, Quotes, Policy and Access. Five expired-session routes also checked.',
'C1':'All ten original findings verified closed.',
'C2':'Access opens on Members; Policy opens on Business summaries. Switching panels preserves unfinished input.',
'C3':'Quote wording simplified; browser recovery and saved drafts remain distinct; search no-results copy and counter spacing corrected.',
'G1':'48 Inbox component tests, 40 experience tests, 24 repair browser scenarios, 8 navigation tests and three full route browser suites pass.',
'G2':'Site TypeScript and whitespace checks pass; screenshots reviewed. Touched-file lint still reports 9 existing errors and 3 existing warnings in CallsWorkspace/OutboundSection; no newly introduced lint findings identified.'}
scored=[]
for category,items in checks['checks'].items():
 for item in items:
  key=item.split()[0];scored.append({'id':key,'category':category,'check':item[3:],'points':0 if key=='G2' else 5,'possible':5,'evidence':evidence[key]})
original=[
('Contacts ran off laptop-sized windows','Single list/detail view below 1280px; flexible columns above it. All six widths fit.'),
('Email Send disappeared in short windows','Send has reserved space; extra composer content scrolls. Conversation history stays visible.'),
('Add contact popup failed keyboard use','Uses the shared native dialog. Focus, Escape and return focus pass in Chromium and WebKit.'),
('Sidebar controls were far below the screen','Sidebar stays viewport-height; its navigation scrolls independently.'),
('Calendar amounts and labels were hard to read','Selected amounts and address labels use readable theme colors. Final contrast checks pass.'),
('Access and Policy were excessively long','Access uses four panels. Policy defaults to Business with expandable editors. Typical initial heights dropped from about 8,300/11,100px to about 1,100/1,000px.'),
('An empty search said the whole directory was empty','Shows “No matching contacts” and a Clear search link; a truly empty directory keeps “No contacts yet”.'),
('Quote creation repeated headings and technical wording','Reduced repeated headers and replaced technical copy while preserving draft-save meanings.'),
('Inbox counts ran into their labels','Queue counts are spaced badges.'),
('Attachment control lacked an accessible name','File input is named “Attach photos or videos”.')]
additional=[
('Agent Send could fall off a narrow screen','Composer wraps its controls and has an explicit input label.'),
('Calls errors were faint and left a misleading Loading state','Error color follows the theme; failed initial loads offer Retry loading calls. Recovery checked in both themes.'),
('Safari/WebKit contact dates caused a hydration mismatch','Date and time are formatted separately so punctuation is stable across server and browser.'),
('Crew/read-only users saw actions they could not perform','Inbox quote, booking, contact editing, address and reschedule controls now follow existing permissions.'),
('Very long contact emails and addresses widened the page','Details wrap long values within the panel; 320/1024/1440px cases pass.'),
('Very high zoom clipped the Inbox','At very short viewport heights, the document scrolls and fixed navigation releases its position.'),
('WebKit squeezed Automation slightly past a 320px window','Form controls and the grid can shrink to the available width.')]
limitations=[
'This is a local UI assessment using synthetic data and isolated loopback services. No production deployment was performed.',
'Live message delivery, payment processing, calling providers and production saves were not validated by this UI score.',
'Zoom checks simulated the reduced CSS viewport. Native browser zoom, physical devices and a manual screen-reader session were not tested.',
'Fixtures cover representative normal, long, empty, failed, retry and expired-session states; they do not exhaust every real-data combination.',
'Existing lint debt remains: 9 errors and 3 warnings in CallsWorkspace and OutboundSection. The original ten UI findings have no remaining open items.'
]
report={'date':'2026-11-28','scope':'Local /team UI repair and simulated follow-up audit','grade':{'score':95,'outOf':100,'letter':'A−','basis':'19 of 20 frozen five-point checks pass; G2 withheld because touched-file lint is not clean.'},'originalFindings':[{'problem':p,'resolution':r,'status':'closed'}for p,r in original],'additionalFindings':[{'problem':p,'resolution':r,'status':'closed'}for p,r in additional],'checks':scored,'coverage':{'views':29,'widths':[320,375,390,768,1024,1440],'browsers':['Chromium','WebKit'],'themes':['light','dark'],'layoutSamples':696,'horizontalOverflowSamples':0,'runtimeErrorsInFinalBroadScan':0,'finalAutomatedAccessibilityViolations':0,'expandedAdminCases':52,'specialStateCases':11,'roleAndSessionCases':25},'limitations':limitations}
(root/'report.json').write_text(json.dumps(report,indent=2))
e=html.escape
rows=lambda items:''.join('<tr><td>'+e(p)+'</td><td>'+e(r)+'</td><td>Fixed</td></tr>'for p,r in items)
scoreRows=''.join('<tr><td>'+e(x['id']+' '+x['check'])+'</td><td>'+str(x['points'])+'/5</td><td>'+e(x['evidence'])+'</td></tr>'for x in scored)
gallery=[('Contacts at laptop width','chromium-light-contacts-contactId-00000000-0000-4000-8000-000000000002-1440.png'),('Short email window','webkit-email-320x568.png'),('Access panels','webkit-dark-admin-access-1440.png'),('Policy summaries','chromium-light-admin-policy-375.png'),('Month calendar','webkit-light-calendar-month.png'),('Very high zoom reflow','webkit-zoom-4-inbox.png')]
images=''.join('<figure><a href="'+f+'"><img loading="lazy" src="'+f+'" alt="'+e(label)+'"></a><figcaption>'+e(label)+'</figcaption></figure>'for label,f in gallery)
page='''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Team UI repair report — November 28, 2026</title><style>body{font:16px/1.55 system-ui,sans-serif;color:#18303d;background:#f3f6f5;margin:0}main{max-width:1120px;margin:auto;padding:32px 20px}h1{font-size:32px}h2{margin-top:40px}.score{font-size:28px;font-weight:700;color:#116452}.card{padding:20px;background:white;border:1px solid #d5e1df;border-radius:14px;margin:16px 0}table{width:100%;border-collapse:collapse;background:white}td,th{padding:12px;border:1px solid #d5e1df;text-align:left;vertical-align:top}th{background:#e4efeb}a{color:#075d4c}.table-scroll{overflow-x:auto}.gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px}figure{margin:0;background:white;padding:12px;border-radius:12px}img{width:100%;height:230px;object-fit:contain}figcaption{font-weight:600;margin-top:8px}code{overflow-wrap:anywhere}</style><main>
<h1>Team web UI: implemented and checked</h1><p>November 28, 2026 · Local working tree · Synthetic test data</p>
<div class="card"><p class="score">95/100 — A−</p><p>All ten original findings are fixed. The follow-up found and repaired additional problems with long contact data, permissions, error recovery, Safari/WebKit and high zoom.</p><p>The five-point deduction is for existing lint failures in two touched files. TypeScript passes and no new lint findings were identified.</p></div>
<h2>What was repaired</h2><div class="table-scroll"><table><thead><tr><th>Original problem</th><th>Result</th><th>Status</th></tr></thead><tbody>'''+rows(original)+'''</tbody></table></div>
<h2>Problems found during the follow-up</h2><div class="table-scroll"><table><thead><tr><th>Problem</th><th>Repair</th><th>Status</th></tr></thead><tbody>'''+rows(additional)+'''</tbody></table></div>
<h2>Verification</h2><div class="card"><p>29 views across 320, 375, 390, 768, 1024 and 1440 pixel widths, in Chromium and WebKit, with light and dark themes: <strong>696 layout samples</strong>. Final samples have no horizontal page overflow or browser runtime errors.</p><p>Final automated accessibility scans found no violations in the inspected states. Checks also covered all expanded Access panels and Policy editors, dialog keyboard behavior, preserved drafts, empty searches, long records, failed loads, retries, four permission roles and expired sessions.</p><p>Passing regression checks: 48 Inbox component tests; 40 Access/Policy/quote/shell experience tests; 24 repair scenarios across browsers/themes/sizes; 8 navigation tests; the full Inbox, commercial and calling browser suites. Commercial and Calls suites also exercise shared mobile flows.</p><p>Rerun the new regression suite with <code>corepack pnpm test:team-ui-repairs</code>.</p></div>
<h2>Reviewed screenshots</h2><div class="gallery">'''+images+'''</div>
<h2>Score against the checklist frozen before implementation</h2><div class="table-scroll"><table><thead><tr><th>Check</th><th>Score</th><th>Evidence</th></tr></thead><tbody>'''+scoreRows+'''</tbody></table></div>
<h2>Limits and remaining work</h2><ul>'''+''.join('<li>'+e(x)+'</li>'for x in limitations)+'''</ul><p>Detailed evidence: <a href="report.json">machine-readable report</a>, <a href="checklist.json">original checklist</a>, <a href="lint-delta.json">existing lint findings</a>, <a href="role-results.json">role checks</a>, <a href="zoom-results.json">zoom reflow measurements</a>, <a href="state-results.json">special states</a>.</p></main></html>'''
(root/'report.html').write_text(page)
print(root/'report.html')
