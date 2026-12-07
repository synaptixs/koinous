import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {runInNewContext} from 'node:vm';
import {KnowledgeSetup} from '../src/knowledge-setup.ts';
import {snapshotView,presentationFor,validatePresentation} from '../src/knowledge-view.ts';
import {savedKnowledge,standaloneReport,boundedExport,knowledgeAppendix} from '../src/knowledge-export.ts';
import {knowledgeEvidence} from '../src/knowledge-pack.ts';
import {knowledgeFixture} from './helpers/knowledge-fixture.ts';
import {canonicalJSON,sha256} from '../src/published-pkg.ts';
import {createApplication} from '../src/server.ts';
import {createProtectedApplication} from '../src/secure-server.ts';
import {digest} from '../src/security.ts';
import {Engine} from '../src/engine.ts';
import {SavedSessions} from '../src/saved-sessions.ts';
import type {Session} from '../src/core.ts';
import type {KnowledgeRequest} from '../src/knowledge-client.ts';

const selection={providers:['claude','codex'] as const,models:{claude:'offline-author',codex:'offline-reviewer'}};
function fixture(t:test.TestContext,sourceCount=1,full=false){
 const dir=mkdtempSync(join(tmpdir(),'synqo-u4-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const p=knowledgeFixture().knowledge!;
 p.items[0].text='export const message = "<script>alert(1)</script> café 🐾'+(full?'FULL_CONTEXT_'.repeat(2200):'')+'";\n';
 if(full){p.contractVersion='2.2.0';p.profile='spine-hybrid-full-v1';p.limits.maxPromptChars=8*1024*1024;p.counts.nativeDocuments={returned:0,total:0,truncated:false};}
 p.items[0].textSha256=sha256(p.items[0].text);p.items[0].sourceContentSha256=p.items[0].textSha256;
 const manifest={projectId:p.projectId,scopeHash:p.scopeHash,repository:{repositoryId:'fixture',commitSha:'d'.repeat(40),clean:true},sources:[{sourceId:'source1',kind:'code',path:'src/message.ts',revision:{kind:'git',id:'d'.repeat(40)},contentSha256:p.items[0].sourceContentSha256,language:'typescript',format:'code'}],completeness:'complete',trust:'local-content-pinned'};
 for(let i=1;i<sourceCount;i++)manifest.sources.push({...manifest.sources[0],sourceId:'source'+String(i+1).padStart(64,'0'),path:`src/file${i}.ts`});
 manifest.sources.sort((a,b)=>a.sourceId.localeCompare(b.sourceId));p.selectedSourceIds=manifest.sources.map(s=>s.sourceId);
 p.manifestSha256=sha256(canonicalJSON(manifest));p.snapshotId='ukg:'+p.manifestSha256;
 const seal=()=>{const {packSha256:_,...unsigned}=p;p.packSha256=sha256(canonicalJSON(unsigned));return knowledgeEvidence(p);};
 const result={kind:'snapshot',manifest,manifestSha256:p.manifestSha256,snapshotId:p.snapshotId};
 const snapshot=snapshotView(result),request={version:1 as const,snapshotId:snapshot.snapshotId,sourceIds:snapshot.sources.map(s=>s.sourceId),query:'cacheKey',purpose:'enhancement',topK:8,...(full?{evidenceMode:'full' as const}:{})};
 const entry={projectId:p.projectId,snapshotId:p.snapshotId,scopeHash:p.scopeHash,manifestSha256:p.manifestSha256,directory:'/private/operator/snapshot',packs:[]};
 const registry=join(dir,'registry.json');writeFileSync(registry,JSON.stringify({version:1,snapshots:[entry]}));
 let time=1000,reads=0;const requests:KnowledgeRequest[][]=[];
 const worker=async(_env:NodeJS.ProcessEnv,rs:KnowledgeRequest[],signal?:AbortSignal)=>{signal?.throwIfAborted();requests.push(rs);return rs.map(r=>{
  if(r.method==='knowledge.describe')return {available:true,readOnly:true,modelPolicy:'none',profile:'spine-hybrid-v1'};
  if(r.method==='knowledge.snapshot')return result;
  reads++;const pack=structuredClone(p);pack.contractVersion=r.params.contractVersion as typeof p.contractVersion;pack.profile=r.params.profile as typeof p.profile;pack.query=r.params.query as string;pack.purpose=r.params.purpose as string;pack.limits=r.params.limits as typeof p.limits;
  const {packSha256:_,...unsigned}=pack;pack.packSha256=sha256(canonicalJSON(unsigned));
  return {kind:'evidence',modelsCalled:0,diagnostics:{guard:{pinVerified:true,modelCallsAllowed:false,blockedAttempts:[]}},pack};
 });};
 seal();
 const env={SYNQO_KNOWLEDGE_PYTHON:'/operator/python',SYNQO_KNOWLEDGE_REGISTRY:registry},setup=new KnowledgeSetup(env,worker,()=>time);
 return {dir,p,manifest,snapshot,request,result,seal,setup,env,worker,requests,get reads(){return reads;},advance(){time+=300001;}};
}
function adapters(s:Session){return selection.providers.map(id=>({id,async run(_prompt:string,round:number){
 const knowledge={snapshotId:s.evidence!.snapshotId,packSha256:s.evidence!.hash};
 const draft={version:2,knowledge,evidenceRequests:[],recommendation:'Test the inputs.',rationale:'An explicit bounded proposal.',claims:[{id:'c1',kind:'fact',text:'Source contains a message.',evidenceIds:['e1']}],risks:['Coverage is partial.'],nextSteps:['Verify independently.']};
 return {text:JSON.stringify(round===2?{version:2,knowledge,evidenceRequests:['Provide a failing reproducer.'],summary:'No material findings.',findings:[]}:draft)};
 }}));}
async function call(app:ReturnType<typeof createApplication>,url:string,method='GET',data?:unknown){
 const req=Object.assign(Readable.from(data===undefined?[]:[JSON.stringify(data)]),{url,method,headers:{}});
 const res=Object.assign(new EventEmitter(),{status:0,text:'',headers:{} as Record<string,string>,writableEnded:false,writeHead(code:number,headers:Record<string,string>){this.status=code;this.headers=headers;return this;},end(text=''){this.text+=text;this.writableEnded=true;}});
 await app.handler(req as unknown as IncomingMessage,res as unknown as ServerResponse);return res;
}
test('catalog exposes manifest facts, preview retrieves once and Start consumes the exact immutable pack',async t=>{
 const f=fixture(t),app=createApplication({outputDir:f.dir,mode:'mock',knowledgeSetup:f.setup,adapterFactory:(_m,_p,_models)=>selection.providers.map(id=>({id,async run(prompt,round){const projection=JSON.parse(JSON.parse(prompt.split('TASK DATA:\n')[1].split('\n')[0]).evidence);return adapters({evidence:{snapshotId:projection.snapshotId,hash:projection.packSha256}} as Session).find(a=>a.id===id)!.run(prompt,round);}}))});
 t.after(()=>app.shutdown());
 const catalog=await call(app,'/api/knowledge');assert.equal(catalog.status,200);assert.ok(!catalog.text.includes('/operator/'));assert.deepEqual(JSON.parse(catalog.text).snapshots[0],f.snapshot);
 const pre=await call(app,'/api/knowledge/preview','POST',f.request);assert.equal(pre.status,200);const preview=JSON.parse(pre.text);assert.equal(f.reads,1);
 const start=await call(app,'/api/sessions','POST',{prompt:'Review message policy',selection,workflowMode:'targeted',author:'claude',grounding:'configured',knowledgePreview:{version:1,handle:preview.handle,request:f.request}});assert.equal(start.status,201,start.text);
 const id=JSON.parse(start.text).id,s=app.engine.sessions.get(id)!;if(!['completed','partial','failed','cancelled'].includes(s.status))await new Promise<void>(resolve=>app.engine.on(id,event=>{if(event.type==='session.finished')resolve();}));assert.equal(s.calls,2);assert.equal(s.status,'completed');assert.equal(f.reads,1);assert.equal(s.evidence!.hash,preview.evidence.hash);assert.deepEqual(s.knowledgePresentation,preview.presentation);
 const saved=new SavedSessions(f.dir).load(id)!;assert.ok(saved);assert.deepEqual(savedKnowledge(saved),savedKnowledge(s));
 assert.equal(f.requests.flat().filter(r=>r.method==='knowledge.retrieve').length,1);
 const replay=await call(app,'/api/sessions','POST',{prompt:'Replay',selection,workflowMode:'targeted',grounding:'configured',knowledgePreview:{version:1,handle:preview.handle,request:f.request}});assert.equal(replay.status,400);
});
test('larger valid source sets preview and start within bounded knowledge request limits',async t=>{
 const f=fixture(t,500),app=createApplication({outputDir:f.dir,mode:'mock',knowledgeSetup:f.setup});t.after(()=>app.shutdown());
 assert.ok(JSON.stringify(f.request).length>16000);
 const pre=await call(app,'/api/knowledge/preview','POST',f.request);assert.equal(pre.status,200,pre.text);
 const preview=JSON.parse(pre.text),start={prompt:'Review scope',selection,grounding:'configured',knowledgePreview:{version:1,handle:preview.handle,request:f.request}};
 const oversized=await call(app,'/api/sessions','POST',{...start,context:'x'.repeat(16000)});assert.equal(oversized.status,400);assert.match(oversized.text,/Request body too large/);
 const normalOversized=await call(app,'/api/sessions','POST',{prompt:'x'.repeat(16001),selection});assert.equal(normalOversized.status,400);
 const huge=await call(app,'/api/knowledge/preview','POST',{...f.request,query:'x'.repeat(330000)});assert.equal(huge.status,400);
 const started=await call(app,'/api/sessions','POST',start);assert.equal(started.status,201,started.text);
 assert.equal(app.engine.sessions.get(JSON.parse(started.text).id)!.evidence!.hash,preview.evidence.hash);await app.shutdown();
});
test('preview handles reject replay, altered requests, expiration, discard and excess retention',async t=>{
 const f=fixture(t);let p=await f.setup.preview(f.request);
 const prepared=f.setup.consume({version:1,handle:p.handle,request:f.request});assert.equal(prepared.evidence.hash,p.evidence.hash);
 assert.throws(()=>f.setup.consume({version:1,handle:p.handle,request:f.request}));
 p=await f.setup.preview(f.request);assert.throws(()=>f.setup.consume({version:1,handle:p.handle,request:{...f.request,query:'changed'}}));assert.throws(()=>f.setup.consume({version:1,handle:p.handle,request:f.request}));
 p=await f.setup.preview(f.request);f.advance();assert.throws(()=>f.setup.consume({version:1,handle:p.handle,request:f.request}));
 p=await f.setup.preview(f.request);f.setup.discard(p.handle);assert.throws(()=>f.setup.consume({version:1,handle:p.handle,request:f.request}));
 for(let i=0;i<8;i++)await f.setup.preview(f.request);await assert.rejects(f.setup.preview(f.request));f.advance();await f.setup.preview(f.request);
});
test('invalid scope and unsupported subsets fail before retrieval; cancellation and shutdown retain no handle',async t=>{
 const f=fixture(t);
 for(const bad of [{...f.request,sourceIds:[]},{...f.request,sourceIds:['../other']},{...f.request,snapshotId:'other'},{...f.request,topK:21},{...f.request,query:''},{...f.request,command:'sh'}])await assert.rejects(f.setup.preview(bad));assert.equal(f.reads,0);
 const cancelled=new AbortController();cancelled.abort();await assert.rejects(f.setup.preview(f.request,cancelled.signal));assert.equal(f.reads,0);
 const p=await f.setup.preview(f.request);f.setup.clear();assert.throws(()=>f.setup.consume({version:1,handle:p.handle,request:f.request}));await assert.rejects(f.setup.preview(f.request));
});
test('preview refuses worker drift, ineligible evidence and guard failures without a retained handle',async t=>{
 const f=fixture(t);
 for(const edit of [(r:any)=>{r.pack.query='different';},(r:any)=>{r.modelsCalled=1;},(r:any)=>{r.pack.items=[];},(r:any)=>{r.diagnostics.guard.pinVerified=false;}]){
  const setup=new KnowledgeSetup(f.env,async(e,rs,signal)=>{const result=await f.worker(e,rs,signal);if(rs[0].method==='knowledge.retrieve')edit(result[0]);return result;});
  await assert.rejects(setup.preview(f.request));
 }
});
test('cancelling an in-flight preview prevents retention and overlapping preview work is refused',async t=>{
 const f=fixture(t);let release:()=>void=()=>{},entered:()=>void=()=>{},delay=true;
 const retrieving=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
 const setup=new KnowledgeSetup(f.env,async(env,rs,signal)=>{if(delay&&rs[0].method==='knowledge.retrieve'){entered();await gate;}return f.worker(env,rs,signal);});
 const abort=new AbortController(),pending=setup.preview(f.request,abort.signal);await retrieving;
 await assert.rejects(setup.preview(f.request));abort.abort();release();await assert.rejects(pending);
 delay=false;const fresh=await setup.preview(f.request);assert.equal(setup.consume({version:1,handle:fresh.handle,request:f.request}).evidence.hash,fresh.evidence.hash);assert.equal(f.reads,1);
});
test('idea-only and saved API reads never consult missing knowledge runtime; errors are sanitized',async t=>{
 const f=fixture(t),setup=new KnowledgeSetup({SYNQO_KNOWLEDGE_PYTHON:'/secret/python',SYNQO_KNOWLEDGE_REGISTRY:'/secret/registry'}),app=createApplication({mode:'mock',outputDir:f.dir,knowledgeSetup:setup});t.after(()=>app.shutdown());
 assert.equal((await call(app,'/api/health')).status,200);
 assert.equal((await call(app,'/api/sessions')).status,200);
 const bad=await call(app,'/api/knowledge');assert.equal(bad.status,400);assert.ok(!bad.text.includes('/secret/'));
 const origin=Object.assign(Readable.from(['{}']),{url:'/api/knowledge/preview',method:'POST',headers:{origin:'https://untrusted.invalid'}});let status=0;
 await app.handler(origin as unknown as IncomingMessage,{writeHead(code:number){status=code;return this;},end(){}} as unknown as ServerResponse);assert.equal(status,403);
 const rebound=Object.assign(Readable.from([]),{url:'/api/knowledge',method:'GET',headers:{host:'untrusted.invalid:3030'}});
 await app.handler(rebound as unknown as IncomingMessage,{writeHead(code:number){status=code;return this;},end(){}} as unknown as ServerResponse);assert.equal(status,403);
});
test('new provenance validates source and pack bindings on offline reopen, and original report stays byte-identical',async t=>{
 const f=fixture(t),p=await f.setup.preview(f.request),engine=new Engine(s=>adapters(s),f.dir,undefined,async()=>{throw Error('No retrieval permitted');});
 const s=engine.create('Review message',3,selection,{workflowMode:'targeted',grounding:'configured',preparedKnowledge:{evidence:p.evidence,presentation:p.presentation}});await engine.run(s);assert.equal(s.calls,2);
 const original=readFileSync(join(f.dir,s.id,'report.md'),'utf8'),restored=new SavedSessions(f.dir).load(s.id)!;assert.equal(restored.report,original);
 const changed=structuredClone(p.presentation);changed.snapshot.sources[0].contentSha256='e'.repeat(64);assert.throws(()=>validatePresentation(changed,p.evidence));
 const eventsFile=join(f.dir,s.id,'events.jsonl'),raw=readFileSync(eventsFile,'utf8'),events=raw.trim().split('\n').map(s=>JSON.parse(s));events.find(e=>e.type==='knowledge.presentation').presentation.snapshot.sources[0].path='forged.ts';writeFileSync(eventsFile,events.map(e=>JSON.stringify(e)).join('\n')+'\n');assert.equal(new SavedSessions(f.dir).load(s.id),undefined);
});
for(const workflowMode of ['targeted','discussion'] as const)test(`pre-dispatch cancelled ${workflowMode} retains the preview pack for offline reopen`,async t=>{
 const f=fixture(t),preview=await f.setup.preview(f.request),engine=new Engine(s=>adapters(s),f.dir,undefined,async()=>{throw Error('Unexpected retrieval');});
 const s=engine.create('Cancel before dispatch',3,selection,{workflowMode,grounding:'configured',preparedKnowledge:{evidence:preview.evidence,presentation:preview.presentation}});
 engine.cancel(s);await engine.run(s);assert.equal(s.status,'cancelled');assert.equal(s.calls,0);
 const restored=new SavedSessions(f.dir).load(s.id);assert.ok(restored);assert.deepEqual(savedKnowledge(restored),savedKnowledge(s));assert.equal(s.events.filter(e=>e.type==='evidence.snapshot').length,1);
});
test('a preview-backed full discussion uses one pack across all rounds without a grounder',async t=>{
 const f=fixture(t),preview=await f.setup.preview(f.request),seen:string[]=[];
 const engine=new Engine(s=>selection.providers.map(id=>({id,async run(prompt){seen.push(s.evidence!.hash);assert.ok(prompt.includes(s.evidence!.hash));return {text:'Offline prose; structured final coverage is unassessed.'};}})),f.dir,undefined,async()=>{throw Error('Unexpected retrieval');});
 const s=engine.create('Full discussion',3,selection,{grounding:'configured',preparedKnowledge:{evidence:preview.evidence,presentation:preview.presentation}});await engine.run(s);
 assert.equal(s.calls,6);assert.equal(new Set(seen).size,1);assert.equal(seen[0],preview.evidence.hash);assert.equal(s.events.filter(e=>e.type==='evidence.snapshot').length,1);
 const restored=new SavedSessions(f.dir).load(s.id)!;assert.ok(restored);assert.deepEqual(savedKnowledge(restored),savedKnowledge(s));
});
test('preview-backed material findings trigger exactly one revision and retain citation availability status',async t=>{
 const f=fixture(t),preview=await f.setup.preview(f.request),seen:string[]=[];
 const engine=new Engine(s=>selection.providers.map(id=>({id,async run(prompt,round){
  seen.push(s.evidence!.hash);const draft=JSON.parse((await adapters(s)[0].run(prompt,1)).text);
  const finding={id:'f1',claimId:'recommendation',severity:'material',category:'correctness',evidenceIds:['e1'],failureScenario:'Input identity changes.',consequence:'Stale decision.',correction:'Compare exact inputs.',acceptanceTest:'Change an input and compare.'};
  return {text:JSON.stringify(round===1?draft:round===2?{version:2,knowledge:draft.knowledge,evidenceRequests:[],summary:'Material finding.',findings:[finding]}:{draft:{...draft,recommendation:'Compare the complete exact inputs.'},responses:[{findingId:'f1',decision:'addressed',reason:'Input identity matters.',change:'Compare complete inputs.'}]})};
 }})),f.dir,undefined,async()=>{throw Error('Unexpected retrieval');});
 const s=engine.create('Material review',3,selection,{workflowMode:'targeted',grounding:'configured',preparedKnowledge:{evidence:preview.evidence,presentation:preview.presentation}});await engine.run(s);
 assert.equal(s.status,'completed');assert.equal(s.calls,3);assert.equal(new Set(seen).size,1);assert.equal(s.targeted!.grounding!.findings[0].status,'reference-valid-unverified');
 assert.deepEqual(new SavedSessions(f.dir).load(s.id)?.targeted,s.targeted);
});
test('Markdown, JSON and offline HTML preserve exact Unicode excerpts, local anchors, provenance and historical absence',async t=>{
 const f=fixture(t),p=await f.setup.preview(f.request),engine=new Engine(s=>adapters(s),f.dir);
 const s=engine.create('Review message',3,selection,{workflowMode:'targeted',grounding:'configured',preparedKnowledge:{evidence:p.evidence,presentation:p.presentation}});await engine.run(s);
 const app=createApplication({mode:'real',outputDir:f.dir,adapterFactory:()=>{throw Error('No provider permitted');}});t.after(()=>app.shutdown());
 const json=await call(app,`/api/sessions/${s.id}/report?format=json`),md=await call(app,`/api/sessions/${s.id}/report`),html=await call(app,`/api/sessions/${s.id}/report?format=html`);
 for(const r of [json,md,html])assert.equal(r.status,200,r.text);
 const exported=JSON.parse(json.text);assert.equal(exported.evidence.knowledge.items[0].text,f.p.items[0].text);assert.deepEqual(exported.knowledgeView.presentation,p.presentation);
 assert.match(md.text,/Saved knowledge and citation index/);assert.ok(md.text.includes(f.p.packSha256));assert.ok(md.text.includes('café 🐾'));
 assert.match(html.text,/href="#evidence-0"/);assert.match(html.text,/id="evidence-0"/);assert.ok(html.text.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));assert.ok(!/<script|<link|<img|src=|href="https?:/i.test(html.text));assert.match(html.text,/src\/message.ts/);
 const wrong=structuredClone(s.targeted!);wrong.draft!.knowledge!.snapshotId='ukg:'+'f'.repeat(64);const mismatched=standaloneReport({...s,targeted:wrong},s.report!);assert.match(mismatched,/<strong>draft c1<\/strong>[^<]*e1 \(unavailable\)/);
 const original=await call(app,`/api/sessions/${s.id}/report?format=original`);assert.equal(original.text,readFileSync(join(f.dir,s.id,'report.md'),'utf8'));
 const legacy={...s,knowledgePresentation:undefined};assert.equal(savedKnowledge(legacy)!.presentation,null);assert.match(standaloneReport(legacy,legacy.report!),/not recorded/);
 assert.throws(()=>boundedExport('x'.repeat(4*1024*1024+1)),/no excerpts were omitted/);
});

class Element {
 children:Element[]=[];value='';hidden=false;disabled=false;className='';type='';open=false;ownText='';attributes:Record<string,string>={};focused=false;onclose?:()=>void;
 onclick?:()=>any;onchange?:()=>any;oninput?:()=>any;onkeydown?:(event:any)=>any;tabIndex=0;id='';
 tagName:string;constructor(tagName=''){this.tagName=tagName;}
 get textContent():string{return this.ownText+this.children.map(c=>c.textContent).join('');}
 set textContent(v:string){this.ownText=v;this.children=[];}
 append(...n:Element[]){this.children.push(...n);}replaceChildren(...n:Element[]){this.children=n;this.ownText='';}
 setAttribute(k:string,v:string){this.attributes[k]=v;}showModal(){this.open=true;}close(){this.open=false;this.onclose?.();}focus(){this.focused=true;}
}
function ui(fetcher:(url:string,options?:any)=>Promise<any>){
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8'),elements=Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],new Element()]));
 Object.assign(elements.knowledgeMode,{value:'off'});elements.knowledgeDetail.value='compact';elements.knowledgeTopK.value='8';elements.knowledgePurpose.value='idea';elements.researchMode.value='none';elements.question.value='Idea';
 const context:any={document:{getElementById:(id:string)=>elements[id]||Object.values(elements).flatMap(root=>descendants(root)).find(node=>node.id===id),createElement:(tag:string)=>new Element(tag)},fetch:fetcher,AbortController,Date,JSON};
 runInNewContext(readFileSync(new URL('../public/knowledge-ui.js',import.meta.url),'utf8'),context);return {elements,api:context.synqoKnowledge};
}
test('knowledge UI stays off without requests, invalidates previews and navigates exact saved excerpts with focus return',async t=>{
 const f=fixture(t),preview=await f.setup.preview(f.request),requests:string[]=[];
 const u=ui(async(url,options)=>{requests.push(url);if(url==='/api/knowledge')return {ok:true,json:async()=>({snapshots:[f.snapshot]})};if(url.endsWith('/preview'))return {ok:true,json:async()=>({...preview,expiresAt:Date.now()+300000,request:JSON.parse(options.body)})};return {ok:true,json:async()=>({ok:true})};});
 assert.deepEqual(requests,[]);assert.equal(u.api.error(),'');const e=u.elements;e.knowledgeMode.value='on';e.knowledgeMode.onchange!();assert.equal(e.knowledgeQuery.value,'Idea');assert.match(u.api.error(),/Preview/);
 await e.loadKnowledge.onclick!();e.knowledgeSnapshot.value=f.snapshot.snapshotId;e.knowledgeSnapshot.onchange!();assert.match(e.knowledgeScope.textContent,/complete registered source set/);
 e.knowledgeQuery.value='cacheKey';e.knowledgePurpose.value='enhancement';await e.previewKnowledge.onclick!();assert.equal(u.api.error(),'');assert.match(e.knowledgePreview.textContent,/total matches unknown/);
 assert.equal(u.api.selection().handle,preview.handle);await u.api.failedStart(preview.handle);assert.equal(requests.at(-1),'/api/knowledge/discard');e.knowledgeQuery.value='different';e.knowledgeQuery.oninput!();assert.match(u.api.error(),/Preview/);assert.throws(()=>u.api.selection());
 u.api.showEvidence({version:1,evidence:preview.evidence,presentation:preview.presentation});const list=e.knowledgeEvidence.children.at(-1)!;const button=list.children[0];button.onclick!();assert.equal(e.citationDialog.open,true);assert.ok(e.citationBody.textContent.includes(f.p.items[0].text));assert.match(e.citationBody.textContent,/src\/message.ts/);e.closeCitation.onclick!();assert.equal(button.focused,true);
 const root=new Element();u.api.assessment(root,{version:2,draft:{knowledge:{snapshotId:'wrong',packSha256:'wrong'},claims:[{id:'c1',kind:'fact',text:'Check',evidenceIds:['e1']}]},grounding:{evidenceRequests:['Need a reproducer.']}});assert.match(root.textContent,/saved excerpt unavailable/);assert.match(root.textContent,/Need a reproducer/);
});

test('tenant routes deny workstation knowledge catalog and previews before reading local registry',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'synqo-u4-protected-')),token='offline-test-token-'+ 'a'.repeat(40);
 const app=createProtectedApplication({root:dir,mode:'mock',principals:[{subject:'offline',tenant:'fixture',tokenSha256:digest(token)}]});t.after(async()=>{await app.shutdown();rmSync(dir,{recursive:true,force:true});});
 for(const [url,method] of [['/api/knowledge','GET'],['/api/knowledge/preview','POST'],['/api/knowledge/discard','POST'],['/api/knowledge/inspect','POST'],['/api/knowledge/register','POST'],['/api/knowledge/build','POST'],['/api/knowledge/collections','POST'],['/api/knowledge/collections/00000000-0000-0000-0000-000000000000','GET'],['/api/knowledge/collections/00000000-0000-0000-0000-000000000000/export','GET']]){
  const req=Object.assign(Readable.from(method==='POST'?['{}']:[]),{url,method,headers:{host:'127.0.0.1:3031',authorization:'Bearer '+token}});let status=0,text='';
  await app.handler(req as unknown as IncomingMessage,{writeHead(code:number){status=code;return this;},end(value=''){text+=value;}} as unknown as ServerResponse);
  assert.equal(status,403);assert.match(text,/tenant_knowledge_isolation_pending/);assert.ok(!text.includes('/operator/'));
 }
});

test('installed pinned worker lists manifest sources and previews exact code/doc evidence through the U4 bridge',{skip:!process.env.SYNQO_KNOWLEDGE_TEST_PYTHON},async t=>{
 const py=process.env.SYNQO_KNOWLEDGE_TEST_PYTHON!,dir=mkdtempSync(join(tmpdir(),'synqo-u4-installed-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const repo=join(dir,'repo'),snapshot=join(dir,'snapshot');mkdirSync(join(repo,'src'),{recursive:true});
 writeFileSync(join(repo,'src/cache.ts'),'export function cacheKey(input: string) { return input; }\n');writeFileSync(join(repo,'GUIDE.md'),'# Cache policy\n\nUse `cacheKey` for immutable inputs.\n');
 const git=(args:string[])=>execFileSync('git',['-c','core.hooksPath=/dev/null',...args],{cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 git(['init']);git(['add','.']);git(['-c','user.name=Offline Fixture','-c','user.email=fixture@example.invalid','commit','-m','fixture']);
 const entry=JSON.parse(execFileSync(py,['-I','-B',resolve('scripts/knowledge/main.py'),'build','--repo',repo,'--commit',git(['rev-parse','HEAD']),'--output',snapshot,'--project','fixture','--repository','fixture','--doc','GUIDE.md'],{encoding:'utf8',env:{PATH:process.env.PATH,SPINE_EMBED_MODEL:'none'}}));delete entry.report;
 const registry=join(dir,'registry.json');writeFileSync(registry,JSON.stringify({version:1,snapshots:[entry]}));
 const setup=new KnowledgeSetup({SYNQO_KNOWLEDGE_PYTHON:py,SYNQO_KNOWLEDGE_REGISTRY:registry});
 const catalog=await setup.catalog();assert.equal(catalog.length,1);assert.equal(catalog[0].repository.commitSha,git(['rev-parse','HEAD']));assert.equal(catalog[0].sources.length,2);
 const request={version:1,snapshotId:catalog[0].snapshotId,sourceIds:catalog[0].sources.map(s=>s.sourceId),query:'cacheKey',purpose:'enhancement',topK:8};
 const preview=await setup.preview(request);assert.ok(preview.evidence.knowledge!.items.some(i=>i.entityKind==='code'));assert.ok(preview.evidence.knowledge!.items.some(i=>i.entityKind==='document'));
 assert.deepEqual(validatePresentation(preview.presentation,preview.evidence),preview.presentation);assert.equal(setup.consume({version:1,handle:preview.handle,request}).evidence.hash,preview.evidence.hash);
 setup.clear();
});

test('archived 3.74.1 knowledge reopens and exports after the runtime upgrade without accepting arbitrary backends',async t=>{
 const f=fixture(t);f.p.backend=JSON.parse(readFileSync(new URL('./fixtures/ukg/manifest.json',import.meta.url),'utf8')).backend;const evidence=f.seal();
 const engine=new Engine(()=>adapters(s),f.dir,undefined,async()=>evidence);
 const s=engine.create('Review archived evidence',3,{providers:[...selection.providers],models:selection.models},{workflowMode:'targeted',author:'claude',grounding:'configured'});
 await engine.run(s);assert.equal(s.status,'completed');const saved=new SavedSessions(f.dir).load(s.id)!;assert.ok(saved);
 assert.equal(saved.evidence!.knowledge!.backend.version,'3.74.1');assert.equal(saved.evidence!.hash,evidence.hash);
 assert.ok(standaloneReport(saved,saved.report!).includes('3.74.1'));assert.deepEqual(savedKnowledge(saved)!.evidence,evidence);
 for(const edit of [(p:any)=>{p.backend.version='3.75.0';},(p:any)=>{p.backend.knowledgeFingerprint='f'.repeat(64);}]){
  const bad=structuredClone(f.p);edit(bad);const {packSha256:_,...unsigned}=bad;bad.packSha256=sha256(canonicalJSON(unsigned));assert.throws(()=>knowledgeEvidence(bad));
 }
});

test('knowledge UI registers an existing graph and inspects/builds an exact repository scope without starting inference',async t=>{
 const f=fixture(t),requests:Array<{url:string;body:any}>=[];
 const u=ui(async(url,options)=>{const body=JSON.parse(options?.body||'null');requests.push({url,body});return {ok:true,json:async()=>url==='/api/knowledge'?{snapshots:[]}:url.endsWith('/inspect')?{version:1,commitSha:'c'.repeat(40),codeTotal:1,documentTotal:1,codePaths:['src/message.ts'],documentPaths:['README.md'],defaultCodePaths:['src/message.ts'],defaultDocumentPaths:['README.md'],truncated:false}:{version:1,added:true,snapshotId:f.snapshot.snapshotId,snapshots:[f.snapshot]}};});
 const e=u.elements;e.knowledgeMode.value='on';e.knowledgeMode.onchange!();await e.loadKnowledge.onclick!();assert.match(e.knowledgeStatus.textContent,/No graphs/);
 e.knowledgeDirectory.value='/snapshot one';await e.registerKnowledge.onclick!();assert.deepEqual(requests.at(-1),{url:'/api/knowledge/register',body:{version:1,directory:'/snapshot one'}});assert.equal(e.knowledgeSnapshot.value,f.snapshot.snapshotId);assert.match(e.knowledgeSnapshot.textContent,/fixture \/ fixture/);assert.match(u.api.error(),/Preview/);
 e.knowledgeAction.value='build';e.knowledgeAction.onchange!();assert.equal(e.knowledgeBuild.hidden,false);e.knowledgeRepositoryPath.value='/repo two';e.knowledgeRepositoryPath.oninput!();assert.equal(e.knowledgeCommit.value,'HEAD');
 await e.inspectKnowledge.onclick!();assert.equal(e.knowledgeCommit.value,'c'.repeat(40));assert.equal(e.knowledgeCodePaths.value,'src/message.ts');assert.equal(e.knowledgeDocuments.value,'README.md');assert.match(e.knowledgeInventory.textContent,/README.md/);
 e.knowledgeProjectId.value='billing';e.knowledgeRepositoryId.value='service';await e.buildKnowledge.onclick!();assert.deepEqual(requests.at(-1),{url:'/api/knowledge/build',body:{version:1,repositoryPath:'/repo two',commitSha:'c'.repeat(40),projectId:'billing',repositoryId:'service',codePaths:['src/message.ts'],documents:['README.md']}});
 assert.ok(requests.every(r=>!r.url.startsWith('/api/sessions')));assert.match(e.knowledgeStatus.textContent,/registered/);
});
test('cancelling a registration request ignores late success and requires reloading the catalog',async t=>{
 const f=fixture(t);let finish!:(v:any)=>void;const waiting=new Promise<any>(resolve=>{finish=resolve;});
 const u=ui(async()=>waiting),e=u.elements;e.knowledgeMode.value='on';e.knowledgeMode.onchange!();e.knowledgeDirectory.value='/snapshot';
 const request=e.registerKnowledge.onclick!();e.cancelKnowledge.onclick!();finish({ok:true,json:async()=>({added:true,snapshotId:f.snapshot.snapshotId,snapshots:[f.snapshot]})});await request;
 assert.equal(e.knowledgeSnapshot.value,'');assert.match(e.knowledgeStatus.textContent,/Reload registered snapshots/);assert.match(u.api.error(),/Preview/);
});

test('existing Spine folder registration displays the generation commit and stale status without starting a discussion',async t=>{
 const f=fixture(t),requests:string[]=[];
 const u=ui(async(url)=>{requests.push(url);return {ok:true,json:async()=>({added:true,snapshotId:f.snapshot.snapshotId,snapshots:[f.snapshot],import:{documents:92,generatedBySpine:'3.75.0',sourceCommit:'a'.repeat(40),staleAgainstHead:true}})};});
 const e=u.elements;e.knowledgeMode.value='on';e.knowledgeMode.onchange!();e.knowledgeDirectory.value='/source/episteme';await e.registerKnowledge.onclick!();
 assert.match(e.knowledgeStatus.textContent,/92 existing Spine pages/);assert.match(e.knowledgeStatus.textContent,/3\.75\.0/);assert.ok(e.knowledgeStatus.textContent.includes('a'.repeat(40)));assert.match(e.knowledgeStatus.textContent,/predates.*HEAD/);assert.deepEqual(requests,['/api/knowledge/register']);assert.match(u.api.error(),/Preview/);
});

for(const complete of [false,true,'semantic'] as const)test((complete==='semantic'?'semantic ranking':complete?'complete ranking':'full evidence')+' exceeds legacy excerpt and prompt limits, reaches fake collaborators intact and replays offline',async t=>{
 const f=fixture(t,1,true),p=await f.setup.preview(f.request);assert.equal(p.evidence.knowledge!.profile,'spine-hybrid-full-v1');assert.ok(p.evidence.knowledge!.items[0].text.length>12000);
 if(complete){const pack=structuredClone(p.evidence.knowledge!);pack.contractVersion='2.3.0';pack.profile='spine-hybrid-all-v1';pack.counts.total=pack.counts.nativeReturned;pack.counts.truncated=false;pack.counts.limitReached=false;pack.coverage.rankingComplete=true;if(complete==='semantic'){pack.contractVersion='2.4.0';pack.profile='spine-hybrid-semantic-v1';pack.semantic='BAAI/bge-small-en-v1.5@5c38ec7c';pack.embedding=JSON.parse(readFileSync(new URL('../knowledge/semantic-runtime.json',import.meta.url),'utf8'));pack.legsUsed=['name','content','meaning','graph'];}pack.origin.forEach(o=>{o.tool='spine.hybrid.all';});const {packSha256:_,...unsigned}=pack;pack.packSha256=sha256(canonicalJSON(unsigned));p.evidence=knowledgeEvidence(pack);p.presentation=presentationFor(p.presentation.snapshot,p.evidence);}
 const received:string[]=[];const engine=new Engine(s=>adapters(s).map(a=>({...a,run:async(prompt:string,round:number)=>{received.push(prompt);return a.run(prompt,round);}})),f.dir);
 const s=engine.create('Review the complete message',3,selection,{workflowMode:'targeted',grounding:'configured',preparedKnowledge:{evidence:p.evidence,presentation:p.presentation}});await engine.run(s);
 assert.ok(received.length>=2,JSON.stringify(s.events.filter(e=>e.type.includes('error')||e.type.includes('stopped'))));for(const prompt of received){const facts=JSON.parse(prompt.split('TASK DATA:\n')[1].split('\n')[0]);assert.equal(JSON.parse(facts.evidence).items[0].text,p.evidence.knowledge!.items[0].text);if(complete==='semantic')assert.deepEqual(JSON.parse(facts.evidence).embedding,p.evidence.knowledge!.embedding);}
 const app=createApplication({mode:'real',outputDir:f.dir,adapterFactory:()=>{throw Error('No provider permitted');}});t.after(()=>app.shutdown());
 const reopened=await call(app,`/api/sessions/${s.id}/report?format=json`);assert.equal(reopened.status,200);const saved=JSON.parse(reopened.text);assert.deepEqual(saved.evidence.knowledge,p.evidence.knowledge);
 for(const format of ['html','original'])assert.equal((await call(app,`/api/sessions/${s.id}/report?format=${format}`)).status,200);
 assert.throws(()=>boundedExport('x'.repeat(4*1024*1024+1)));assert.equal(boundedExport('x'.repeat(4*1024*1024+1),true).length,4*1024*1024+1);
 const bad=structuredClone(p.evidence.knowledge!);bad.items[0].text+='tampered';const {packSha256:_,...unsigned}=bad;bad.packSha256=sha256(canonicalJSON(unsigned));assert.throws(()=>knowledgeEvidence(bad));
 const manyTicks=structuredClone(p.evidence.knowledge!);manyTicks.items[0].text='`a'.repeat(150000);manyTicks.items[0].textSha256=sha256(manyTicks.items[0].text);const {packSha256:__,...tickUnsigned}=manyTicks;manyTicks.packSha256=sha256(canonicalJSON(tickUnsigned));assert.ok(knowledgeAppendix({...s,knowledgePresentation:undefined,evidence:knowledgeEvidence(manyTicks)}).includes(manyTicks.items[0].text));
});

test('full evidence UI requests full context and invalidates a preview when detail changes',async t=>{
 const f=fixture(t,1,true),p=await f.setup.preview(f.request);let sent:any;
 const u=ui(async(url,options)=>({ok:true,json:async()=>url==='/api/knowledge'?{snapshots:[f.snapshot]}:{...p,expiresAt:Date.now()+300000,request:sent=JSON.parse(options.body)}}));const e=u.elements;
 e.knowledgeMode.value='on';e.knowledgeMode.onchange!();e.knowledgeDetail.value='full';await e.loadKnowledge.onclick!();e.knowledgeSnapshot.value=f.snapshot.snapshotId;e.knowledgeSnapshot.onchange!();e.knowledgeQuery.value='cacheKey';e.knowledgeTopK.value='50';await e.previewKnowledge.onclick!();assert.equal(sent.evidenceMode,'full');assert.equal(sent.topK,50);assert.match(e.knowledgeStatus.textContent,/Full evidence retained/);assert.equal(u.api.error(),'');
 e.knowledgeDetail.value='compact';e.knowledgeDetail.onchange!();assert.equal(e.knowledgeTopK.value,'20');assert.match(u.api.error(),/Preview/);
});


function descendants(root:Element):Element[]{return [root,...root.children.flatMap(descendants)];}
function findNode(root:Element,text:string){const found=descendants(root).find(n=>n.ownText===text);assert.ok(found,'Missing '+text);return found;}
test('complete explorer preserves rank, paging, all doc sections, lazy exact excerpts and whole-context refusal',async t=>{
 const f=fixture(t),sent:string[]=[];
 const display={displayName:'Ledger.write',displayKind:'Method',description:'Store immutable ledger entries.',descriptionSource:{startLine:2,endLine:2}};
 const makePage=(offset=0)=>({handle:'collection',collectionId:'hash',complete:true,total:251,documentTotal:80,config:{pool:301},offset,pageSize:50,previousOffset:offset?offset-50:null,nextOffset:offset+50<251?offset+50:null,items:[0,1].map(i=>({rank:offset+i+1,nativeEntityId:'native'+(offset+i),name:'write',sourceId:'code',path:'src/policy.py',line:1,kind:'Function',legs:{name:2,content:5,graph:1},presentation:display,documents:[1,2].map(line=>({nativeEntityId:'doc'+line,sourceId:'readme',name:'raw-doc',path:'README.md',line,presentation:{displayName:'Policy '+line}}))}))});
 const u=ui(async(url,options)=>{sent.push(url);if(url==='/api/knowledge')return {ok:true,json:async()=>({snapshots:[f.snapshot]})};if(url==='/api/knowledge/collections')return {ok:true,json:async()=>makePage()};if(url.includes('?offset='))return {ok:true,json:async()=>makePage(Number(new URL(url,'http://offline').searchParams.get('offset')))};if(url.endsWith('/item'))return {ok:true,json:async()=>({available:true,item:{text:'EXACT_FULL_EXCERPT <script>literal</script>',locator:{startLine:1,endLine:9}}})};if(url.endsWith('/prepare'))return {ok:false,json:async()=>({error:'Complete context exceeds a resource limit. No subset selected.'})};return {ok:true,json:async()=>({ok:true})};});
 const e=u.elements,root=e.knowledgeCollection;e.knowledgeMode.value='on';e.knowledgeMode.onchange!();e.knowledgeDetail.value='all';await e.loadKnowledge.onclick!();e.knowledgeSnapshot.value=f.snapshot.snapshotId;e.knowledgeSnapshot.onchange!();await e.previewKnowledge.onclick!();u.api.setBusy(false);
 assert.match(root.textContent,/of 251/);assert.match(root.textContent,/Store immutable/);assert.match(u.api.error(),/Prepare all results/);assert.equal(e.knowledgeTopKControls.hidden,true);assert.equal(u.api.capture().evidenceMode,'all');
 const options=descendants(root).filter(n=>n.attributes.role==='option');assert.deepEqual(options.map(n=>n.attributes['aria-posinset']),['1','2']);options[0].onkeydown!({key:'ArrowDown',preventDefault(){}});assert.equal(options[1].attributes['aria-selected'],'true');assert.equal(options[1].focused,true);
 await findNode(root,'Open full excerpt').onclick!();assert.match(root.textContent,/EXACT_FULL_EXCERPT <script>literal<\/script>/);assert.equal(descendants(root).some(n=>n.tagName==='script'),false);
 findNode(root,'Linked docs (2)').onclick!();assert.equal(descendants(root).filter(n=>n.className==='kg-doc-group').length,1);assert.match(root.textContent,/2 sections/);findNode(root,'Policy 2 · line 2').onclick!();await findNode(root,'Open full excerpt').onclick!();assert.match(root.textContent,/EXACT_FULL_EXCERPT/);
 findNode(root,'Match details').onclick!();assert.match(root.textContent,/Graph relationships/);assert.match(root.textContent,/#5/);assert.equal(findNode(root,'Technical provenance').open,false);
 findNode(root,'Code').onclick!();assert.match(root.textContent,/EXACT_FULL_EXCERPT/);assert.equal(sent.filter(x=>x.endsWith('/item')).length,2);
 await findNode(root,'Next page').onclick!();assert.match(root.textContent,/Showing 51/);assert.deepEqual(descendants(root).filter(n=>n.attributes.role==='option').map(n=>n.attributes['aria-posinset']),['51','52']);
 const rank=descendants(root).find(n=>n.attributes['aria-label']==='Jump to result rank')!;rank.value='251';findNode(root,'Go to rank').onclick!();await new Promise(r=>setTimeout(r,0));assert.match(root.textContent,/Showing 251/);assert.equal(findNode(root,'Next page').disabled,true);
 assert.equal((findNode(root,'Download complete KG and ranking') as any).href,'/api/knowledge/collections/collection/export');
 await e.prepareAllKnowledge.onclick!();assert.match(e.knowledgeStatus.textContent,/No subset selected/);assert.match(root.textContent,/of 251/);assert.ok(!sent.some(x=>x==='/api/sessions'));
 e.knowledgeQuery.value='new';e.knowledgeQuery.oninput!();assert.equal(root.textContent,'');assert.match(u.api.error(),/Search all ranked/);
});

test('late exact excerpt cannot restore an invalidated collection',async t=>{
 const f=fixture(t);let finish!:(value:any)=>void,excerptSignal:AbortSignal|undefined;const pending=new Promise(resolve=>{finish=resolve;});
 const u=ui(async(url,options)=>{if(url==='/api/knowledge')return {ok:true,json:async()=>({snapshots:[f.snapshot]})};if(url.endsWith('/item')){excerptSignal=options.signal;return pending;}return {ok:true,json:async()=>url==='/api/knowledge/collections'?{handle:'old',collectionId:'hash',total:1,documentTotal:0,config:{},offset:0,pageSize:50,previousOffset:null,nextOffset:null,items:[{rank:1,nativeEntityId:'old-result',name:'old',path:'old.py',line:1,documents:[]}]}:{ok:true}};});
 const e=u.elements;e.knowledgeMode.value='on';e.knowledgeMode.onchange!();e.knowledgeDetail.value='all';await e.loadKnowledge.onclick!();e.knowledgeSnapshot.value=f.snapshot.snapshotId;e.knowledgeSnapshot.onchange!();await e.previewKnowledge.onclick!();
 const request=findNode(e.knowledgeCollection,'Open full excerpt').onclick!();e.cancelKnowledge.onclick!();assert.equal(excerptSignal?.aborted,true);finish({ok:true,json:async()=>({available:true,item:{text:'STALE_SOURCE',locator:{startLine:1,endLine:1}}})});await request;assert.equal(e.knowledgeCollection.textContent,'');
});
