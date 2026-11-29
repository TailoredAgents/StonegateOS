import {readFile,writeFile} from 'node:fs/promises';
import ts from 'typescript';
import {instantQuoteListResponseSchema} from '../../apps/site/src/app/team/lib/instant-quote-response';
const p='output/team-ui-audit-2026-11-28/fixtures.json';const f=JSON.parse(await readFile(p,'utf8'));const now='2026-11-28T14:00:00.000Z';
function sample(s:any):any{const d=s._def;switch(d.typeName){case 'ZodObject':return Object.fromEntries(Object.entries(d.shape()).map(([k,v])=>[k,sample(v)]));case 'ZodArray':return [];case 'ZodNumber':return 0;case 'ZodString':return now;case 'ZodBoolean':return false;case 'ZodNullable':return null;case 'ZodOptional':return undefined;case 'ZodEnum':return d.values[0];case 'ZodLiteral':return d.value;case 'ZodDefault':return sample(d.innerType);case 'ZodEffects':return sample(d.schema);default:throw Error(d.typeName)}}
f['/api/admin/instant-quotes']=instantQuoteListResponseSchema.parse(sample(instantQuoteListResponseSchema));
const source=ts.createSourceFile('policy.ts',await readFile('apps/api/src/lib/policy.ts','utf8'),ts.ScriptTarget.Latest,true);
for(const statement of source.statements){if(ts.isVariableStatement(statement))for(const decl of statement.declarationList.declarations){if(decl.name.getText(source)==='DEFAULT_SALES_AUTOPILOT_POLICY')f['/api/admin/sales/autopilot']={policy:Function('return ('+decl.initializer!.getText(source)+')')(),metadata:{version:now,concurrencyControl:'if-match',idempotencyReceipts:'durable'}};}}
f['/api/admin/commissions/settings']={ok:true,settings:{key:'default',timezone:'America/New_York',payoutWeekday:5,payoutHour:17,payoutMinute:0,salesRateBps:500,marketingRateBps:500,crewPoolRateBps:2000,marketingMemberId:null,managementReady:false,managementSplits:[]}};
f['/api/admin/appointments/source-summary']={ok:true,rangeDays:7,since:now,through:now,countedStatuses:['confirmed'],excludedAppointmentTypes:[],totalBookedJobs:0,sources:[],facebook:{source:'facebook',label:'Facebook',count:0,estimatedRevenueCents:0},google:{source:'google',label:'Google',count:0,estimatedRevenueCents:0},highlightedJobs:[],recentJobs:[]};
const tf={timezone:'America/New_York',since:now,through:now,generatedAt:now,comparison:{kind:'previous_equal_period',since:now,through:now}};
const base={ok:true,rangeDays:7,since:now,timeframe:tf};
f['/api/admin/web/analytics/summary']={...base,totals:{visits:0,pageViews:0,callClicks:0,bookStep1Views:0,bookStep1Submits:0,bookQuoteSuccess:0,bookBookingSuccess:0,bookedAnyChannel:0,days:7},topPages:[],topSources:[]};
f['/api/admin/web/analytics/funnel']={...base,totals:{step1Views:0,step2Views:0,step1Submits:0,quoteSuccess:0,bookingSuccess:0},byBucket:[]};
f['/api/admin/web/analytics/errors']={...base,items:[]};f['/api/admin/web/analytics/vitals']={...base,items:[]};
f['/api/admin/seo/status']={ok:true,posts:[],status:{now,lastAttemptAt:null,lastResult:null,invokedBy:null,codeVersion:null,disabled:true,openaiConfigured:false,brainModel:null,brainModelUsed:null,voiceModel:null,lastGeneratedAt:null,generatedLast7Days:0,nextGenerationEligibleAt:null,lastPublishedAt:null,publishedLast7Days:0,nextEligibleAt:null}};
await writeFile(p,JSON.stringify(f,null,2));console.log('Fixtures enriched');
