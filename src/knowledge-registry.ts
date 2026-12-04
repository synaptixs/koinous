import {open,mkdtemp,mkdir,lstat,writeFile,rename,rm,unlink,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {dirname,join,isAbsolute,resolve,basename,relative,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {canonicalJSON,sha256} from './published-pkg.ts';
import {snapshotView} from './knowledge-view.ts';
import type {SnapshotView} from './knowledge-view.ts';
import {knowledgeWorker} from './knowledge-client.ts';
import {knowledgeCommand} from './knowledge-command.ts';

type Entry={projectId:string;snapshotId:string;manifestSha256:string;scopeHash:string;directory:string;packs:unknown[]};
type Registry={version:1;snapshots:Entry[]};
export class KnowledgeManagementError extends Error {}
const need=(ok:unknown,message='The graph could not be registered. Check its snapshot folder and runtime version.'):void=>{if(!ok)throw new KnowledgeManagementError(message);};
const keys=(v:any,want:string[])=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===[...want].sort().join(',');
const absolute=(v:unknown):v is string=>typeof v==='string'&&v.length<=4096&&isAbsolute(v)&&!v.includes('\0');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const paths=(v:unknown,empty:boolean):v is string[]=>Array.isArray(v)&&(empty||v.length>0)&&v.length<=10000&&new Set(v).size===v.length&&v.every(p=>typeof p==='string'&&p.length<=512&&p.length>0&&!isAbsolute(p)&&!/[\\\x00-\x1f]/.test(p)&&p.split('/').every(x=>x&&x!=='.'&&x!=='..'));
async function boundedRead(path:string,limit:number):Promise<string>{
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{need((await file.stat()).isFile());const data=Buffer.alloc(limit+1);let size=0;
  while(size<data.length){const r=await file.read(data,size,data.length-size,size);if(!r.bytesRead)break;size+=r.bytesRead;}
  need(size<=limit);return new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(0,size));
 }finally{await file.close();}
}
const inside=(parent:string,path:string)=>{const r=relative(parent,path);return r===''||(!r.startsWith('..'+sep)&&r!=='..'&&!isAbsolute(r));};
async function futurePath(path:string):Promise<string>{
 let current=resolve(path);const tail:string[]=[];
 while(true){try{return resolve(await realpath(current),...tail.reverse());}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;tail.push(basename(current));current=dirname(current);}}
}
export class KnowledgeRegistry {
 private env:NodeJS.ProcessEnv;private worker:typeof knowledgeWorker;private command:typeof knowledgeCommand;private busy=false;
 constructor(env:NodeJS.ProcessEnv,worker:typeof knowledgeWorker=knowledgeWorker,command:typeof knowledgeCommand=knowledgeCommand){this.env={...env};this.worker=worker;this.command=command;}
 private file(){
  const file=this.env.SYNQO_KNOWLEDGE_REGISTRY;
  need(absolute(file)&&absolute(this.env.SYNQO_KNOWLEDGE_PYTHON),'Ask the operator to configure the knowledge registry and pinned Python runtime first.');
  need(!['MCP_SERVER_URL','PKG_MANIFEST_FILE','PKG_MANIFEST_SHA256','MCP_SNAPSHOT_ID','EVIDENCE_FILE'].some(k=>this.env[k]!==undefined));
  return resolve(file!);
 }
 private async read():Promise<{raw:string|null;registry:Registry}>{
  let raw:string;
  try{raw=await boundedRead(this.file(),128*1024);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return {raw:null,registry:{version:1,snapshots:[]}};throw error;}
  const r=JSON.parse(raw);need(keys(r,['version','snapshots'])&&r.version===1&&Array.isArray(r.snapshots)&&r.snapshots.length<=8);
  for(const e of r.snapshots)need(keys(e,['projectId','snapshotId','manifestSha256','scopeHash','directory','packs'])&&absolute(e.directory)&&Array.isArray(e.packs));
  return {raw,registry:r};
 }
 private async validate(registry:Registry,signal:AbortSignal):Promise<SnapshotView[]>{
  if(!registry.snapshots.length)return [];
  const temp=await mkdtemp(join(tmpdir(),'synqo-registry-check-'));
  try{
   const file=join(temp,'registry.json');await writeFile(file,JSON.stringify(registry),{mode:0o600});
   const results=await this.worker({...this.env,SYNQO_KNOWLEDGE_REGISTRY:file},[{id:'describe',method:'knowledge.describe',params:{contractVersion:'2.1.0',profile:'spine-hybrid-v1'}},...registry.snapshots.map((e,i)=>({id:'snapshot'+i,method:'knowledge.snapshot' as const,params:{contractVersion:'2.0.0',projectId:e.projectId,snapshotId:e.snapshotId,manifestSha256:e.manifestSha256,scopeHash:e.scopeHash}}))],signal);
   const cap=results[0];need(cap?.available===true&&cap.readOnly===true&&cap.modelPolicy==='none'&&cap.profile==='spine-hybrid-v1');
   need(results.length===registry.snapshots.length+1);signal.throwIfAborted();
   return results.slice(1).map((r,i)=>{const view=snapshotView(r),e=registry.snapshots[i];for(const k of ['projectId','snapshotId','manifestSha256','scopeHash'] as const)need(view[k]===e[k]);return view;});
  }finally{await rm(temp,{recursive:true,force:true});}
 }
 async catalog(signal:AbortSignal){this.file();signal.throwIfAborted();const stored=await this.read();need(stored.raw!==null,'No graph registry exists yet. Use Add repository graph to register or build the first snapshot.');return this.validate(stored.registry,signal);}
 private async entry(directory:string){
  directory=resolve(directory);const stat=await lstat(directory);need(stat.isDirectory()&&!stat.isSymbolicLink());
  const manifest=JSON.parse(await boundedRead(join(directory,'manifest.json'),2*1024*1024)),manifestSha256=sha256(canonicalJSON(manifest));
  const snapshotId='ukg:'+manifestSha256;
  const view=snapshotView({kind:'snapshot',manifest,manifestSha256,snapshotId});
  return {projectId:view.projectId,snapshotId,manifestSha256,scopeHash:view.scopeHash,directory,packs:[]} as Entry;
 }
 private async append(directory:string,signal:AbortSignal){
  const file=this.file(),entry=await this.entry(directory);
  need(!inside(await realpath(directory),await futurePath(file)),'The registry must be outside the immutable snapshot folder.');
  await mkdir(dirname(file),{recursive:true,mode:0o700});
  let lock;
  try{lock=await open(file+'.lock','wx',0o600);}catch(error){if((error as NodeJS.ErrnoException).code==='EEXIST')throw new KnowledgeManagementError('Another graph registration is in progress. Retry when it finishes.');throw error;}
  const lockIdentity=await lock.stat();let pending:string|undefined;
  try{
   const before=await this.read();
   await this.validate({version:1,snapshots:[entry]},signal);
   const duplicate=before.registry.snapshots.some(e=>e.snapshotId===entry.snapshotId);
   need(duplicate||before.registry.snapshots.length<8,'The registry already contains eight snapshots. Ask the operator to remove an unused entry first.');
   const next={version:1 as const,snapshots:duplicate?before.registry.snapshots:[...before.registry.snapshots,entry]};
   const snapshots=await this.validate(next,signal);signal.throwIfAborted();
   need((await this.read()).raw===before.raw,'The registry changed during validation. Reload it and try again.');
   if(!duplicate){
    const raw=JSON.stringify(next,null,2)+'\n';need(Buffer.byteLength(raw)<=128*1024);
    pending=join(dirname(file),'.registry-'+randomUUID()+'.tmp');const output=await open(pending,'wx',0o600);
    try{await output.writeFile(raw);await output.sync();}finally{await output.close();}
    signal.throwIfAborted();await rename(pending,file);pending=undefined;
   }
   return {version:1,added:!duplicate,snapshotId:entry.snapshotId,snapshots};
  }finally{
   if(pending)await rm(pending,{force:true});await lock.close();
   try{const current=await lstat(file+'.lock');if(current.ino===lockIdentity.ino&&current.dev===lockIdentity.dev)await unlink(file+'.lock');}catch{/* Never remove another writer's lock. */}
  }
 }
 private async buildDirectory(repository:string){
  const storage=this.env.SYNQO_KNOWLEDGE_SNAPSHOT_DIR??join(dirname(this.file()),'snapshots');need(absolute(storage));
  repository=await realpath(repository);
  need(!inside(repository,await futurePath(storage))&&!inside(repository,await futurePath(this.file())),'Snapshot storage and registry must be outside the source repository.');
  await mkdir(storage,{recursive:true,mode:0o700});const stat=await lstat(storage);need(stat.isDirectory()&&!stat.isSymbolicLink()&&(stat.mode&0o077)===0,'Snapshot storage must be a private directory outside the source repository.');
  return mkdtemp(join(storage,'build-'));
 }
 async manage(action:'inspect'|'register'|'build',value:unknown,signal:AbortSignal){
  this.file();need(!this.busy,'Wait for the current knowledge operation to finish.');signal.throwIfAborted();this.busy=true;
  try{
   const v=value as any;need(v?.version===1&&Buffer.byteLength(JSON.stringify(v))<=128*1024);
   if(action==='register'){
    need(keys(v,['version','directory'])&&absolute(v.directory));
    const stat=await lstat(v.directory);need(stat.isDirectory()&&!stat.isSymbolicLink());
    try{await lstat(join(v.directory,'manifest.json'));return await this.append(v.directory,signal);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    const directory=await realpath(v.directory),job=await this.buildDirectory(dirname(directory));let retained=false;
    try{
     const output=join(job,'snapshot'),result=await this.command(this.env,{action:'import-spine',directory,output},signal);
     const info=result?.import;need(info?.kind==='spine-generated-knowledge'&&/^[a-f0-9]{40}$/.test(info.sourceCommit)&&/^[0-9]+\.[0-9]+\.[0-9]+$/.test(info.generatedBySpine)&&Number.isInteger(info.documents)&&info.documents>0&&info.documents<=10000&&typeof info.staleAgainstHead==='boolean');
     signal.throwIfAborted();const registered=await this.append(output,signal);retained=registered.added;
     return {...registered,import:{kind:info.kind,sourceCommit:info.sourceCommit,generatedBySpine:info.generatedBySpine,documents:info.documents,staleAgainstHead:info.staleAgainstHead}};
    }finally{if(!retained)await rm(job,{recursive:true,force:true});}
   }
   if(action==='inspect'){
    need(keys(v,['version','repositoryPath','commitSha'])&&absolute(v.repositoryPath)&&(v.commitSha==='HEAD'||/^[a-f0-9]{40}$/.test(v.commitSha)));
    const result=await this.command(this.env,{action,repositoryPath:v.repositoryPath,commitSha:v.commitSha},signal);
    need(keys(result,['version','commitSha','codePaths','documentPaths','defaultCodePaths','defaultDocumentPaths','codeTotal','documentTotal','truncated'])&&result.version===1&&/^[a-f0-9]{40}$/.test(result.commitSha)&&paths(result.codePaths,true)&&paths(result.documentPaths,true)&&paths(result.defaultCodePaths,true)&&paths(result.defaultDocumentPaths,true)&&result.truncated===false&&result.codeTotal===result.codePaths.length&&result.documentTotal===result.documentPaths.length);
    need(result.defaultCodePaths.every((p:string)=>result.codePaths.includes(p))&&result.defaultDocumentPaths.every((p:string)=>result.documentPaths.includes(p)));return result;
   }
   need(keys(v,['version','repositoryPath','commitSha','projectId','repositoryId','documents','codePaths'])&&absolute(v.repositoryPath)&&/^[a-f0-9]{40}$/.test(v.commitSha)&&id(v.projectId)&&id(v.repositoryId)&&paths(v.documents,true)&&paths(v.codePaths,false));
   const job=await this.buildDirectory(v.repositoryPath);let retained=false;
   try{
    const output=join(job,'snapshot');await this.command(this.env,{action:'build',repositoryPath:v.repositoryPath,commitSha:v.commitSha,projectId:v.projectId,repositoryId:v.repositoryId,documents:v.documents,codePaths:v.codePaths,output},signal);
    signal.throwIfAborted();const result=await this.append(output,signal);retained=result.added;return result;
   }finally{if(!retained)await rm(job,{recursive:true,force:true});}
  }catch(error){
   if(error instanceof KnowledgeManagementError)throw error;
   throw new KnowledgeManagementError('Knowledge operation failed. Check the folder, committed revision, selected files and pinned runtime.');
  }finally{this.busy=false;}
 }
}
