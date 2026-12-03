import {readFile} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {canonicalJSON} from './published-pkg.ts';
import {knowledgeWorker,checkedKnowledge} from './knowledge-client.ts';
import {snapshotView,presentationFor} from './knowledge-view.ts';
import type {SnapshotView,KnowledgePresentation} from './knowledge-view.ts';
import type {Evidence} from './core.ts';
import {freezeData} from './knowledge-pack.ts';

export type PreviewRequest={version:1;snapshotId:string;sourceIds:string[];query:string;purpose:string;topK:number};
export type PreparedKnowledge={evidence:Evidence;presentation:KnowledgePresentation};
const fail=():never=>{throw Error('Knowledge preview unavailable or changed. Preview the selected scope again, or turn Knowledge off.');};
export class KnowledgeSetup {
 private pending=new Map<string,{request:PreviewRequest;prepared:PreparedKnowledge;expiresAt:number}>();
 private busy=false;
 private catalogBusy=false;
 private stopped=new AbortController();
 private env:NodeJS.ProcessEnv;private worker:typeof knowledgeWorker;private now:()=>number;
 constructor(env:NodeJS.ProcessEnv={...process.env},worker:typeof knowledgeWorker=knowledgeWorker,now:()=>number=Date.now){this.env={...env};this.worker=worker;this.now=now;}
 private prune(){for(const [id,p] of this.pending)if(p.expiresAt<=this.now())this.pending.delete(id);}
 async catalog(signal?:AbortSignal):Promise<SnapshotView[]> {
  if(this.catalogBusy)return fail();this.catalogBusy=true;
  signal=signal?AbortSignal.any([signal,this.stopped.signal]):this.stopped.signal;
  try {
  signal.throwIfAborted();
  const file=this.env.SYNQO_KNOWLEDGE_REGISTRY;
  if(!file||!isAbsolute(file)||!this.env.SYNQO_KNOWLEDGE_PYTHON||['MCP_SERVER_URL','PKG_MANIFEST_FILE','PKG_MANIFEST_SHA256','MCP_SNAPSHOT_ID','EVIDENCE_FILE'].some(k=>this.env[k]!==undefined))return fail();
  const raw=await readFile(file,{encoding:'utf8',signal});if(Buffer.byteLength(raw)>128*1024)return fail();
  const r=JSON.parse(raw);if(r?.version!==1||!Array.isArray(r.snapshots)||r.snapshots.length<1||r.snapshots.length>8)return fail();
  const results=await this.worker(this.env,[{id:'describe',method:'knowledge.describe',params:{contractVersion:'2.1.0',profile:'spine-hybrid-v1'}},...r.snapshots.map((s:any,i:number)=>({id:'snapshot'+i,method:'knowledge.snapshot' as const,params:{contractVersion:'2.0.0',projectId:s.projectId,snapshotId:s.snapshotId,manifestSha256:s.manifestSha256,scopeHash:s.scopeHash}}))],signal);
  const cap=results[0];if(cap?.available!==true||cap?.readOnly!==true||cap?.modelPolicy!=='none'||cap?.profile!=='spine-hybrid-v1')return fail();
  return results.slice(1).map((result,i)=>{
   const view=snapshotView(result),expected=r.snapshots[i];
   for(const key of ['projectId','snapshotId','manifestSha256','scopeHash'] as const)if(view[key]!==expected[key])return fail();
   return view;
  });
  }finally{this.catalogBusy=false;}
 }
 private request(value:any,snapshots:SnapshotView[]):{request:PreviewRequest;snapshot:SnapshotView} {
  if(!value||Object.keys(value).sort().join(',')!=='purpose,query,snapshotId,sourceIds,topK,version'||value.version!==1||typeof value.query!=='string'||!value.query.trim()||value.query.length>6000||!['idea','enhancement','gap','issue'].includes(value.purpose)||!Number.isInteger(value.topK)||value.topK<1||value.topK>20)return fail();
  const snapshot=snapshots.find(s=>s.snapshotId===value.snapshotId);if(!snapshot||canonicalJSON(value.sourceIds)!==canonicalJSON(snapshot.sources.map(s=>s.sourceId)))return fail();
  return {snapshot,request:structuredClone(value)};
 }
 async preview(value:unknown,signal?:AbortSignal){
  signal=signal?AbortSignal.any([signal,this.stopped.signal]):this.stopped.signal;
  signal.throwIfAborted();this.prune();if(this.busy||this.pending.size>=8)return fail();this.busy=true;
  try {
   const {request,snapshot}=this.request(value,await this.catalog(signal));
   const params={contractVersion:'2.1.0',profile:'spine-hybrid-v1',projectId:snapshot.projectId,snapshotId:snapshot.snapshotId,manifestSha256:snapshot.manifestSha256,scopeHash:snapshot.scopeHash,sourceIds:request.sourceIds,query:request.query,purpose:request.purpose,semantic:'none',context:[],limits:{topK:request.topK,deadlineMs:10000,maxPromptChars:18000,maxItems:20}};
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
 discard(handle:unknown){if(typeof handle!=='string')return fail();this.pending.delete(handle);this.prune();}
 clear(){this.stopped.abort();this.pending.clear();}
}
