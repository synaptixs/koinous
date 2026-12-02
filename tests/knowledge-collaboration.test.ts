import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {Readable} from 'node:stream';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {createApplication} from '../src/server.ts';
import {MockAdapter} from '../src/adapters.ts';
import {Engine} from '../src/engine.ts';
import type {Evidence,Session} from '../src/core.ts';
import {SavedSessions} from '../src/saved-sessions.ts';
import {knowledgeFixture} from './helpers/knowledge-fixture.ts';
import {knowledgeEvidence,knowledgePrompt,knowledgeProjection,validateKnowledgePack} from '../src/knowledge-pack.ts';
import {canonicalJSON,sha256} from '../src/published-pkg.ts';
import {getEvidence} from '../src/grounding.ts';
import {configuredKnowledge} from '../src/knowledge-client.ts';
import {parseDraftText,parseTargetedReview,parseRevision} from '../src/targeted-review.ts';
const selection={providers:['claude','codex'] as const,models:{claude:'offline-author',codex:'offline-reviewer'}};
function root(t:test.TestContext){const dir=mkdtempSync(join(tmpdir(),'synqo-u3-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;}
function outputs(e:Evidence){
 const knowledge={snapshotId:e.snapshotId,packSha256:e.hash},id=e.items[0].id;
 const draft={version:2 as const,knowledge,evidenceRequests:[],recommendation:'Use commit-only cache keys.',rationale:'Cheaper than fresh analysis; switch if source inputs differ.',claims:[{id:'c1',kind:'fact' as const,text:'The function accepts an input string.',evidenceIds:[id]}],risks:['Dirty inputs may differ.'],nextSteps:['Compare two dirty inputs at the same commit.']};
 const finding={id:'f1',claimId:'recommendation',severity:'material',category:'correctness',evidenceIds:[id],failureScenario:'Dirty inputs change without a commit.',consequence:'Stale result.',correction:'Key exact immutable inputs.',acceptanceTest:'Compare dirty A and B against fresh analysis.'};
 const review={version:2 as const,knowledge,evidenceRequests:[],summary:'The key can omit changed inputs.',findings:[finding]};
 const final={...draft,recommendation:'Key the complete immutable source inputs.'};
 const revision={draft:final,responses:[{findingId:'f1',decision:'addressed',reason:'Source input changes matter.',change:'Include the immutable input hash.'}]};
 return {draft,review,revision};
}
function fixture(t:test.TestContext,edit?:(o:ReturnType<typeof outputs>)=>unknown[],grounder?:()=>Promise<Evidence>){
 const dir=root(t),source=knowledgeFixture(),o=outputs(source),values=edit?.(o)??[o.draft,o.review,o.revision];
 const prompts:string[]=[],prepared:number[]=[],seenEvidence:string[]=[];let reads=0;
 const engine=new Engine(()=>selection.providers.map(id=>({id,async prepare(){prepared.push(reads);},async run(prompt,round){prompts.push(prompt);return {text:JSON.stringify(values[round-1]),usage:{inputTokens:10,outputTokens:5,usd:null}};}})),dir,undefined,async()=>{reads++;return grounder?grounder():source;});
 const s=engine.create('Choose the cache policy',3,selection,{workflowMode:'targeted',author:'claude',grounding:'configured'});
 engine.on(s.id,event=>{if(event.type==='agent.started')seenEvidence.push(knowledgePrompt(s.evidence!));});
 return {dir,source,o,engine,s,prompts,prepared,seenEvidence,get reads(){return reads;}};
}
test('one frozen pack and exact citations flow through draft, material review and revision',async t=>{
 const f=fixture(t);await f.engine.run(f.s);
 assert.equal(f.s.status,'completed');assert.equal(f.s.calls,3);assert.equal(f.reads,1);assert.deepEqual(f.prepared,[1,1,1]);
 assert.equal(new Set(f.seenEvidence).size,1);assert.equal(f.s.targeted?.version,2);
 for(const p of f.prompts){const data=JSON.parse(p.split('TASK DATA:\n')[1].split('\n')[0]);assert.equal(data.evidence,f.seenEvidence[0]);assert.match(p,/evidenceRequests/);assert.match(p,/not truth/);}
 assert.equal(f.s.targeted?.grounding?.draft[0].status,'reference-valid-unverified');assert.equal(f.s.targeted?.grounding?.findings[0].status,'reference-valid-unverified');
 assert.equal(f.s.targeted?.grounding?.final[0].claim.evidenceIds[0],'e1');assert.deepEqual(f.s.targeted?.changedFields,['recommendation']);
 assert.match(f.s.report!,/Knowledge citations/);assert.match(f.s.report!,/f1.*reference-valid-unverified/);
 assert.throws(()=>{f.s.evidence!.knowledge!.items[0].text='changed';});assert.throws(()=>{f.s.evidence=undefined;});
 f.source.knowledge!.items[0].text='Changed original object after pin';assert.notEqual(f.s.evidence!.knowledge!.items[0].text,f.source.knowledge!.items[0].text);
 const pinned=f.s.events.find(e=>e.type==='evidence.snapshot');assert.ok(pinned&&pinned.seq<f.s.events.find(e=>e.type==='agent.started')!.seq);
});
for(const mode of ['none','cosmetic','style'] as const)test(`${mode} finding retains draft after two calls; missing evidence is recorded without retrieval`,async t=>{
 const f=fixture(t,o=>[o.draft,{...o.review,evidenceRequests:['Provide a reproducer comparing dirty inputs.'],findings:mode==='none'?[]:[{...o.review.findings[0],...(mode==='cosmetic'?{severity:'cosmetic'}:{category:'style'})}]}]);
 await f.engine.run(f.s);assert.equal(f.s.calls,2);assert.equal(f.s.status,'completed');assert.equal(f.reads,1);assert.deepEqual(f.s.targeted?.final,f.o.draft);assert.equal(f.s.targeted?.revision,'not-needed');assert.deepEqual(f.s.targeted?.grounding?.evidenceRequests,['Provide a reproducer comparing dirty inputs.']);
});
for(const decision of ['rejected','unresolved'] as const)test(`grounded ${decision} finding keeps dissent and original citations`,async t=>{
 const f=fixture(t,o=>[o.draft,o.review,{draft:o.draft,responses:[{...o.revision.responses[0],decision,change:'',reason:'Need a reproducer before accepting the change.'}]}]);
 await f.engine.run(f.s);assert.equal(f.s.calls,3);assert.equal(f.s.targeted?.responses[0].decision,decision);assert.deepEqual(f.s.targeted?.final,f.o.draft);
});
for(const bad of ['unknown-reference','wrong-snapshot','wrong-pack','downgrade'] as const)test(`${bad} draft stops without review or repair`,async t=>{
 const f=fixture(t,o=>{const d=structuredClone(o.draft);
  if(bad==='unknown-reference')d.claims[0].evidenceIds=['invented'];
  else if(bad==='wrong-snapshot')d.knowledge.snapshotId='ukg:'+'d'.repeat(64);
  else if(bad==='wrong-pack')d.knowledge.packSha256='d'.repeat(64);
  else {const {version,knowledge,evidenceRequests,...legacy}=d;return [legacy];}
  return [d];
 });await f.engine.run(f.s);assert.equal(f.s.calls,1);assert.equal(f.s.status,'partial');assert.equal(f.s.targeted?.final,null);
});
test('invalid finding citation stops revision; invalid revision retains original draft',async t=>{
 const a=fixture(t,o=>[o.draft,{...o.review,findings:[{...o.review.findings[0],evidenceIds:['invented']}]}]);await a.engine.run(a.s);assert.equal(a.s.calls,2);assert.equal(a.s.status,'partial');assert.deepEqual(a.s.targeted?.final,a.o.draft);
 const b=fixture(t,o=>[o.draft,o.review,{...o.revision,draft:{...o.revision.draft,claims:[{...o.draft.claims[0],evidenceIds:['invented']}]}}]);await b.engine.run(b.s);assert.equal(b.s.calls,3);assert.equal(b.s.status,'partial');assert.deepEqual(b.s.targeted?.final,b.o.draft);
});
test('uncited facts stay unsupported; neither requests nor agreement imply truth',async t=>{
 const f=fixture(t,o=>[{...o.draft,claims:[{...o.draft.claims[0],evidenceIds:[]}],evidenceRequests:['Provide a source excerpt for the factual premise.']},{...o.review,findings:[]}]);await f.engine.run(f.s);
 assert.equal(f.s.targeted?.grounding?.final[0].status,'unsupported');assert.match(f.s.report!,/no evidence references/);assert.equal(f.s.calls,2);assert.equal(f.reads,1);
});
test('wrong pack hashes, excerpt hashes, unknown schema fields and prompt overflow fail closed',()=>{
 const e=knowledgeFixture(),p=e.knowledge!;
 for(const edit of [(v:typeof p)=>{v.items[0].text+='x';},(v:typeof p)=>{v.scopeHash='d'.repeat(64);},(v:typeof p)=>{(v as any).invented=true;},(v:typeof p)=>{v.items.push(v.items[0]);}]){const v=structuredClone(p);edit(v);assert.throws(()=>validateKnowledgePack(v));}
 const huge=structuredClone(p);huge.query='q'.repeat(6000);huge.omitted=Array.from({length:100},(_,i)=>({nativeEntityId:'n'.repeat(200)+i,reason:'unavailable-excerpt'}));const {packSha256:_,...unsigned}=huge;huge.packSha256=sha256(canonicalJSON(unsigned));
 assert.throws(()=>knowledgePrompt(knowledgeEvidence(huge))); // complete exclusions are never clipped.
});
test('bad grounding and cancelled grounding stop before runtime preparation or calls',async t=>{
 const f=fixture(t,undefined,async()=>{throw Error('Invalid pack scope');});await f.engine.run(f.s);assert.equal(f.s.calls,0);assert.equal(f.s.status,'failed');assert.deepEqual(f.prepared,[]);
 const c=fixture(t);c.engine.cancel(c.s);await c.engine.run(c.s);assert.equal(c.reads,0);assert.equal(c.s.calls,0);assert.equal(c.s.status,'cancelled');
});
test('grounded saved session reopens offline with exact pack and assessment; tampering is refused',async t=>{
 const f=fixture(t);await f.engine.run(f.s);const bytes=readFileSync(join(f.dir,f.s.id,'events.jsonl'));
 const app=createApplication({mode:'real',outputDir:f.dir,adapterFactory:()=>{throw Error('No model calls');}});
 const req=Object.assign(Readable.from([]),{url:'/api/sessions/'+f.s.id+'/report?format=json',method:'GET',headers:{}});let exported='';let status=0;
 const res={writeHead(code:number){status=code;return this;},end(text?:string){exported+=text??'';}};
 await app.handler(req as unknown as IncomingMessage,res as unknown as ServerResponse);assert.equal(status,200);const data=JSON.parse(exported);assert.deepEqual(data.evidence,f.s.evidence);assert.deepEqual(data.targeted,f.s.targeted);await app.shutdown();
 const saved=new SavedSessions(f.dir).load(f.s.id)!;assert.ok(saved);assert.deepEqual(saved.evidence,f.s.evidence);assert.deepEqual(saved.targeted,f.s.targeted);assert.equal(f.reads,1);assert.equal(saved.report,f.s.report);
 const events=bytes.toString().trim().split('\n').map(s=>JSON.parse(s));events.find(e=>e.type==='evidence.snapshot').evidence.knowledge.items[0].text='tampered';writeFileSync(join(f.dir,f.s.id,'events.jsonl'),events.map(e=>JSON.stringify(e)).join('\n'));
 assert.equal(new SavedSessions(f.dir).load(f.s.id),undefined);
});
test('full discussion uses the same pack in every round and saves it without a targeted schema change',async t=>{
 const dir=root(t),e=knowledgeFixture(),prompts:string[]=[];let reads=0;
 const engine=new Engine(()=>selection.providers.map(id=>({id,async run(p){prompts.push(p);return {text:'Offline prose, no structured final claims.'};}})),dir,undefined,async()=>{reads++;return e;});
 const s=engine.create('Question',3,selection,{grounding:'configured'});await engine.run(s);assert.equal(s.calls,6);assert.equal(reads,1);
 for(const p of prompts){assert.ok(p.includes(knowledgePrompt(s.evidence!)));assert.match(p,/not proof of cause/);}
 assert.equal(s.events.filter(e=>e.type==='evidence.snapshot').length,1);assert.deepEqual(new SavedSessions(dir).load(s.id)?.evidence,s.evidence);
});
test('v2 parsers reject duplicate citations and requests outside bounds',()=>{
 const e=knowledgeFixture(),o=outputs(e);
 assert.equal(parseDraftText(JSON.stringify({...o.draft,claims:[{...o.draft.claims[0],evidenceIds:['e1','e1']}]}),e),null);
 assert.equal(parseDraftText(JSON.stringify({...o.draft,evidenceRequests:['']}),e),null);
 assert.equal(parseTargetedReview(JSON.stringify({...o.review,knowledge:{...o.review.knowledge,packSha256:'d'.repeat(64)}}),o.draft,e),null);
 assert.equal(parseRevision(JSON.stringify({...o.revision,draft:{...o.draft,version:1}}),o.draft,o.review.findings as any,e),null);
});
test('evidence-request-only edits cannot claim a material finding was addressed',async t=>{
 const f=fixture(t,o=>[o.draft,o.review,{...o.revision,draft:{...o.draft,evidenceRequests:['Please provide a reproducer.']}}]);await f.engine.run(f.s);assert.equal(f.s.status,'partial');assert.equal(f.s.targeted?.revision,'unavailable');assert.deepEqual(f.s.targeted?.final,f.o.draft);
});

test('partial knowledge configuration refuses instead of selecting legacy evidence',async()=>{
 await assert.rejects(configuredKnowledge({SYNQO_KNOWLEDGE_PYTHON:'/usr/bin/false'}),/no fallback/);
 await assert.rejects(configuredKnowledge({SYNQO_KNOWLEDGE_PYTHON:'relative',SYNQO_KNOWLEDGE_REGISTRY:'/tmp/registry',SYNQO_KNOWLEDGE_REQUEST_FILE:'/tmp/request'}),/absolute/);
});

test('closed knowledge schemas reject inherited property names even when the pack is resealed',()=>{
 for(const key of ['constructor','__proto__','toString']){
  const pack=JSON.parse(JSON.stringify(knowledgeFixture().knowledge));
  Object.defineProperty(pack,key,{value:{unrecognized:true},enumerable:true});
  const {packSha256:_,...unsigned}=pack;pack.packSha256=sha256(canonicalJSON(unsigned));
  assert.throws(()=>validateKnowledgePack(pack),key);
 }
});

test('complete knowledge prompt respects a configured limit below the global ceiling',async t=>{
 const e=knowledgeFixture(),pack=e.knowledge!;
 pack.limits.maxPromptChars=canonicalJSON(knowledgeProjection(pack)).length;
 const {packSha256:_,...unsigned}=pack;pack.packSha256=sha256(canonicalJSON(unsigned));
 const bounded=knowledgeEvidence(pack);assert.throws(()=>knowledgePrompt(bounded));
 const f=fixture(t,undefined,async()=>bounded);await f.engine.run(f.s);
 assert.equal(f.s.calls,0);assert.deepEqual(f.prepared,[]);assert.equal(f.s.status,'failed');
});

test('historical v1 changed-field order remains readable after reopening',async t=>{
 const dir=root(t);
 const draft={risks:['Dirty files may differ.'],nextSteps:['Compare with fresh analysis.'],claims:[{id:'c1',kind:'assumption',text:'Commit covers inputs.'}],rationale:'A cheap cache key.',recommendation:'Use commit-only keys.'};
 const revised={...draft,claims:[{id:'c1',kind:'proposal',text:'Use complete immutable inputs.'}],recommendation:'Use immutable input keys.'};
 const finding={id:'f1',claimId:'c1',severity:'material',category:'correctness',failureScenario:'Dirty A and B share a commit.',consequence:'Stale result.',correction:'Key exact inputs.',acceptanceTest:'Compare A and B with fresh analysis.'};
 const values=[draft,{summary:'The key omits inputs.',findings:[finding]},{draft:revised,responses:[{findingId:'f1',decision:'addressed',reason:'Inputs differ.',change:'Changed key and claim.'}]}];
 const engine=new Engine(()=>selection.providers.map(id=>({id,async run(_p,round){return {text:JSON.stringify(values[round-1])};}})),dir);
 const s=engine.create('Cache policy',3,selection,{workflowMode:'targeted',author:'claude'});await engine.run(s);assert.equal(s.status,'completed');
 const path=join(dir,s.id,'events.jsonl'),events=readFileSync(path,'utf8').trim().split('\n').map(x=>JSON.parse(x));
 // Original v1 computes changes in the JSON draft's own field order.
 events.find(e=>e.type==='targeted.assessed').targeted.changedFields=['claims','recommendation'];
 writeFileSync(path,events.map(e=>JSON.stringify(e)).join('\n')+'\n');
 const saved=new SavedSessions(dir).load(s.id);assert.ok(saved);assert.deepEqual(saved.targeted?.changedFields,['claims','recommendation']);assert.equal(saved.targeted?.version,1);
});

test('the product mock adapters complete grounded targeted v2 without provider calls',async t=>{
 const dir=root(t),e=knowledgeFixture(),engine=new Engine(()=>selection.providers.map(id=>new MockAdapter(id)),dir,undefined,async()=>e);
 const s=engine.create('Offline grounded recommendation',3,selection,{workflowMode:'targeted',author:'claude',grounding:'configured'});await engine.run(s);
 assert.equal(s.status,'completed');assert.equal(s.calls,2);assert.equal(s.targeted?.version,2);assert.equal(s.targeted?.revision,'not-needed');
 assert.deepEqual(s.targeted?.final?.knowledge,{snapshotId:e.snapshotId,packSha256:e.hash});assert.deepEqual(s.targeted?.final?.claims[0].evidenceIds,[]);
 assert.deepEqual(new SavedSessions(dir).load(s.id)?.targeted,s.targeted);
});

test('worker abort waits for local cleanup and leaves no running child',async t=>{
 const dir=root(t),worker=join(dir,'offline-worker'),pidFile=join(dir,'pid'),cleaned=join(dir,'cleaned'),request=join(dir,'request.json');
 writeFileSync(request,JSON.stringify({contractVersion:'2.1.0',profile:'spine-hybrid-v1'}));
 writeFileSync(worker,`#!${process.execPath}\nconst fs=require('node:fs');fs.writeFileSync(${JSON.stringify(pidFile)},String(process.pid));process.on('SIGTERM',()=>setTimeout(()=>{fs.writeFileSync(${JSON.stringify(cleaned)},'done');process.exit(0);},80));setInterval(()=>{},1000);\n`,{mode:0o700});
 const controller=new AbortController(),promise=configuredKnowledge({SYNQO_KNOWLEDGE_PYTHON:worker,SYNQO_KNOWLEDGE_REGISTRY:join(dir,'registry.json'),SYNQO_KNOWLEDGE_REQUEST_FILE:request},controller.signal);
 // Attach rejection handling before requesting cancellation.
 const refusal=assert.rejects(promise,/worker refused/);
 for(let n=0;n<100&&!existsSync(pidFile);n++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.ok(existsSync(pidFile));controller.abort();await refusal;assert.ok(existsSync(cleaned));
 assert.throws(()=>process.kill(Number(readFileSync(pidFile,'utf8')),0),{code:'ESRCH'});
});

test('actual pinned worker feeds one guarded pack to offline collaboration, with no model calls', {skip:!process.env.SYNQO_KNOWLEDGE_TEST_PYTHON}, async t=>{
 const py=process.env.SYNQO_KNOWLEDGE_TEST_PYTHON!,dir=root(t),repo=join(dir,'repo'),snapshot=join(dir,'snapshot');mkdirSync(join(repo,'src'),{recursive:true});
 writeFileSync(join(repo,'src/cache.ts'),'export function cacheKey(input: string) { return input; }\n');writeFileSync(join(repo,'GUIDE.md'),'# Cache policy\n\nUse `cacheKey` to identify immutable input.\n');
 const git=(args:string[])=>execFileSync('git',args,{cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();git(['init']);git(['add','.']);git(['-c','user.name=Offline Fixture','-c','user.email=fixture@example.invalid','-c','core.hooksPath=/dev/null','commit','-m','fixture']);
 const script=resolve('scripts/knowledge/main.py'),entry=JSON.parse(execFileSync(py,['-I','-B',script,'build','--repo',repo,'--commit',git(['rev-parse','HEAD']),'--output',snapshot,'--project','fixture','--repository','fixture','--doc','GUIDE.md'],{encoding:'utf8',env:{PATH:process.env.PATH,SPINE_EMBED_MODEL:'none'}}));
 delete entry.report;
 const manifest=JSON.parse(readFileSync(join(snapshot,'manifest.json'),'utf8')),registry=join(dir,'registry.json'),request=join(dir,'request.json');writeFileSync(registry,JSON.stringify({version:1,snapshots:[entry]}));
 const {directory,packs,...scope}=entry;writeFileSync(request,JSON.stringify({...scope,contractVersion:'2.1.0',profile:'spine-hybrid-v1',query:'cacheKey',purpose:'enhancement',semantic:'none',sourceIds:manifest.sources.map((s:any)=>s.sourceId).sort(),limits:{topK:8,deadlineMs:10000,maxPromptChars:18000,maxItems:20},context:['docs_for']}));
 const env={SYNQO_KNOWLEDGE_PYTHON:py,SYNQO_KNOWLEDGE_REGISTRY:registry,SYNQO_KNOWLEDGE_REQUEST_FILE:request};
 const keys=[...Object.keys(env),'EVIDENCE_FILE','MCP_SERVER_URL','PKG_MANIFEST_FILE','PKG_MANIFEST_SHA256','MCP_SNAPSHOT_ID'];const old={...process.env};for(const key of keys)delete process.env[key];Object.assign(process.env,env);t.after(()=>{for(const key of keys){if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];}});
 let reads=0;let setupError='';const seen:string[]=[];
 const engine=new Engine(()=>selection.providers.map(id=>({id,async run(p,round){const data=JSON.parse(p.split('TASK DATA:\n')[1].split('\n')[0]),projection=JSON.parse(data.evidence);seen.push(data.evidence);const e={snapshotId:projection.snapshotId,hash:projection.packSha256,items:projection.items.map((i:any)=>({id:i.evidenceId}))} as Evidence,o=outputs(e);if(round===1)writeFileSync(request,'{}');return {text:JSON.stringify([o.draft,o.review,o.revision][round-1])};}})),join(dir,'sessions'),undefined,async()=>{reads++;try{return await getEvidence('Cache policy');}catch(error){setupError=String(error)+' '+String((error as Error&{cause?:{stderr?:string}}).cause?.stderr??'');throw error;}});
 const s=engine.create('Cache policy',3,selection,{workflowMode:'targeted',grounding:'configured',author:'claude'});await engine.run(s);
 assert.equal(s.status,'completed',setupError||s.report||'Report unavailable');assert.equal(s.calls,3);assert.equal(reads,1);assert.equal(new Set(seen).size,1);assert.ok(s.evidence!.knowledge!.items.some(i=>i.entityKind==='document'));
 assert.deepEqual(new SavedSessions(join(dir,'sessions')).load(s.id)?.evidence,s.evidence);
 if(process.env.SYNQO_KNOWLEDGE_ARTIFACT_DIR){mkdirSync(process.env.SYNQO_KNOWLEDGE_ARTIFACT_DIR,{recursive:true});writeFileSync(join(process.env.SYNQO_KNOWLEDGE_ARTIFACT_DIR,'u3-offline-collaboration.json'),JSON.stringify({kind:'offline adapters, actual pinned knowledge worker',modelCalls:0,reads,pack:s.evidence!.knowledge,assessment:s.targeted,events:s.events},null,2));}
});
