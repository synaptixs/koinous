import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm,lstat} from 'node:fs/promises';
import {rmSync,readFileSync} from 'node:fs';
import {dirname,join,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {canonicalJSON,sha256} from './published-pkg.ts';
import type {SnapshotView} from './knowledge-view.ts';

const embeddingPin=JSON.parse(readFileSync(new URL('../knowledge/semantic-runtime.json',import.meta.url),'utf8'));
export class CollectionError extends Error {}
const need=(ok:unknown,message='Complete knowledge search is unavailable; no partial ranking was published.'):void=>{if(!ok)throw new CollectionError(message);};
type Row={rank:number;nativeEntityId:string;name:string;kind:string;sourceId:string;path:string;line:number;endLine:number|null;legs:Record<string,number>;foundBy:string;weak:boolean;documents:string[]};
type Index={version:1;method:string;scope:Record<string,unknown>;query:string;config:Record<string,unknown>;complete:true;total:number;hits:Row[];documents:Record<string,any>;documentTargets:Record<string,string>;documentTotal:number};
export type CollectionOperation={action:'search'|'item'|'pack'|'export';snapshotId:string;directory:string;query?:string;collectionId?:string;nativeEntityId?:string;purpose?:string};
export async function collectionCommand(env:NodeJS.ProcessEnv,operation:CollectionOperation,signal:AbortSignal):Promise<any>{
 const python=env.SYNQO_KNOWLEDGE_PYTHON,registry=env.SYNQO_KNOWLEDGE_REGISTRY;need(python&&isAbsolute(python)&&registry&&isAbsolute(registry)&&process.platform!=='win32');signal.throwIfAborted();
 const semantic=operation.action==='search'?(env.SYNQO_KNOWLEDGE_EMBED_MODEL||'none'):'none';
 need(['none','bge-small-en-v1.5'].includes(semantic),'Unsupported local embedding model.');
 const modelDirectory=env.SYNQO_KNOWLEDGE_MODEL_DIR,vectorDirectory=env.SYNQO_KNOWLEDGE_VECTOR_DIR;
 if(semantic!=='none')need(modelDirectory&&isAbsolute(modelDirectory)&&vectorDirectory&&isAbsolute(vectorDirectory),'Semantic search requires absolute local model and vector-cache directories.');
 const input=JSON.stringify({...operation,registry,semantic,...(semantic!=='none'?{modelDirectory,vectorDirectory}:{})});need(Buffer.byteLength(input)<=128*1024);
 const child=spawn(python!,['-I','-B',fileURLToPath(new URL('../scripts/knowledge/collection_cli.py',import.meta.url))],{detached:true,stdio:['pipe','pipe','pipe'],env:{PATH:`${dirname(process.execPath)}:/usr/bin:/bin`,TMPDIR:operation.directory,SPINE_EMBED_MODEL:'none',KOINOUS_ENABLE_INFERENCE:'0',GROK_BUILD_ENABLE_INFERENCE:'0'}});
 let stopped=false,size=0,force:ReturnType<typeof setTimeout>|undefined;const chunks:Buffer[]=[];
 const kill=(kind:NodeJS.Signals)=>{try{if(child.pid)process.kill(-child.pid,kind);}catch{}};
 const stop=()=>{stopped=true;kill('SIGTERM');force??=setTimeout(()=>kill('SIGKILL'),2500);};
 signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();const timer=setTimeout(stop,semantic==='none'?120000:600000);
 const code=await new Promise<number|null>(resolve=>{child.on('error',stop);child.stdin.on('error',stop);child.stdout.on('data',(data:Buffer)=>{size+=data.length;if(size>16*1024*1024)stop();else chunks.push(data);});child.stderr.on('data',(data:Buffer)=>{size+=data.length;if(size>16*1024*1024)stop();});child.once('close',resolve);child.stdin.end(input);});
 clearTimeout(timer);clearTimeout(force);signal.removeEventListener('abort',stop);kill('SIGKILL');need(!stopped&&!signal.aborted);
 const reply=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
 if(reply.error==='EMBEDDING_UNAVAILABLE')throw new CollectionError('Pinned local embeddings are unavailable or failed verification. No fallback or partial ranking was published.');
 if(reply.error==='LIMIT_EXCEEDED')throw new CollectionError(operation.action==='pack'?'All results remain available for inspection, but the complete discussion context exceeds a process resource limit. No subset was selected or sent to a model.':'The complete ranking exceeded a process resource limit; no partial complete result was published.');
 need(code===0&&reply.result&&!reply.error);return reply.result;
}
type Stored={directory:string;collectionId:string;index:Index;snapshot:SnapshotView;purpose:string;expiresAt:number;execution?:{embeddingCalls:number;embeddedTexts:number;generationCalls:0};archive?:{file:string;bytes:number;sha256:string}};
export class KnowledgeCollections {
 private items=new Map<string,Stored>();private busy=false;
 private env:NodeJS.ProcessEnv;private command:typeof collectionCommand;private now:()=>number;
 constructor(env:NodeJS.ProcessEnv,command:typeof collectionCommand=collectionCommand,now:()=>number=Date.now){this.env={...env};this.command=command;this.now=now;}
 private prune(){for(const [id,s] of this.items)if(s.expiresAt<=this.now()){this.items.delete(id);rmSync(s.directory,{recursive:true,force:true});}}
 private get(handle:string){this.prune();const s=this.items.get(handle);need(s,'This search expired. Search the registered snapshot again.');s!.expiresAt=this.now()+3600000;return s!;}
 private async run(s:Stored,action:'item'|'pack'|'export',signal:AbortSignal,extra:Partial<CollectionOperation>={}){
  need(!this.busy,'Wait for the current complete-knowledge operation to finish.');signal.throwIfAborted();this.busy=true;
  try{return await this.command(this.env,{action,snapshotId:s.snapshot.snapshotId,directory:s.directory,collectionId:s.collectionId,...extra},signal);}finally{this.busy=false;}
 }
 async open(snapshot:SnapshotView,query:string,purpose:string,signal:AbortSignal){
  this.prune();need(!this.busy&&this.items.size<4,'Close an old search or wait for it to expire before opening another.');signal.throwIfAborted();this.busy=true;
  let directory:string|undefined,retained=false;
  try{
   directory=await mkdtemp(join(tmpdir(),'synqo-complete-collection-'));
   const summary=await this.command(this.env,{action:'search',snapshotId:snapshot.snapshotId,directory,query},signal);signal.throwIfAborted();
   const file=join(directory,'ranking.json'),stat=await lstat(file);need(stat.isFile()&&!stat.isSymbolicLink()&&stat.size<=128*1024*1024);const index=JSON.parse(await readFile(file,'utf8')) as Index;
   need(sha256(canonicalJSON(index))===summary.collectionId&&index.version===1&&index.method==='spine.hybrid.all'&&index.complete===true&&index.query===query&&index.scope.snapshotId===snapshot.snapshotId&&index.scope.manifestSha256===snapshot.manifestSha256&&index.scope.scopeHash===snapshot.scopeHash&&index.scope.projectId===snapshot.projectId);
   need(Number.isSafeInteger(index.total)&&index.total===index.hits.length&&index.documentTotal===Object.keys(index.documents).length&&index.total===summary.total&&index.documentTotal===summary.documentTotal);
   const semantic=this.env.SYNQO_KNOWLEDGE_EMBED_MODEL&&this.env.SYNQO_KNOWLEDGE_EMBED_MODEL!=='none';
   need(index.config.semantic===(semantic?embeddingPin.modelId:'none'));
   if(semantic)need(canonicalJSON(index.config.embedding)===canonicalJSON(embeddingPin)&&summary.execution?.generationCalls===0&&summary.execution?.embeddingCalls>=1&&summary.execution?.embeddedTexts>=1);
   const ids=new Set<string>(),sources=new Map(snapshot.sources.map(s=>[s.sourceId,s]));
   for(const [i,row] of index.hits.entries()){need(row.rank===i+1&&typeof row.nativeEntityId==='string'&&!ids.has(row.nativeEntityId)&&sources.get(row.sourceId)?.path===row.path&&Array.isArray(row.documents)&&row.documents.every(d=>Object.hasOwn(index.documents,d)));ids.add(row.nativeEntityId);}
   signal.throwIfAborted();
   const handle=randomUUID();this.items.set(handle,{directory,collectionId:summary.collectionId,index,snapshot,purpose,expiresAt:this.now()+3600000,execution:summary.execution});retained=true;
   return this.page(handle,0,50);
  }catch(error){if(error instanceof CollectionError)throw error;throw new CollectionError('Complete search failed validation; no partial ranking was published.');}
  finally{this.busy=false;if(!retained&&directory)await rm(directory,{recursive:true,force:true});}
 }
 page(handle:string,offset:number,size:number){
  const s=this.get(handle),index=s.index;need(Number.isSafeInteger(offset)&&offset>=0&&(offset<index.total||offset===0)&&Number.isSafeInteger(size)&&size>=1&&size<=100);
  const end=Math.min(offset+size,index.total);
  return structuredClone({version:1,handle,collectionId:s.collectionId,snapshotId:s.snapshot.snapshotId,query:index.query,purpose:s.purpose,complete:true,total:index.total,documentTotal:index.documentTotal,config:index.config,execution:s.execution,offset,pageSize:size,nextOffset:end<index.total?end:null,previousOffset:offset>0?Math.max(0,offset-size):null,items:index.hits.slice(offset,end).map(row=>({...row,documents:row.documents.map(id=>index.documents[id])}))});
 }
 async item(handle:string,nativeEntityId:string,signal:AbortSignal){const s=this.get(handle);need(typeof nativeEntityId==='string'&&nativeEntityId.length<=500);return this.run(s,'item',signal,{nativeEntityId});}
 async pack(handle:string,signal:AbortSignal){const s=this.get(handle),result=await this.run(s,'pack',signal,{purpose:s.purpose});return {snapshot:s.snapshot,...result};}
 async archive(handle:string,signal:AbortSignal){const s=this.get(handle);if(s.archive)return s.archive;need(!this.busy,'Wait for the current complete-knowledge operation to finish.');
  try{const result=await this.run(s,'export',signal);const file=join(s.directory,'complete-knowledge.zip'),stat=await lstat(file);need(stat.isFile()&&!stat.isSymbolicLink()&&stat.size===result.bytes&&stat.size<=512*1024*1024&&/^[a-f0-9]{64}$/.test(result.sha256));s.archive={file,bytes:result.bytes,sha256:result.sha256};return s.archive;}
  catch(error){await rm(join(s.directory,'complete-knowledge.zip'),{force:true});throw error;}
 }
 discard(handle:string){const s=this.items.get(handle);if(s){this.items.delete(handle);rmSync(s.directory,{recursive:true,force:true});}}
 clear(){for(const s of this.items.values())rmSync(s.directory,{recursive:true,force:true});this.items.clear();}
}
