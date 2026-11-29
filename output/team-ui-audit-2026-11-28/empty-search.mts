import {chromium} from '@playwright/test';import {readFile,writeFile} from 'node:fs/promises';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),dir=process.cwd()+'/output/team-ui-audit-2026-11-28';
const {siteBase}=JSON.parse(await readFile(dir+'/server.json','utf8'));
const browser=await chromium.launch();const c=await browser.newContext({viewport:{width:1440,height:900},timezoneId:'America/New_York',serviceWorkers:'block'});
await c.addCookies([{name:'myst-team-session',value:'fixture-session-token',url:siteBase}]);
await c.addInitScript('window.__name=t=>t;');await c.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
const p=await c.newPage();p.setDefaultTimeout(8000);const results:any[]=[];
async function go(path:string){await p.goto(siteBase+path,{waitUntil:'networkidle',timeout:90000})}
async function capture(label:string){
 await p.screenshot({path:dir+'/'+label+'.png'});
 await p.addScriptTag({path:require.resolve('axe-core/axe.min.js')});
 const data=await p.evaluate(async()=>{
   const axe=await (window as any).axe.run(document.querySelector('main')??document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}});
   return {
     url:location.href,width:innerWidth,scrollWidth:document.documentElement.scrollWidth,
     focus:{tag:document.activeElement?.tagName,text:document.activeElement?.textContent?.slice(0,80)},
     dialogs:document.querySelectorAll('[role=dialog],dialog').length,
     violations:axe.violations.map((v:any)=>({id:v.id,nodes:v.nodes.slice(0,12).map((n:any)=>({html:n.html,summary:n.failureSummary}))}))
   };
 });
 results.push({label,...data});await writeFile(dir+'/empty-search-results.json',JSON.stringify(results,null,2));console.log(label,JSON.stringify(data).slice(0,1000));
}
const file=dir+'/fixtures.json';const f=JSON.parse(await readFile(file,'utf8'));const saved=f['/api/admin/contacts'];
try{
 f['/api/admin/contacts']={contacts:[],pagination:{limit:25,offset:0,total:0,nextOffset:null}};await writeFile(file,JSON.stringify(f,null,2));
 await go('/team/contacts?q=no-such-customer');await capture('contacts-empty-search');results.push({label:'search-empty-text',text:await p.locator('main').innerText()});
}finally{f['/api/admin/contacts']=saved;await writeFile(file,JSON.stringify(f,null,2));}
await p.setViewportSize({width:1024,height:768});await go('/team/contacts?contactId=00000000-0000-4000-8000-000000000002');await capture('contact-detail-overflow-1024');
await writeFile(dir+'/empty-search-results.json',JSON.stringify(results,null,2));await browser.close();
