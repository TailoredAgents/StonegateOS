from pathlib import Path
import json,html
p=Path(__file__).parent
read=lambda name:json.loads((p/name).read_text())
scans=[r for name in ['chromium-light','chromium-dark','webkit-light','webkit-dark'] for r in read(name+'-scan-results.json')]
assert len(scans)==116 and all(r.get('status')==200 and not r.get('failure') and not r.get('errors') and len(r['samples'])==6 for r in scans)
assert all(s['docWidth']==s['width'] and not s.get('axe') for r in scans for s in r['samples'])
counts={}
for name,n in [('interactions-results.json',32),('modal-results.json',24),('admin-results.json',52),('zoom-results.json',20),('save-success-results.json',8),('api-permissions-results.json',6),('role-results.json',25),('entry-calendar-results.json',8),('booking-form-results.json',4),('open-forms-results.json',8),('chromium-email-results.json',8),('webkit-email-results.json',8),('chromium-light-subviews-results.json',5)]:
 data=read(name);assert len(data)==n,(name,len(data),n)
 assert not any(x.get('passed') is False or x.get('failure') or x.get('violations') or x.get('errors') for x in data),name
 counts[name]=n
assert '"passed":true,"checks":24' in (p/'repair-test.log').read_text()
for name in ['inbox-workflow','calls-workflow','commercial-workflow']:
 assert '"ok":true' in (p/(name+'.log')).read_text(),name
assert 'error TS' not in (p/'typecheck.log').read_text()
assert not (p/'lint.log').read_text().strip() and not (p/'final-focus-lint.log').read_text().strip()
for r in read('entry-calendar-results.json'):
 if r['label']=='calendar-open-event':assert 'eventId=' in r['url']
original=json.loads((p.parent/'team-ui-reaudit-2026-11-28/findings.json').read_text())['findings']
repairs=[
 'Both editors use the shared drawer and stay inside the screen. Save remains reachable in short windows.',
 'New contacts save without leaving the form. Validation, duplicate, permission and network errors keep all entries available.',
 'Access and Policy show Stay / Discard changes before navigation. Back/Forward and reload protection were verified. Saving one Access form warns if other forms would be discarded.',
 'The drawer moves focus inside, keeps Tab and Shift+Tab inside, closes with Escape and returns focus to its opener. The warning dialog also handles Safari keyboard behavior.',
 'Navigation labels have their own font size and enough width. Calendar, Contacts, Quotes and Expenses remain complete at 320–390px.',
 'Policy starts in All. Search names its category and offers Search all categories without deleting the query.',
 'Unsaved indicators compare current values with saved values. Undoing edits clears the indicator, including permission templates.'
]
findings=[{'id':x['id'],'title':x['title'],'priority':x['priority'],'status':'Fixed and verified','result':repairs[i]} for i,x in enumerate(original)]
findings += [
 {'id':'UI-08','title':'Failed Access saves erased the entered values','priority':'High','status':'Found in follow-up; fixed and verified','result':'Access now uses inline JSON feedback for hydrated forms. Errors preserve all fields; successful saves retain the existing redirect behavior. Native form submissions remain supported.'},
 {'id':'UI-09','title':'Failed Policy saves reset the form and removed its unsaved status','priority':'High','status':'Found in follow-up; fixed and verified','result':'Policy only resets fields after a confirmed new revision or an explicit Revert. Failed server actions retain the values and the unsaved indicator. Saving one policy preserves another policy’s draft.'}
]
categories=[
 {'area':'Completing tasks and protecting entered information','earned':40,'possible':40,'evidence':['interactions-results.json','save-success-results.json','role-results.json','inbox-workflow.log','calls-workflow.log','commercial-workflow.log']},
 {'area':'Layout and readability','earned':25,'possible':25,'evidence':['chromium-light-scan-results.json','chromium-dark-scan-results.json','webkit-light-scan-results.json','webkit-dark-scan-results.json','zoom-results.json','admin-results.json']},
 {'area':'Keyboard use and accessibility','earned':20,'possible':20,'evidence':['modal-results.json','repair-test.log','admin-results.json']},
 {'area':'Error handling and recovery','earned':10,'possible':10,'evidence':['interactions-results.json','api-permissions-results.json','save-success-results.json']},
 {'area':'Clear labels, search, and status messages','earned':5,'possible':5,'evidence':['interactions-results.json','modal-results.json']}
]
limitations=[
 'The score measures the defined local UI checks. It is not a claim that the whole product is bug-free.',
 'Records and backend responses were synthetic, served by isolated local services. No production data or external messages were changed.',
 'Real message delivery, payments and calling providers were not exercised. Missing integration-backed intelligence fixtures were excluded from product findings.',
 'Screen sizes and 200%/400% reflow were simulated in Chromium and WebKit. Physical devices, native browser zoom and a screen-reader listening session were not exercised.',
 'Changes are in the workspace. No deployment or commit was made.'
]
report={'date':'2026-11-28','findings':findings,'newIssuesFound':2,'originalIssuesFixed':7,'remainingReproducibleIssuesInTestedFlows':[],'grade':{'score':100,'letter':'A','scope':'Defined local Team UI checks','categories':categories},'coverage':{'mainViews':29,'mainLayoutSamples':696,'widths':[320,375,390,768,1024,1440],'browsers':['Chromium','WebKit'],'themes':['light','dark'],'additionalCases':counts},'limitations':limitations}
(p/'findings.json').write_text(json.dumps(report,indent=2)+'\n')
esc=html.escape
links=lambda items:' · '.join(f'<a href="{esc(x)}">{esc(x)}</a>' for x in items)
rows=''.join(f'<tr><td>{esc(x["area"])}</td><td>{x["earned"]}/{x["possible"]}</td><td>{links(x["evidence"])}</td></tr>' for x in categories)
cards=''.join(f'<article><p class="tag">{esc(x["id"])} · {esc(x["priority"])} · {esc(x["status"])}</p><h2>{esc(x["title"])}</h2><p>{esc(x["result"])}</p></article>' for x in findings)
shots=[
 ('Before: contact editor cut off','../team-ui-reaudit-2026-11-28/chromium-Edit-contact-1440.png'),
 ('After: contact editor contained','chromium-light-Edit-contact-1440.png'),
 ('New warning, dark theme at 320px','webkit-dark-Unsaved-changes-320.png'),
 ('Complete bottom labels at 320px','chromium-nav-320.png'),
 ('Failed Access save keeps the name','chromium-failed-access-retained.png'),
 ('Failed Policy save keeps the company name','chromium-failed-policy-retained.png')
]
for _,file in shots:assert (p/file).exists(),file
gallery=''.join(f'<figure><a href="{esc(file)}"><img loading="lazy" src="{esc(file)}" alt="{esc(title)}"></a><figcaption>{esc(title)}</figcaption></figure>' for title,file in shots)
page=f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Team UI repairs and follow-up check — November 28, 2026</title><style>
*{{box-sizing:border-box}}body{{margin:0;background:#f4f6f5;color:#152b2a;font:16px/1.6 system-ui,sans-serif}}main{{max-width:1120px;margin:auto;padding:32px 20px 64px}}h1{{font-size:clamp(27px,4vw,40px);line-height:1.15}}h2{{font-size:21px;line-height:1.3}}a{{color:#086758;overflow-wrap:anywhere}}header,article,.panel{{background:white;border:1px solid #d4e1dd;border-radius:16px;padding:24px;margin:16px 0}}.grade{{font-size:34px;font-weight:750;color:#08715d}}.tag{{font-size:13px;font-weight:650;color:#42635b}}table{{width:100%;border-collapse:collapse;font-size:14px}}td,th{{padding:12px;border-bottom:1px solid #d4e1dd;text-align:left;vertical-align:top}}.scroll{{overflow-x:auto}}.gallery{{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}}figure{{margin:0}}img{{max-width:100%;max-height:600px;object-fit:contain;object-position:top;border:1px solid #d4e1dd;border-radius:12px}}figcaption{{font-size:14px;margin:6px 0 20px}}li{{margin:8px 0}}@media(max-width:650px){{.gallery{{grid-template-columns:1fr}}main{{padding:16px}}header,article,.panel{{padding:18px}}}}</style></head><body><main>
<header><p class="tag">STONEGATE · TEAM WEB UI · NOVEMBER 28, 2026</p><h1>Seven repairs completed. Two more problems found and fixed.</h1><p>The original seven findings passed the follow-up checks. Deeper save-error testing found two additional problems that erased Access and Policy inputs; both are now fixed. No unresolved issue was reproduced in the tested flows.</p><p class="grade">A · 100/100</p><p>This is a score for the defined local checks, with the limits below. It is not a production certification.</p></header>
<section class="panel"><h2>What was checked</h2><p>29 main views × 6 widths × 2 themes × 2 browser engines = <strong>696 layout samples</strong>. Final scans had no horizontal page overflow, browser page errors, or automated accessibility violations in the scanned content.</p><p>Additional checks included 32 interaction scenarios, 24 modal keyboard/accessibility cases, 52 expanded admin states, 25 role/session cases, 6 API permission checks, 8 successful-save/compatibility cases, 20 reflow cases, and the contact, quote, booking, calendar and short-window Email forms.</p><p>The existing 24-scenario UI repair suite and the Inbox, Calls and company workflow suites passed. Site type checking and lint on the changed application files passed.</p></section>
{cards}
<section class="panel"><h2>Scorecard</h2><p>Each planned category received credit after its required checks passed. No data-loss or blocked-task deduction remained after repair. Failed exploratory attempts were investigated and retested; the evidence links below point to the final results.</p><div class="scroll"><table><thead><tr><th>Area</th><th>Score</th><th>Evidence</th></tr></thead><tbody>{rows}</tbody></table></div></section>
<section class="panel"><h2>Before and after</h2><div class="gallery">{gallery}</div></section>
<section class="panel"><h2>Verification limits</h2><ul>{''.join('<li>'+esc(x)+'</li>' for x in limitations)}</ul><p>Repeat the durable interaction suite with <code>corepack pnpm test:team-ui-interactions</code>. It starts an isolated local preview, uses synthetic records and closes the preview afterward. The existing UI component suite remains available through <code>corepack pnpm test:team-ui-repairs</code>.</p><p>{links(['findings.json','changed-source-files.json','typecheck.log','lint.log','final-focus-lint.log'])}</p></section>
</main></body></html>'''
(p/'report.html').write_text(page)
print('Report written: 9 fixed findings; 696 main layout samples; grade A (100/100 on defined local checks).')
