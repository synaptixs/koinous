import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,mkdirSync,rmSync,existsSync,readdirSync,symlinkSync,cpSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {KnowledgeRegistry} from '../src/knowledge-registry.ts';
import {KnowledgeSetup} from '../src/knowledge-setup.ts';
import {createApplication} from '../src/server.ts';
import {canonicalJSON,sha256} from '../src/published-pkg.ts';
import {knowledgePrompt} from '../src/knowledge-pack.ts';
import type {knowledgeWorker} from '../src/knowledge-client.ts';
import type {knowledgeCommand} from '../src/knowledge-command.ts';
const pin=JSON.parse(readFileSync(new URL('../knowledge/runtime-pin.json',import.meta.url),'utf8'));
function fixture(t:test.TestContext){
 const dir=mkdtempSync(join(tmpdir(),'synqo-registration-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const file=join(dir,'registry.json');mkdirSync(join(dir,'repo'));
 const env={SYNQO_KNOWLEDGE_PYTHON:'/operator/python',SYNQO_KNOWLEDGE_REGISTRY:file};
 function bundle(path:string,project='alpha',repository=project){
  mkdirSync(path,{recursive:true});const manifest={projectId:project,backend:pin.backend,scopeHash:sha256(project+repository),repository:{repositoryId:repository,commitSha:'a'.repeat(40),clean:true},sources:[{sourceId:'source1',kind:'code',path:'domain/policy.py',revision:{kind:'git',id:'a'.repeat(40)},contentSha256:'b'.repeat(64),language:'python',format:'code'}],completeness:'complete',trust:'local-content-pinned'};
  writeFileSync(join(path,'manifest.json'),JSON.stringify(manifest));return path;
 }
 const worker:typeof knowledgeWorker=async(e,requests,signal)=>{signal?.throwIfAborted();const r=JSON.parse(readFileSync(e.SYNQO_KNOWLEDGE_REGISTRY!,'utf8'));return requests.map(q=>{
  if(q.method==='knowledge.describe')return {available:true,readOnly:true,modelPolicy:'none',profile:'spine-hybrid-v1'};
  const entry=r.snapshots.find((s:any)=>s.snapshotId===q.params.snapshotId),manifest=JSON.parse(readFileSync(join(entry.directory,'manifest.json'),'utf8'));assert.deepEqual(manifest.backend,pin.backend);
  return {kind:'snapshot',manifest,manifestSha256:sha256(canonicalJSON(manifest)),snapshotId:'ukg:'+sha256(canonicalJSON(manifest))};
 });};
 const command:typeof knowledgeCommand=async(_e,op,signal)=>{signal.throwIfAborted();if(op.action==='build'){bundle(op.output,op.projectId,op.repositoryId);return {};}
  return {version:1,commitSha:'a'.repeat(40),codePaths:['domain/policy.py'],documentPaths:[],defaultCodePaths:[],defaultDocumentPaths:[],codeTotal:1,documentTotal:0,truncated:false};};
 return {dir,file,env,bundle,worker,command,manager:new KnowledgeRegistry(env,worker,command)};
}
const signal=()=>new AbortController().signal;
const buildRequest={version:1,repositoryPath:'/private/tmp',commitSha:'a'.repeat(40),projectId:'alpha',repositoryId:'alpha-service',codePaths:['domain/policy.py'],documents:[]};
async function call(app:ReturnType<typeof createApplication>,url:string,data?:unknown,headers:Record<string,string|undefined>={}){
 const req=Object.assign(Readable.from(data===undefined?[]:[JSON.stringify(data)]),{url,method:data===undefined?'GET':'POST',headers});
 const res=Object.assign(new EventEmitter(),{statusCode:0,text:'',writableEnded:false,writeHead(code:number){this.statusCode=code;return this;},end(text=''){this.text+=text;this.writableEnded=true;}});
 await app.handler(req as unknown as IncomingMessage,res as unknown as ServerResponse);return {status:res.statusCode,data:JSON.parse(res.text)};
}
test('registration bootstraps a registry, keeps distinct repositories and is idempotent without rewriting snapshots',async t=>{
 const f=fixture(t),a=f.bundle(join(f.dir,'a'),'project-a','repo-a'),b=f.bundle(join(f.dir,'b'),'project-b','repo-b');const source=readFileSync(join(a,'manifest.json'));
 const first=await f.manager.manage('register',{version:1,directory:a},signal());assert.equal(first.added,true);
 const second=await f.manager.manage('register',{version:1,directory:b},signal());assert.deepEqual(second.snapshots.map((s:any)=>s.repository.repositoryId),['repo-a','repo-b']);
 const before=readFileSync(f.file);const repeated=await f.manager.manage('register',{version:1,directory:a},signal());assert.equal(repeated.added,false);assert.deepEqual(readFileSync(f.file),before);assert.deepEqual(readFileSync(join(a,'manifest.json')),source);
 assert.ok(!existsSync(f.file+'.lock'));assert.equal((await f.manager.catalog(signal())).length,2);
});
test('malformed folders, symlinks, unexpected fields and backend drift cannot modify the registry',async t=>{
 const f=fixture(t),good=f.bundle(join(f.dir,'good'));await f.manager.manage('register',{version:1,directory:good},signal());const before=readFileSync(f.file);
 const link=join(f.dir,'link');symlinkSync(good,link,'dir');
 for(const input of [{version:1,directory:'relative'},{version:1,directory:link},{version:1,directory:good,command:'anything'},{version:2,directory:good}])await assert.rejects(f.manager.manage('register',input,signal()));
 const bad=f.bundle(join(f.dir,'bad'),'bad');const manifest=JSON.parse(readFileSync(join(bad,'manifest.json'),'utf8'));manifest.backend={...pin.backend,version:'3.74.1'};writeFileSync(join(bad,'manifest.json'),JSON.stringify(manifest));await assert.rejects(f.manager.manage('register',{version:1,directory:bad},signal()));
 const manifestLink=f.bundle(join(f.dir,'manifest-link'),'link');rmSync(join(manifestLink,'manifest.json'));symlinkSync(join(good,'manifest.json'),join(manifestLink,'manifest.json'));await assert.rejects(f.manager.manage('register',{version:1,directory:manifestLink},signal()));
 assert.deepEqual(readFileSync(f.file),before);assert.ok(!existsSync(f.file+'.lock'));
});
test('registry capacity, cross-instance locking and external edits preserve prior entries',async t=>{
 const f=fixture(t);
 for(let i=0;i<8;i++)await f.manager.manage('register',{version:1,directory:f.bundle(join(f.dir,'s'+i),'p'+i)},signal());
 const before=readFileSync(f.file);await assert.rejects(f.manager.manage('register',{version:1,directory:f.bundle(join(f.dir,'extra'),'extra')},signal()),/eight/);assert.deepEqual(readFileSync(f.file),before);
 writeFileSync(f.file+'.lock','operator lock');const other=new KnowledgeRegistry(f.env,f.worker,f.command);await assert.rejects(other.manage('register',{version:1,directory:join(f.dir,'s0')},signal()),/in progress/);assert.equal(readFileSync(f.file+'.lock','utf8'),'operator lock');rmSync(f.file+'.lock');
 const g=fixture(t),graph=g.bundle(join(g.dir,'graph'));let edited=false;const external=JSON.stringify({version:1,snapshots:[]});
 const manager=new KnowledgeRegistry(g.env,async(e,rs,s)=>{if(!edited){edited=true;writeFileSync(g.file,external);}return g.worker(e,rs,s);},g.command);
 await assert.rejects(manager.manage('register',{version:1,directory:graph},signal()),/changed/);assert.equal(readFileSync(g.file,'utf8'),external);
});
test('inspect does not register, build freezes explicit paths, duplicates and failures clean owned output',async t=>{
 const f=fixture(t);const inspected=await f.manager.manage('inspect',{version:1,repositoryPath:'/repo',commitSha:'HEAD'},signal());assert.equal(inspected.commitSha,'a'.repeat(40));assert.ok(!existsSync(f.file));
 await assert.rejects(f.manager.manage('build',{...buildRequest,commitSha:'HEAD'},signal()));await assert.rejects(f.manager.manage('build',{...buildRequest,codePaths:['../secret.py']},signal()));
 const built=await f.manager.manage('build',{...buildRequest,repositoryPath:join(f.dir,'repo')},signal());assert.equal(built.added,true);assert.equal(readdirSync(join(f.dir,'snapshots')).length,1);
 const repeated=await f.manager.manage('build',{...buildRequest,repositoryPath:join(f.dir,'repo')},signal());assert.equal(repeated.added,false);assert.equal(readdirSync(join(f.dir,'snapshots')).length,1);
 const failed=new KnowledgeRegistry(f.env,f.worker,async(_e,op)=>{if(op.action==='build')mkdirSync(op.output);throw Error('private implementation error /operator/secret');});
 await assert.rejects(failed.manage('build',{...buildRequest,repositoryPath:join(f.dir,'repo'),projectId:'failed'},signal()),e=>!String(e).includes('/operator/secret'));assert.equal(readdirSync(join(f.dir,'snapshots')).length,1);
});
test('registry and build storage cannot alter the source repository or an immutable snapshot folder',async t=>{
 const f=fixture(t),repo=join(f.dir,'repo'),storage=join(repo,'graphs');
 const manager=new KnowledgeRegistry({...f.env,SYNQO_KNOWLEDGE_SNAPSHOT_DIR:storage},f.worker,f.command);
 await assert.rejects(manager.manage('build',{...buildRequest,repositoryPath:repo},signal()),/outside/);assert.ok(!existsSync(storage));
 const graph=f.bundle(join(f.dir,'graph'));const before=readdirSync(graph);
 const inside=new KnowledgeRegistry({...f.env,SYNQO_KNOWLEDGE_REGISTRY:join(graph,'registry.json')},f.worker,f.command);
 await assert.rejects(inside.manage('register',{version:1,directory:graph},signal()),/outside/);assert.deepEqual(readdirSync(graph),before);
});
test('cancellation and overlapping management requests leave no partial registry or owned build directory',async t=>{
 const f=fixture(t);let enter!:()=>void;const entered=new Promise<void>(r=>{enter=r;});
 const manager=new KnowledgeRegistry(f.env,f.worker,async(_e,op,s)=>{if(op.action==='build')mkdirSync(op.output);enter();await new Promise((_r,reject)=>s.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));});
 const stop=new AbortController(),running=manager.manage('build',{...buildRequest,repositoryPath:join(f.dir,'repo')},stop.signal);await entered;
 await assert.rejects(manager.manage('build',{...buildRequest,repositoryPath:join(f.dir,'repo')},signal()),/finish/);stop.abort();await assert.rejects(running);assert.ok(!existsSync(f.file));assert.deepEqual(readdirSync(join(f.dir,'snapshots')),[]);
});
test('management API requires the local Host/origin boundary and returns no operator paths',async t=>{
 const f=fixture(t),setup=new KnowledgeSetup(f.env,f.worker,Date.now,f.command),app=createApplication({mode:'mock',outputDir:join(f.dir,'runs'),knowledgeSetup:setup});t.after(()=>app.shutdown());
 const graph=f.bundle(join(f.dir,'graph'));
 for(const headers of [{origin:'https://foreign.invalid'},{host:'foreign.invalid:3030'}])assert.equal((await call(app,'/api/knowledge/register',{version:1,directory:graph},headers)).status,403);
 const registered=await call(app,'/api/knowledge/register',{version:1,directory:graph});assert.equal(registered.status,200);assert.ok(!JSON.stringify(registered.data).includes(f.dir));
 const bad=await call(app,'/api/knowledge/register',{version:1,directory:'/operator/secrets'});assert.equal(bad.status,400);assert.ok(!JSON.stringify(bad.data).includes('/operator/secrets'));
});
const python=process.env.SYNQO_KNOWLEDGE_TEST_PYTHON;
test('real pinned runtime builds nonstandard-layout and code-only repositories, registers existing graphs and keeps previews separate',{skip:!python},async t=>{
 const dir=mkdtempSync(join(tmpdir(),'synqo-register-real-'));let app:ReturnType<typeof createApplication>|undefined;
 t.after(async()=>{await app?.shutdown();rmSync(dir,{recursive:true,force:true});});const registry=join(dir,'registry.json');
 const setup=new KnowledgeSetup({SYNQO_KNOWLEDGE_PYTHON:python!,SYNQO_KNOWLEDGE_REGISTRY:registry});app=createApplication({mode:'mock',outputDir:join(dir,'runs'),knowledgeSetup:setup});
 function repo(name:string,marker:string){const path=join(dir,name);mkdirSync(join(path,'domain'),{recursive:true});writeFileSync(join(path,'domain/policy.py'),`def quote_limit():\n    """${marker}"""\n    return 11\n`);writeFileSync(join(path,'README.md'),`# Policy\nquote_limit uses ${marker}.\n`);
  const git=(args:string[])=>execFileSync('git',['-c','core.hooksPath=/dev/null',...args],{cwd:path,encoding:'utf8',env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}}).trim();git(['init','-q']);git(['add','.']);git(['-c','user.name=Offline','-c','user.email=offline@example.invalid','commit','-qm','source']);return {path,commit:git(['rev-parse','HEAD'])};}
 const a=repo('a repo','ALPHA_MARKER'),b=repo('b repo','BETA_MARKER');const inspected=await call(app,'/api/knowledge/inspect',{version:1,repositoryPath:a.path,commitSha:'HEAD'});assert.equal(inspected.status,200,JSON.stringify(inspected.data));assert.equal(inspected.data.commitSha,a.commit);assert.deepEqual(inspected.data.codePaths,['domain/policy.py']);assert.deepEqual(inspected.data.defaultCodePaths,[]);
 writeFileSync(join(a.path,'domain/policy.py'),'DIRTY_CANARY = 1\n');
 const built=await call(app,'/api/knowledge/build',{...buildRequest,repositoryPath:a.path,commitSha:a.commit,documents:['README.md']});assert.equal(built.status,200,JSON.stringify(built.data));
 const outside=join(dir,'prebuilt');execFileSync(python!,['-I','-B',resolve('scripts/knowledge/main.py'),'build',`--repo=${b.path}`,`--commit=${b.commit}`,`--output=${outside}`,'--project=beta','--repository=beta-service','--code=domain/policy.py','--no-docs'],{encoding:'utf8',env:{PATH:process.env.PATH,SPINE_EMBED_MODEL:'none'}});
 const registered=await call(app,'/api/knowledge/register',{version:1,directory:outside});assert.equal(registered.status,200,JSON.stringify(registered.data));assert.equal(registered.data.snapshots.length,2);
 for(const [snapshot,marker,other] of [[built.data.snapshots[0],'ALPHA_MARKER','BETA_MARKER'],[registered.data.snapshots[1],'BETA_MARKER','ALPHA_MARKER']] as const){
  const preview=await call(app,'/api/knowledge/preview',{version:1,snapshotId:snapshot.snapshotId,sourceIds:snapshot.sources.map((s:any)=>s.sourceId),query:'quote_limit',purpose:'issue',topK:8});assert.equal(preview.status,200,JSON.stringify(preview.data));const text=JSON.stringify(preview.data.evidence);assert.ok(text.includes(marker));assert.ok(!text.includes(other));assert.ok(!text.includes('DIRTY_CANARY'));assert.equal(preview.data.presentation.snapshot.repository.commitSha,snapshot.repository.commitSha);
 }
 const before=readFileSync(registry);const bad=join(dir,'tampered');cpSync(outside,bad,{recursive:true});writeFileSync(join(bad,'sources/repo/domain/policy.py'),'TAMPERED');assert.equal((await call(app,'/api/knowledge/register',{version:1,directory:bad})).status,400);assert.deepEqual(readFileSync(registry),before);
 assert.equal(app.engine.sessions.size,0);assert.ok(!existsSync(registry+'.lock'));
});

test('empty Python package initializers remain in selected source structure without invented excerpts',{skip:!python},async t=>{
 const dir=mkdtempSync(join(tmpdir(),'synqo-register-empty-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const repo=join(dir,'repo');mkdirSync(join(repo,'src'),{recursive:true});writeFileSync(join(repo,'src/__init__.py'),'');writeFileSync(join(repo,'src/policy.py'),'def quote_limit():\n    return 11\n');
 const git=(args:string[])=>execFileSync('git',['-c','core.hooksPath=/dev/null',...args],{cwd:repo,encoding:'utf8',env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}}).trim();git(['init','-q']);git(['add','.']);git(['-c','user.name=Offline','-c','user.email=offline@example.invalid','commit','-qm','source']);
 const registry=join(dir,'registry.json'),manager=new KnowledgeRegistry({SYNQO_KNOWLEDGE_PYTHON:python!,SYNQO_KNOWLEDGE_REGISTRY:registry});
 const built=await manager.manage('build',{...buildRequest,repositoryPath:repo,commitSha:git(['rev-parse','HEAD']),codePaths:['src/__init__.py','src/policy.py']},signal());assert.equal(built.added,true);
 const entry=JSON.parse(readFileSync(registry,'utf8')).snapshots[0],manifest=JSON.parse(readFileSync(join(entry.directory,'manifest.json'),'utf8')),graph=JSON.parse(readFileSync(join(entry.directory,manifest.graph.artifact.handle),'utf8')),excerpts=JSON.parse(readFileSync(join(entry.directory,manifest.excerpts.handle),'utf8'));
 assert.equal(manifest.sources.length,2);assert.ok(graph.nodes.some((n:any)=>n.id==='py:src.policy.quote_limit'&&!n.external));assert.equal(readFileSync(join(entry.directory,'sources/repo/src/__init__.py'),'utf8'),'');
 const empty=manifest.sources.find((s:any)=>s.path==='src/__init__.py');assert.ok(!excerpts.items.some((i:any)=>i.sourceId===empty.sourceId));
 assert.ok(JSON.parse(readFileSync(join(entry.directory,'build-report.json'),'utf8')).unavailableExcerpts.some((i:any)=>i.reason.includes('empty')));
});

test('existing Spine pages import from their stamped revision in a repository larger than 1000 files',{skip:!python},async t=>{
 const dir=mkdtempSync(join(tmpdir(),'synqo-spine-folder-'));let app:ReturnType<typeof createApplication>|undefined;t.after(async()=>{await app?.shutdown();rmSync(dir,{recursive:true,force:true});});
 const repo=join(dir,'source-repo');mkdirSync(join(repo,'src'),{recursive:true});
 writeFileSync(join(repo,'src/policy.py'),'def quote_limit():\n    """STAMPED_CODE_CANARY"""\n    return 11\n');
 for(let i=0;i<1001;i++)writeFileSync(join(repo,'src',`part_${i}.py`),`VALUE_${i} = ${i}\n`);
 const git=(args:string[])=>execFileSync('git',['-c','core.hooksPath=/dev/null',...args],{cwd:repo,encoding:'utf8',env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}}).trim();git(['init','-q']);git(['add','.']);git(['-c','user.name=Offline','-c','user.email=offline@example.invalid','commit','-qm','source']);const commit=git(['rev-parse','HEAD']);
 writeFileSync(join(repo,'src/policy.py'),'def quote_limit():\n    """NEWER_CODE_CANARY"""\n    return 99\n');git(['add','.']);git(['-c','user.name=Offline','-c','user.email=offline@example.invalid','commit','-qm','newer source']);
 const bank=join(repo,'episteme');mkdirSync(bank);const readme=`# Episteme\n<!-- generated by \`orchestrator understand\`; the PKG is source of truth, edits here are advisory -->\nGenerated from commit \`${commit}\` by **Spine 3.75.0**.\n\n\`quote_limit\` uses EXISTING_KNOWLEDGE_CANARY.\n`;
 writeFileSync(join(bank,'README.md'),readme);const registry=join(dir,'registry.json'),setup=new KnowledgeSetup({SYNQO_KNOWLEDGE_PYTHON:python!,SYNQO_KNOWLEDGE_REGISTRY:registry});app=createApplication({mode:'mock',outputDir:join(dir,'runs'),knowledgeSetup:setup});
 const inventory=await call(app,'/api/knowledge/inspect',{version:1,repositoryPath:repo,commitSha:'HEAD'});assert.equal(inventory.status,200,JSON.stringify(inventory.data));assert.equal(inventory.data.codeTotal,1002);assert.equal(inventory.data.codePaths.length,1002);assert.equal(inventory.data.truncated,false);
 const imported=await call(app,'/api/knowledge/register',{version:1,directory:bank});assert.equal(imported.status,200,JSON.stringify(imported.data));assert.equal(imported.data.added,true);assert.deepEqual(imported.data.import,{kind:'spine-generated-knowledge',sourceCommit:commit,generatedBySpine:'3.75.0',documents:1,staleAgainstHead:true});
 const snapshot=imported.data.snapshots[0];assert.equal(snapshot.repository.commitSha,commit);assert.equal(snapshot.sources.length,1003);assert.ok(Buffer.byteLength(JSON.stringify(snapshot))>256*1024);
 const entry=JSON.parse(readFileSync(registry,'utf8')).snapshots[0];assert.equal(readFileSync(join(entry.directory,'sources/repo/spine-knowledge/README.md'),'utf8'),readme);assert.equal(readFileSync(join(bank,'README.md'),'utf8'),readme);
 const preview=await call(app,'/api/knowledge/preview',{version:1,snapshotId:snapshot.snapshotId,sourceIds:snapshot.sources.map((s:any)=>s.sourceId),query:'quote_limit',purpose:'issue',topK:4});assert.equal(preview.status,200,JSON.stringify(preview.data));const evidence=JSON.stringify(preview.data.evidence);assert.ok(evidence.includes('STAMPED_CODE_CANARY'));assert.ok(!evidence.includes('NEWER_CODE_CANARY'));assert.ok(evidence.includes('EXISTING_KNOWLEDGE_CANARY'));assert.equal(app.engine.sessions.size,0);
 const before=readFileSync(registry);const duplicate=await call(app,'/api/knowledge/register',{version:1,directory:bank});assert.equal(duplicate.status,200,JSON.stringify(duplicate.data));assert.equal(duplicate.data.added,false);assert.deepEqual(readFileSync(registry),before);assert.equal(readdirSync(join(dir,'snapshots')).length,1);
 symlinkSync(join(repo,'src/policy.py'),join(bank,'linked.md'));assert.equal((await call(app,'/api/knowledge/register',{version:1,directory:bank})).status,400);assert.deepEqual(readFileSync(registry),before);assert.equal(readdirSync(join(dir,'snapshots')).length,1);
});

test('full native evidence recovers oversized code and documents from existing snapshots and resolves exact saved text',{skip:!python},async t=>{
 const dir=mkdtempSync(join(tmpdir(),'synqo-full-native-'));let app:ReturnType<typeof createApplication>|undefined;t.after(async()=>{await app?.shutdown();rmSync(dir,{recursive:true,force:true});});
 const repo=join(dir,'repo');mkdirSync(join(repo,'src'),{recursive:true});const code='def persist():\n    """FULL_CODE_'+ 'complete_'.repeat(1800)+'"""\n    return audit_record()\n\ndef audit_record():\n    return 11\n',doc='# Persistence\n\n`persist` retains FULL_DOC_'+ 'whole_'.repeat(2800)+'\n';writeFileSync(join(repo,'src/policy.py'),code);writeFileSync(join(repo,'README.md'),doc);
 const git=(args:string[])=>execFileSync('git',['-c','core.hooksPath=/dev/null',...args],{cwd:repo,encoding:'utf8',env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}}).trim();git(['init','-q']);git(['add','.']);git(['-c','user.name=Offline','-c','user.email=offline@example.invalid','commit','-qm','source']);
 const registry=join(dir,'registry.json'),setup=new KnowledgeSetup({SYNQO_KNOWLEDGE_PYTHON:python!,SYNQO_KNOWLEDGE_REGISTRY:registry});app=createApplication({mode:'mock',outputDir:join(dir,'runs'),knowledgeSetup:setup});
 const registered=await call(app,'/api/knowledge/build',{version:1,repositoryPath:repo,commitSha:git(['rev-parse','HEAD']),projectId:'full',repositoryId:'full',codePaths:['src/policy.py'],documents:['README.md']});assert.equal(registered.status,200,JSON.stringify(registered.data));const s=registered.data.snapshots[0];
 const preview=await call(app,'/api/knowledge/preview',{version:1,snapshotId:s.snapshotId,sourceIds:s.sources.map((s:any)=>s.sourceId),query:'persist',purpose:'issue',topK:4,evidenceMode:'full'});assert.equal(preview.status,200,JSON.stringify(preview.data));const pack=preview.data.evidence.knowledge;assert.equal(pack.profile,'spine-hybrid-full-v1');assert.equal(pack.counts.packLimited,false);assert.deepEqual(pack.omitted,[]);assert.ok(pack.items.some((i:any)=>i.entityKind==='code'&&i.text.length>12000&&i.text.includes('FULL_CODE_')));assert.ok(pack.items.some((i:any)=>i.entityKind==='document'&&i.text.length>12000&&i.text.includes('FULL_DOC_')));assert.ok(knowledgePrompt(preview.data.evidence).length>18000);assert.equal(app.engine.sessions.size,0);
 const r=JSON.parse(readFileSync(registry,'utf8')),entry=r.snapshots[0];writeFileSync(join(entry.directory,'full-pack.json'),canonicalJSON(pack));entry.packs=[{handle:'full-pack.json',sha256:sha256(canonicalJSON(pack))}];writeFileSync(registry,JSON.stringify(r));
 const scope={contractVersion:'2.2.0',profile:'spine-hybrid-full-v1',projectId:s.projectId,snapshotId:s.snapshotId,manifestSha256:s.manifestSha256,scopeHash:s.scopeHash};
 const rpc=(method:string,params:any)=>JSON.parse(execFileSync(python!,['-I','-B',resolve('scripts/knowledge/main.py'),'serve','--registry',registry],{input:JSON.stringify({jsonrpc:'2.0',id:'full',method:'knowledge.'+method,params})+'\n',encoding:'utf8',maxBuffer:16*1024*1024,timeout:20000,env:{PATH:process.env.PATH}}));
 const resolved=rpc('resolve',{...scope,packSha256:pack.packSha256,evidenceIds:pack.items.map((i:any)=>i.evidenceId)});assert.deepEqual(resolved.result.items,pack.items);
 const refused=rpc('retrieve',{...scope,sourceIds:s.sources.map((s:any)=>s.sourceId),query:'persist',purpose:'issue',semantic:'none',context:[],limits:{topK:4,deadlineMs:10000,maxItems:10000,maxPromptChars:1}});assert.equal(refused.error.data.code,'LIMIT_EXCEEDED');assert.equal(refused.result,undefined);
 assert.equal(readFileSync(join(repo,'src/policy.py'),'utf8'),code);assert.equal(readFileSync(join(repo,'README.md'),'utf8'),doc);
});
