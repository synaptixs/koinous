import {readFileSync} from 'node:fs';
import {canonicalJSON,sha256} from '../../src/published-pkg.ts';
import {knowledgeEvidence} from '../../src/knowledge-pack.ts';
import type {KnowledgePack} from '../../src/knowledge-pack.ts';
// Synthetic schema fixture; actual pinned worker is exercised separately.
export function knowledgeFixture(){
 const backend=JSON.parse(readFileSync(new URL('../../knowledge/runtime-pin.json',import.meta.url),'utf8')).backend;
 const text='export function cacheKey(input: string) { return input; }\n';
 const pack:KnowledgePack={contractVersion:'2.1.0',profile:'spine-hybrid-v1',projectId:'fixture',snapshotId:'ukg:'+'a'.repeat(64),manifestSha256:'b'.repeat(64),scopeHash:'c'.repeat(64),sourceContractVersion:'2.0.0',backend,selectedSourceIds:['source1'],query:'cacheKey',purpose:'enhancement',semantic:'none',legsUsed:['name','content','graph'],items:[{evidenceId:'e1',nativeEntityId:'ts:cache.cacheKey',sourceId:'source1',entityKind:'code',locator:{kind:'lines',startLine:1,endLine:1,anchor:''},text,textSha256:sha256(text),sourceContentSha256:sha256(text)}],origin:[{evidenceId:'e1',tool:'search_graph',role:'search',relatedToNativeEntityId:null}],omitted:[],counts:{returned:1,nativeReturned:1,total:null,truncated:null,limitReached:false,packLimited:false,internalVisited:null},coverage:{independentDocuments:false,internalTraversalBounded:false,retrievalExhaustive:null,selectedSourcesVerified:true},limits:{topK:8,deadlineMs:10000,maxPromptChars:18000,maxItems:20},contextTools:[],eligibleAsContext:true,packSha256:'',relationships:[],relationshipCounts:{totalLocated:0,unresolved:0,truncated:false}};
 const {packSha256:_,...unsigned}=pack;pack.packSha256=sha256(canonicalJSON(unsigned));
 return knowledgeEvidence(pack);
}
