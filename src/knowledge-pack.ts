import {readFileSync} from 'node:fs';
import {canonicalJSON,sha256} from './published-pkg.ts';
import type {Evidence,Session} from './core.ts';

export type KnowledgeIdentity={snapshotId:string;packSha256:string};
export type KnowledgeItem={evidenceId:string;nativeEntityId:string;sourceId:string;entityKind:'code'|'document';locator:{kind:'lines'|'section';startLine:number;endLine:number;anchor:string};text:string;textSha256:string;sourceContentSha256:string};
export type KnowledgePack=KnowledgeIdentity&{contractVersion:'2.1.0'|'2.2.0'|'2.3.0'|'2.4.0';profile:'spine-hybrid-v1'|'spine-hybrid-full-v1'|'spine-hybrid-all-v1'|'spine-hybrid-semantic-v1';projectId:string;manifestSha256:string;scopeHash:string;sourceContractVersion:'2.0.0';backend:{distribution:string;version:string;knowledgeFingerprint:string};selectedSourceIds:string[];query:string;purpose:string;semantic:'none'|'BAAI/bge-small-en-v1.5@5c38ec7c';embedding?:Record<string,string|number>;legsUsed:string[];items:KnowledgeItem[];origin:Array<{evidenceId:string;tool:string;role:string;relatedToNativeEntityId:string|null}>;omitted:Array<{nativeEntityId:string;reason:string}>;counts:{returned:number;nativeReturned:number;total:null|number;truncated:null|boolean;limitReached:boolean;packLimited:boolean;internalVisited:null;nativeDocuments?:{returned:number;total:number|null;truncated:boolean|null}};coverage:{independentDocuments:false;internalTraversalBounded:false;retrievalExhaustive:null;selectedSourcesVerified:true;rankingComplete?:true};limits:{topK:number;deadlineMs:number;maxPromptChars:number;maxItems:number};contextTools:string[];eligibleAsContext:boolean;relationships:Array<{from:string;to:string;kind:string;sourceId:string;line:number;endLine:number|null}>;relationshipCounts:{totalLocated:number;unresolved:number;truncated:boolean}};
type Spec={ [key:string]:any };
let contract:{defs:Record<string,Spec>;fullDefs:Record<string,Spec>;allDefs:Record<string,Spec>;semanticDefs:Record<string,Spec>;backends:KnowledgePack['backend'][]}|undefined;
function knowledgeContract(){
 if(!contract){
  const common=JSON.parse(readFileSync(new URL('../knowledge/knowledge-contract.schema.json',import.meta.url),'utf8'));
  const consumer=JSON.parse(readFileSync(new URL('../knowledge/consumer-contract.schema.json',import.meta.url),'utf8'));
  const full=JSON.parse(readFileSync(new URL('../knowledge/full-consumer-contract.schema.json',import.meta.url),'utf8'));
  const all=JSON.parse(readFileSync(new URL('../knowledge/all-consumer-contract.schema.json',import.meta.url),'utf8'));
  const semantic=JSON.parse(readFileSync(new URL('../knowledge/semantic-consumer-contract.schema.json',import.meta.url),'utf8'));
  const pin=JSON.parse(readFileSync(new URL('../knowledge/runtime-pin.json',import.meta.url),'utf8'));
  contract={defs:{...common.$defs,...consumer.$defs},fullDefs:{...common.$defs,...full.$defs},allDefs:{...common.$defs,...all.$defs},semanticDefs:{...common.$defs,...semantic.$defs},backends:[pin.backend,...(pin.compatibleSavedBackends??[])]};
 }
 return contract;
}
const reject=():never=>{throw Error('Invalid immutable knowledge pack');};
const need=(ok:unknown)=>{if(!ok)reject();};

// Interpret only the closed subset already used by the owning knowledge schemas.
// Unknown schema keywords fail closed rather than silently weakening validation.
function validate(value:any,spec:Spec,defs=knowledgeContract().defs):void {
 const supported=['$ref','const','enum','type','properties','required','additionalProperties','items','maxItems','uniqueItems','minLength','maxLength','pattern','minimum','maximum','anyOf'];
 need(Object.keys(spec).every(k=>supported.includes(k)));
 if(spec.$ref){const name=spec.$ref.split('/').at(-1);need(spec.$ref.startsWith('#/$defs/')&&Object.hasOwn(defs,name));return validate(value,defs[name],defs);}
 if('const' in spec)need(canonicalJSON(value)===canonicalJSON(spec.const));
 if(spec.enum)need(spec.enum.some((x:unknown)=>canonicalJSON(x)===canonicalJSON(value)));
 if(spec.anyOf)need(spec.anyOf.some((s:Spec)=>{try{validate(value,s,defs);return true;}catch{return false;}}));
 if(!spec.type)return;
 if(spec.type==='null')need(value===null);
 else if(spec.type==='boolean')need(typeof value==='boolean');
 else if(spec.type==='string'){
  need(typeof value==='string');const length=[...value].length;
  need(length>=(spec.minLength??0)&&length<=(spec.maxLength??Infinity)&&(!spec.pattern||new RegExp(spec.pattern,'u').test(value)));
 }else if(spec.type==='integer')need(Number.isSafeInteger(value)&&value>=(spec.minimum??-Infinity)&&value<=(spec.maximum??Infinity));
 else if(spec.type==='array'){
  need(Array.isArray(value)&&value.length<=(spec.maxItems??Infinity));
  if(spec.uniqueItems)need(new Set(value.map(canonicalJSON)).size===value.length);
  value.forEach((x:unknown)=>validate(x,spec.items,defs));
 }else if(spec.type==='object'){
  need(value&&typeof value==='object'&&!Array.isArray(value));
  need((spec.required??[]).every((k:string)=>Object.hasOwn(value,k)));
  for(const [k,v] of Object.entries(value)){const own=Object.hasOwn(spec.properties,k);need(own||spec.additionalProperties!==false);if(own)validate(v,spec.properties[k],defs);}
 }else reject();
}
export function knowledgeProjection(pack:KnowledgePack){
 const {snapshotId,packSha256,profile,items,origin,coverage,counts,scopeHash,contextTools,relationships,relationshipCounts}=pack;
 return {snapshotId,packSha256,profile,items,origin,coverage,counts,scopeHash,contextTools,relationships,relationshipCounts,...(pack.profile==='spine-hybrid-semantic-v1'?{semantic:pack.semantic,embedding:pack.embedding}:{})};
}
export function validateKnowledgePack(value:unknown):KnowledgePack {
 const semantic=(value as any)?.contractVersion==='2.4.0'&&(value as any)?.profile==='spine-hybrid-semantic-v1';
 const all=semantic||(value as any)?.contractVersion==='2.3.0'&&(value as any)?.profile==='spine-hybrid-all-v1';
 const full=all||((value as any)?.contractVersion==='2.2.0'&&(value as any)?.profile==='spine-hybrid-full-v1'),defs=semantic?knowledgeContract().semanticDefs:all?knowledgeContract().allDefs:full?knowledgeContract().fullDefs:knowledgeContract().defs;
 need(Buffer.byteLength(JSON.stringify(value))<=(full?16*1024*1024:256*1024));validate(value,defs.ConsumerPack,defs);
 const pack=value as KnowledgePack,{packSha256,...unsigned}=pack;
 need(sha256(canonicalJSON(unsigned))===packSha256&&knowledgeContract().backends.some(backend=>canonicalJSON(pack.backend)===canonicalJSON(backend)));
 need(!full||!pack.omitted.some(x=>x.reason==='pack-budget'));
 if(all)need(pack.counts.total===pack.counts.nativeReturned&&pack.counts.truncated===false&&pack.counts.limitReached===false);
 if(full){const docs=pack.counts.nativeDocuments!;need(docs.total===null||docs.total>=docs.returned);need(docs.truncated===(docs.total===null?null:docs.total>docs.returned));}
 need(pack.counts.returned===pack.items.length&&pack.items.length<=pack.limits.maxItems&&pack.counts.nativeReturned<=pack.limits.topK);
 need(pack.eligibleAsContext===(pack.items.length>0)&&pack.counts.packLimited===pack.omitted.some(x=>x.reason==='pack-budget'));
 need(new Set(pack.items.map(i=>i.evidenceId)).size===pack.items.length&&new Set(pack.items.map(i=>i.nativeEntityId)).size===pack.items.length);
 need(canonicalJSON(pack.origin.map(i=>i.evidenceId))===canonicalJSON(pack.items.map(i=>i.evidenceId)));
 for(const i of pack.items)need(sha256(i.text)===i.textSha256&&i.locator.endLine>=i.locator.startLine&&pack.selectedSourceIds.includes(i.sourceId));
 need(canonicalJSON(knowledgeProjection(pack)).length<=pack.limits.maxPromptChars);
 return pack;
}
export function knowledgeEvidence(value:unknown):Evidence {
 const pack=validateKnowledgePack(value);
 need(pack.eligibleAsContext);
 return {snapshotId:pack.snapshotId,hash:pack.packSha256,source:'file',knowledge:pack,
  items:pack.items.map(i=>({id:i.evidenceId,uri:`ukg:${pack.scopeHash}/${i.sourceId}#L${i.locator.startLine}-L${i.locator.endLine}`,text:i.text}))};
}
export function freezeData<T>(value:T):T {
 if(value&&typeof value==='object'){Object.values(value).forEach(freezeData);Object.freeze(value);}return value;
}
export function pinEvidence(s:Session,value:Evidence):void {
 const copy=structuredClone(value);
 if(copy.knowledge){const expected=knowledgeEvidence(copy.knowledge);need(canonicalJSON(expected)===canonicalJSON(copy));knowledgePrompt(copy);}
 Object.defineProperty(s,'evidence',{value:freezeData(copy),enumerable:true,writable:false,configurable:false});
}
export function knowledgePrompt(evidence:Evidence):string {
 need(evidence.knowledge);const prompt=canonicalJSON({...knowledgeProjection(evidence.knowledge!),omitted:evidence.knowledge!.omitted});
 need(prompt.length<=Math.min(evidence.knowledge!.profile!=='spine-hybrid-v1'?8*1024*1024:18000,evidence.knowledge!.limits.maxPromptChars));return prompt;
}
