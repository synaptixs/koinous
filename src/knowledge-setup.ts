import {KnowledgeRegistry} from './knowledge-registry.ts';
import {knowledgeCommand} from './knowledge-command.ts';
import {randomUUID} from 'node:crypto';
import {canonicalJSON} from './published-pkg.ts';
import {knowledgeWorker,checkedKnowledge} from './knowledge-client.ts';
import {snapshotView,presentationFor} from './knowledge-view.ts';
import type {SnapshotView,KnowledgePresentation} from './knowledge-view.ts';
import type {Evidence} from './core.ts';
import {freezeData} from './knowledge-pack.ts';
import {KnowledgeCollections,collectionCommand} from './knowledge-collections.ts';

export type PreviewRequest={version:1;snapshotId:string;sourceIds:string[];query:string;purpose:string;topK:number;evidenceMode?:'compact'|'full'|'all'};
export type PreparedKnowledge={evidence:Evidence;presentation:KnowledgePresentation};
const fail=():never=>{throw Error('Knowledge preview unavailable or changed. Preview the selected scope again, or turn Knowledge off.');};
export class KnowledgeSetup {
 private pending=new Map<string,{request:PreviewRequest;prepared:PreparedKnowledge;expiresAt:number}>();
 private busy=false;
 private catalogBusy=false;
 private stopped=new AbortController();
 private env:NodeJS.ProcessEnv;private worker:typeof knowledgeWorker;private now:()=>number;private registry:KnowledgeRegistry;private collections:KnowledgeCollections;
 constructor(env:NodeJS.ProcessEnv={...process.env},worker:typeof knowledgeWorker=knowledgeWorker,now:()=>number=Date.now,command:typeof knowledgeCommand=knowledgeCommand,collections:typeof collectionCommand=collectionCommand){this.env={...env};this.worker=worker;this.now=now;this.registry=new KnowledgeRegistry(this.env,worker,command);this.collections=new KnowledgeCollections(this.env,collections,now);}
 private prune(){for(const [id,p] of this.pending)if(p.expiresAt<=this.now())this.pending.delete(id);}
 async catalog(signal?:AbortSignal):Promise<SnapshotView[]> {
  if(this.catalogBusy)return fail();this.catalogBusy=true;
  signal=signal?AbortSignal.any([signal,this.stopped.signal]):this.stopped.signal;
  try {return await this.registry.catalog(signal);
  }finally{this.catalogBusy=false;}
 }
 async manage(action:'inspect'|'register'|'build',value:unknown,signal?:AbortSignal){
  const bounded=AbortSignal.any([this.stopped.signal,AbortSignal.timeout(150000),...(signal?[signal]:[])]);
  return this.registry.manage(action,value,bounded);
 }
 private collectionSignal(signal?:AbortSignal){return AbortSignal.any([this.stopped.signal,AbortSignal.timeout(this.env.SYNQO_KNOWLEDGE_EMBED_MODEL&&this.env.SYNQO_KNOWLEDGE_EMBED_MODEL!=='none'?660000:150000),...(signal?[signal]:[])]);}
 async searchAll(value:any,signal?:AbortSignal){
  if(!value||Object.keys(value).sort().join(',')!=='purpose,query,snapshotId,version'||value.version!==1||typeof value.query!=='string'||!value.query.trim()||value.query.length>6000||!['idea','enhancement','gap','issue'].includes(value.purpose))return fail();
  const bounded=this.collectionSignal(signal),snapshot=(await this.catalog(bounded)).find(s=>s.snapshotId===value.snapshotId);if(!snapshot)return fail();
  return this.collections.open(snapshot,value.query,value.purpose,bounded);
 }
 collectionPage(handle:string,offset:number,size:number){return this.collections.page(handle,offset,size);}
 collectionItem(handle:string,nativeId:string,signal?:AbortSignal){return this.collections.item(handle,nativeId,this.collectionSignal(signal));}
 collectionArchive(handle:string,signal?:AbortSignal){return this.collections.archive(handle,this.collectionSignal(signal));}
 async collectionPreview(handle:string,signal?:AbortSignal){
  this.prune();if(this.busy||this.pending.size>=8)return fail();this.busy=true;const bounded=this.collectionSignal(signal);
  try{const data=await this.collections.pack(handle,bounded),snapshot=data.snapshot as SnapshotView,params=data.params;bounded.throwIfAborted();
   const evidence=checkedKnowledge(data.result,params),presentation=presentationFor(snapshot,evidence);
   const request:PreviewRequest={version:1,snapshotId:snapshot.snapshotId,sourceIds:snapshot.sources.map(s=>s.sourceId),query:params.query,purpose:params.purpose,topK:params.limits.topK,evidenceMode:'all'};
   const previewHandle=randomUUID(),expiresAt=this.now()+5*60*1000;this.pending.set(previewHandle,{request:freezeData(request),prepared:freezeData({evidence,presentation}),expiresAt});
   return {version:1,handle:previewHandle,expiresAt,request,evidence,presentation};
  }finally{this.busy=false;}
 }
 private request(value:any,snapshots:SnapshotView[]):{request:PreviewRequest;snapshot:SnapshotView} {
  const fields=['purpose','query','snapshotId','sourceIds','topK','version'];if(value&&Object.hasOwn(value,'evidenceMode'))fields.push('evidenceMode');
  if(!value||Object.keys(value).sort().join(',')!==fields.sort().join(',')||(value.evidenceMode!==undefined&&!['compact','full'].includes(value.evidenceMode))||value.version!==1||typeof value.query!=='string'||!value.query.trim()||value.query.length>6000||!['idea','enhancement','gap','issue'].includes(value.purpose)||!Number.isInteger(value.topK)||value.topK<1||value.topK>(value.evidenceMode==='full'?50:20))return fail();
  const snapshot=snapshots.find(s=>s.snapshotId===value.snapshotId);if(!snapshot||canonicalJSON(value.sourceIds)!==canonicalJSON(snapshot.sources.map(s=>s.sourceId)))return fail();
  return {snapshot,request:structuredClone(value)};
 }
 async preview(value:unknown,signal?:AbortSignal){
  signal=signal?AbortSignal.any([signal,this.stopped.signal]):this.stopped.signal;
  signal.throwIfAborted();this.prune();if(this.busy||this.pending.size>=8)return fail();this.busy=true;
  try {
   const {request,snapshot}=this.request(value,await this.catalog(signal));
   const full=request.evidenceMode==='full';
   const params={contractVersion:full?'2.2.0':'2.1.0',profile:full?'spine-hybrid-full-v1':'spine-hybrid-v1',projectId:snapshot.projectId,snapshotId:snapshot.snapshotId,manifestSha256:snapshot.manifestSha256,scopeHash:snapshot.scopeHash,sourceIds:request.sourceIds,query:request.query,purpose:request.purpose,semantic:'none',context:[],limits:{topK:request.topK,deadlineMs:10000,maxPromptChars:full?8*1024*1024:18000,maxItems:full?10000:20}};
   const [result]=await this.worker(this.env,[{id:'preview',method:'knowledge.retrieve',params}],signal);
   signal?.throwIfAborted();const evidence=checkedKnowledge(result,params),presentation=presentationFor(snapshot,evidence);
   const handle=randomUUID(),expiresAt=this.now()+5*60*1000,prepared=freezeData({evidence,presentation});
   this.pending.set(handle,{request:freezeData(request),prepared,expiresAt});
   return {version:1,handle,expiresAt,request,evidence,presentation};
  }finally{this.busy=false;}
 }
 consume(value:any):PreparedKnowledge {
  this.prune();if(!value||Object.keys(value).sort().join(',')!=='handle,request,version'||value.version!==1||typeof value.handle!=='string')return fail();
  const entry=this.pending.get(value.handle);this.pending.delete(value.handle);
  if(!entry||canonicalJSON(entry.request)!==canonicalJSON(value.request))return fail();
  return entry.prepared;
 }
 discard(handle:unknown){if(typeof handle!=='string')return fail();this.pending.delete(handle);this.collections.discard(handle);this.prune();}
 clear(){this.stopped.abort();this.pending.clear();this.collections.clear();}
}
