import {chromium,webkit} from '@playwright/test';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const dir=process.cwd()+'/output/team-ui-followup-2026-11-28';
const {siteBase}=JSON.parse(await readFile(dir+'/server.json','utf8'));
const browserName=process.env.UI_BROWSER ?? 'chromium', theme=process.env.UI_THEME ?? 'light';
const browser=await (browserName==='webkit'?webkit:chromium).launch();
const ctx=await browser.newContext({viewport:{width:1440,height:900},timezoneId:'America/New_York',serviceWorkers:'block'});
await ctx.addCookies([{name:'myst-team-session',value:'fixture-session-token',url:siteBase,httpOnly:true,sameSite:'Lax'}]);
await ctx.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
await ctx.addInitScript(`window.__name=(target)=>target;localStorage.setItem('team.theme.v1','${theme}')`);
const page=await ctx.newPage();
page.setDefaultTimeout(12000);
const routes=process.argv.slice(2).length?process.argv.slice(2):JSON.parse(await readFile(process.cwd()+'/output/team-ui-audit-2026-11-28'+'/combined-scan-results.json','utf8')).map((x:any)=>x.route);
const results:any[]=process.env.UI_MERGE?JSON.parse(await readFile(dir+'/'+browserName+'-'+theme+'-subviews-results.json','utf8')).filter((r:any)=>!routes.includes(r.route)):[]; let errors:string[]=[];
page.on('pageerror',e=>errors.push(e.message));
for(const route of routes){
  errors=[]; const label=route.replace(/^\/team\//,'').replace(/[^a-z0-9]+/gi,'-');
  console.log('CHECK',route);
  const rec:any={route,label,samples:[]};
  try{
    await page.setViewportSize({width:1440,height:900});
    const res=await page.goto(siteBase+route,{waitUntil:'networkidle',timeout:90000});
    await page.waitForTimeout(500);await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
    rec.status=res?.status();rec.finalUrl=page.url();
    for(const width of [1440,1024,768,390,375,320]){
      await page.setViewportSize({width,height:900});await page.waitForTimeout(100);
      const metrics=await page.evaluate(()=>{
        const visible=(e:Element)=>{const b=e.getBoundingClientRect();return b.width>0&&b.height>0&&getComputedStyle(e).visibility!=='hidden'};
        const all=[...document.querySelectorAll('main *')].filter(visible);
        return {width:innerWidth,docWidth:document.documentElement.scrollWidth,docHeight:document.documentElement.scrollHeight,
          headings:[...document.querySelectorAll('h1,h2,h3')].filter(visible).map(e=>e.textContent?.trim()),
          alerts:[...document.querySelectorAll('[role=alert]')].filter(visible).map(e=>e.textContent?.trim()),
          overflow:all.filter(e=>{const b=e.getBoundingClientRect();return b.right>innerWidth+2||b.left< -2}).slice(0,15).map(e=>({tag:e.tagName,text:e.textContent?.trim().slice(0,90),x:e.getBoundingClientRect().x,w:e.getBoundingClientRect().width})),
          smallText:all.filter(e=>e.childElementCount===0 && e.textContent?.trim() && parseFloat(getComputedStyle(e).fontSize)<11).slice(0,20).map(e=>({text:e.textContent?.slice(0,70),size:getComputedStyle(e).fontSize})),
          unnamedInputs:[...document.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(visible).filter((e:any)=>!e.labels?.length&&!e.getAttribute('aria-label')&&!e.getAttribute('aria-labelledby')).map((e:any)=>({name:e.name,type:e.type,placeholder:e.placeholder})),
          body:document.body.innerText.slice(0,18000)
        };
      });
      if(width===1440||width===375){
        await page.screenshot({path:dir+'/'+browserName+'-'+theme+'-'+label+'-'+width+'.png',fullPage:true});
        await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});
        const axe=await page.evaluate(async()=>{const a=await (window as any).axe.run(document.querySelector('main')??document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}});return a.violations.map((v:any)=>({id:v.id,impact:v.impact,description:v.description,nodes:v.nodes.map((n:any)=>({target:n.target,summary:n.failureSummary,html:n.html})).slice(0,16)}));});
        rec.samples.push({...metrics,axe});
      } else rec.samples.push(metrics);
    }
    rec.errors=[...errors];
    console.log('RESULT',JSON.stringify({route,status:rec.status,errors:rec.errors,alerts:rec.samples[0].alerts,overflow:rec.samples.map((s:any)=>[s.width,s.docWidth]),axe:rec.samples.filter((s:any)=>s.axe).map((s:any)=>[s.width,s.axe.map((v:any)=>[v.id,v.nodes.length])])}));
  }catch(e){rec.failure=String(e);console.log('FAILED',route,String(e))}
  results.push(rec);await writeFile(dir+'/'+browserName+'-'+theme+'-subviews-results.json',JSON.stringify(results,null,2));
}
await browser.close();
