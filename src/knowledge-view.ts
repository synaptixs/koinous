import {canonicalJSON,sha256} from './published-pkg.ts';
import {freezeData,knowledgeEvidence} from './knowledge-pack.ts';
import type {Evidence} from './core.ts';

export type SourceView={sourceId:string;kind:'code'|'document';path:string;revision:{kind:'git'|'content';id:string};contentSha256:string;language:string;format:string};
export type SnapshotView={projectId:string;snapshotId:string;manifestSha256:string;scopeHash:string;repository:{repositoryId:string;commitSha:string;clean:true};sources:SourceView[];completeness:'complete';trust:'local-content-pinned'};
export type KnowledgePresentation={version:1;snapshot:SnapshotView;packSha256:string;sha256:string};
const need=(v:unknown):void=>{if(!v)throw Error('Invalid knowledge provenance');};
const hash=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
function keys(v:any,want:string[]){need(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===[...want].sort().join(','));}
export function validateSnapshotView(value:unknown):SnapshotView {
 const v=value as SnapshotView;
 need(Buffer.byteLength(JSON.stringify(v))<=2*1024*1024);
 keys(v,['projectId','snapshotId','manifestSha256','scopeHash','repository','sources','completeness','trust']);
 need(id(v.projectId)&&hash(v.manifestSha256)&&v.snapshotId==='ukg:'+v.manifestSha256&&hash(v.scopeHash)&&v.completeness==='complete'&&v.trust==='local-content-pinned');
 keys(v.repository,['repositoryId','commitSha','clean']);need(id(v.repository.repositoryId)&&/^[a-f0-9]{40}$/.test(v.repository.commitSha)&&v.repository.clean===true);
 need(Array.isArray(v.sources)&&v.sources.length>0&&v.sources.length<=10000);
 const ids:string[]=[];
 for(const s of v.sources){
  keys(s,['sourceId','kind','path','revision','contentSha256','language','format']);keys(s.revision,['kind','id']);
  need(id(s.sourceId)&&['code','document'].includes(s.kind)&&hash(s.contentSha256));
  need(typeof s.path==='string'&&s.path.length>0&&s.path.length<=512&&!s.path.startsWith('/')&&!/[\\\x00-\x1f]/.test(s.path)&&!s.path.split('/').some(x=>!x||x==='.'||x==='..'));
  need(typeof s.language==='string'&&s.language.length<=80&&['code','markdown','text'].includes(s.format));
  need(s.kind==='code'?s.format==='code'&&s.revision.kind==='git'&&s.revision.id===v.repository.commitSha:s.format!=='code'&&s.revision.kind==='content'&&s.revision.id===s.contentSha256);
  ids.push(s.sourceId);
 }
 need(canonicalJSON(ids)===canonicalJSON([...new Set(ids)].sort()));
 need(new Set(v.sources.map(s=>s.path)).size===v.sources.length);
 return freezeData(structuredClone(v));
}
// Called only on the manifest returned by the validating pinned snapshot worker.
export function snapshotView(result:any):SnapshotView {
 const m=result?.manifest;
 need(result?.kind==='snapshot'&&m&&sha256(canonicalJSON(m))===result.manifestSha256&&result.snapshotId==='ukg:'+result.manifestSha256);
 return validateSnapshotView({projectId:m.projectId,snapshotId:result.snapshotId,manifestSha256:result.manifestSha256,scopeHash:m.scopeHash,repository:m.repository,sources:m.sources.map(({sourceId,kind,path,revision,contentSha256,language,format}:SourceView)=>({sourceId,kind,path,revision,contentSha256,language,format})),completeness:m.completeness,trust:m.trust});
}
export function presentationFor(snapshot:SnapshotView,evidence:Evidence):KnowledgePresentation {
 const unsigned={version:1 as const,snapshot,packSha256:evidence.hash};
 return validatePresentation({...unsigned,sha256:sha256(canonicalJSON(unsigned))},evidence);
}
export function validatePresentation(value:unknown,evidence:Evidence):KnowledgePresentation {
 const v=value as KnowledgePresentation;keys(v,['version','snapshot','packSha256','sha256']);
 const snapshot=validateSnapshotView(v.snapshot),pack=knowledgeEvidence(evidence.knowledge).knowledge!;
 need(v.version===1&&v.packSha256===pack.packSha256&&hash(v.sha256));
 for(const field of ['projectId','snapshotId','manifestSha256','scopeHash'] as const)need(snapshot[field]===pack[field]);
 need(canonicalJSON(snapshot.sources.map(s=>s.sourceId))===canonicalJSON(pack.selectedSourceIds));
 for(const item of pack.items){const s=snapshot.sources.find(s=>s.sourceId===item.sourceId);need(s&&s.kind===item.entityKind&&s.contentSha256===item.sourceContentSha256);}
 const {sha256:digest,...unsigned}=v;need(sha256(canonicalJSON(unsigned))===digest);
 return freezeData(structuredClone(v));
}
