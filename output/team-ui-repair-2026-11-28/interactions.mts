import {chromium} from '@playwright/test';import {readFile,writeFile} from 'node:fs/promises';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),dir=process.cwd()+'/output/team-ui-repair-2026-11-28';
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
 results.push({label,...data});await writeFile(dir+'/interactions.json',JSON.stringify(results,null,2));console.log(label,JSON.stringify(data).slice(0,1000));
}
await go('/team/contacts');await p.setViewportSize({width:1024,height:768});await capture('contacts-overflow-1024');
await p.setViewportSize({width:1440,height:900});
await p.getByRole('button',{name:'Add contact',exact:true}).click();await capture('contact-dialog-open');
await p.keyboard.press('Escape');results.push({label:'contact-dialog-escape',stillVisible:await p.getByRole('heading',{name:'New contact',exact:true}).isVisible()});
await p.keyboard.press('Shift+Tab');await capture('contact-dialog-keyboard-escape');
await go('/team/calendar?cal=2026-11-28');await capture('sidebar-initial');
results.push({label:'sidebar-geometry',data:await p.evaluate(()=>{const nav=document.querySelector('aside[aria-label="Team sidebar"]')!;return {pageHeight:document.documentElement.scrollHeight,sidebarHeight:nav.getBoundingClientRect().height,sidebarPosition:getComputedStyle(nav).position,controls:[...nav.querySelectorAll('button')].filter(e=>/Owner HQ|Policy Center|Collapse|Commissions|Access/.test(e.textContent||'')).map(e=>({text:e.textContent,y:e.getBoundingClientRect().y}))}})});
await p.getByRole('button',{name:'Month',exact:true}).click();await p.waitForTimeout(300);await capture('calendar-month');
await p.getByRole('button',{name:'Day',exact:true}).click();await p.waitForTimeout(300);await capture('calendar-day');
await p.setViewportSize({width:375,height:812});await p.getByRole('button',{name:'Open navigation',exact:true}).click();await capture('mobile-navigation');await p.keyboard.press('Escape');results.push({label:'navigation-escape',open:await p.getByRole('dialog').count()});
await p.setViewportSize({width:1440,height:900});
for(const label of ['Customer details','Create quote','Book','Filters','New message']){
try{await go('/team/inbox?threadId=00000000-0000-4000-8000-000000000100');await p.getByRole('button',{name:label,exact:true}).click();await p.waitForTimeout(700);await capture('inbox-'+label.toLowerCase().replaceAll(' ','-'));await p.keyboard.press('Escape');results.push({label:'inbox-escape-'+label,dialogs:await p.getByRole('dialog').count()});}catch(e){results.push({label,error:String(e)});console.log('ISSUE',label,String(e).slice(0,400))}
}
for(const [label,path] of [['calendar','/team/calendar?cal=2026-11-28'],['contacts','/team/contacts'],['quotes','/team/quotes/create'],['access','/team/admin/access'],['policy','/team/admin/policy'],['expenses','/team/expenses'],['inbox','/team/inbox?threadId=00000000-0000-4000-8000-000000000100']]){
 await p.evaluate(()=>localStorage.setItem('team.theme.v1','dark'));await go(path);await capture(label+'-dark');
}
await writeFile(dir+'/interactions.json',JSON.stringify(results,null,2));await browser.close();
