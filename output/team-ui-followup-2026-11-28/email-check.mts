import {chromium,webkit} from '@playwright/test';import {readFile,writeFile} from 'node:fs/promises';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),dir=process.cwd()+'/output/team-ui-followup-2026-11-28';
const {siteBase}=JSON.parse(await readFile(dir+'/server.json','utf8'));
const engine=process.env.UI_BROWSER==='webkit'?webkit:chromium;const browser=await engine.launch();const c=await browser.newContext({viewport:{width:1440,height:900},timezoneId:'America/New_York',serviceWorkers:'block'});
await c.addCookies([{name:'myst-team-session',value:'fixture-session-token',url:siteBase}]);
await c.addInitScript('window.__name=t=>t;');await c.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
const p=await c.newPage();p.setDefaultTimeout(8000);const results:any[]=[];
async function go(path:string){await p.goto(siteBase+path,{waitUntil:'networkidle',timeout:90000})}
async function capture(label:string){
 await p.addStyleTag({content:'nextjs-portal{display:none!important}'});
 await p.screenshot({path:dir+'/'+engine.name()+'-'+label+'.png'});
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
 results.push({label,...data});await writeFile(dir+'/'+engine.name()+'-email-results.json',JSON.stringify(results,null,2));console.log(label,JSON.stringify(data).slice(0,1000));
}
await go('/team/inbox?threadId=00000000-0000-4000-8000-000000000101');
for(const size of [{width:1440,height:650},{width:1024,height:600},{width:390,height:664},{width:320,height:568}]){
 await p.setViewportSize(size);await p.waitForTimeout(150);await capture(`email-${size.width}x${size.height}`);
 results.push({label:'email-geometry',...size,send:await p.getByRole('button',{name:'Send',exact:true}).boundingBox(),message:await p.getByRole('textbox',{name:'Message',exact:true}).boundingBox(),thread:await p.locator('#inbox-thread-scroll').boundingBox(),pageHeight:await p.evaluate(()=>document.documentElement.scrollHeight)});
}
await writeFile(dir+'/'+engine.name()+'-email-results.json',JSON.stringify(results,null,2));await browser.close();
