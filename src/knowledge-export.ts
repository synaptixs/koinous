import type {Session} from './core.ts';
import {canonicalJSON} from './published-pkg.ts';
import {validatePresentation} from './knowledge-view.ts';
import {knowledgeEvidence} from './knowledge-pack.ts';

export const EXPORT_LIMIT=4*1024*1024;
export function boundedExport(text:string,full=false){const limit=full?128*1024*1024:EXPORT_LIMIT;if(Buffer.byteLength(text)>limit)throw Error('Export exceeds the '+(full?'128':'4')+' MiB limit; no excerpts were omitted.');return text;}
export function savedKnowledge(s:Session){
 if(!s.evidence?.knowledge)return null;
 const evidence=knowledgeEvidence(s.evidence.knowledge);
 const presentation=s.knowledgePresentation?validatePresentation(s.knowledgePresentation,evidence):null;
 return {version:1,evidence,presentation};
}
const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function knowledgeAppendix(s:Session){
 const view=savedKnowledge(s);if(!view)return '';
 const pack=view.evidence.knowledge!;
 const data=canonicalJSON(view);let fenceLength=3;for(const match of data.matchAll(/`+/g))fenceLength=Math.max(fenceLength,match[0].length+1);const fence='`'.repeat(fenceLength);
 return '\n## Saved knowledge and citation index\n\nIncludes private selected excerpts and recorded provenance. References establish availability, not truth.\n\n'+pack.items.map((i,n)=>`${n+1}. ${i.evidenceId} · ${i.sourceId} · lines ${i.locator.startLine}–${i.locator.endLine}`).join('\n')+'\n\n'+fence+'json\n'+data+'\n'+fence+'\n';
}
export function standaloneReport(s:Session,report:string){
 const view=savedKnowledge(s),pack=view?.evidence.knowledge;
 const anchor=(id:string)=>'evidence-'+(pack?.items.findIndex(i=>i.evidenceId===id)??-1);
 const links=(ids:readonly string[]=[],identity:{snapshotId?:string;packSha256?:string}={snapshotId:pack?.snapshotId,packSha256:pack?.packSha256})=>ids.map(id=>pack?.snapshotId===identity.snapshotId&&(identity.packSha256===undefined||pack?.packSha256===identity.packSha256)&&pack?.items.some(i=>i.evidenceId===id)?`<a href="#${anchor(id)}">${esc(id)}</a>`:`${esc(id)} (unavailable)`).join(', ')||'No references';
 const groups=s.targeted?[
  ...(['draft','final'] as const).flatMap(stage=>(s.targeted?.[stage]?.claims??[]).map(c=>({label:stage+' '+c.id,text:c.text,identity:s.targeted?.[stage]?.knowledge??{},ids:'evidenceIds' in c?c.evidenceIds as string[]:[]}))),
  ...(s.targeted.review?.findings??[]).map(f=>({label:'finding '+f.id,text:f.failureScenario,identity:s.targeted?.review?.knowledge??{},ids:'evidenceIds' in f?f.evidenceIds as string[]:[]}))
 ]:(s.outcome?.claimAssessment?.checks??[]).map(c=>({label:c.agent+'/'+c.claim.id,text:c.claim.text,identity:{snapshotId:c.claim.snapshotId},ids:c.claim.evidenceIds}));
 const citations=pack?`<section><h2>Knowledge citations</h2><p>References establish availability, not truth. Associated documents only; independent prose-only retrieval and strict internal traversal bounds are unsupported. Total relevant matches unknown.</p>${groups.map(c=>`<p><strong>${esc(c.label)}</strong> ${esc(c.text)} — ${links(c.ids,c.identity)}</p>`).join('')}<nav aria-label="Evidence index">${pack.items.map(i=>links([i.evidenceId])).join(' · ')}</nav>${pack.items.map((i,n)=>{
  const source=view?.presentation?.snapshot.sources.find(s=>s.sourceId===i.sourceId);
  return `<article id="evidence-${n}"><h3>${esc(i.evidenceId)}</h3><p>${esc(source?.path??'Source path not recorded')} · ${esc(i.sourceId)} · revision ${esc(source?.revision.id??'not recorded')} · lines ${i.locator.startLine}–${i.locator.endLine} ${esc(i.locator.anchor)}</p><pre>${esc(i.text)}</pre><p>Excerpt SHA-256: ${esc(i.textSha256)}</p></article>`;
 }).join('')}<details><summary>Complete saved pack and provenance</summary><pre>${esc(canonicalJSON(view))}</pre></details></section>`:'';
 return boundedExport(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>Synqo saved discussion</title><style>body{font:16px system-ui,sans-serif;max-width:70rem;margin:2rem auto;padding:0 1rem;color:#172638;background:#fff}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:1rem;background:#f1f5f9}article{border-top:1px solid #bbc;padding:1rem 0;scroll-margin:1rem}a{color:#1455a0}p{overflow-wrap:anywhere}summary{cursor:pointer}</style><body><h1>Synqo saved discussion</h1><p>Includes selected private excerpts and recorded provenance. Session ${esc(s.id)} · ${esc(s.status)}</p>${citations}<h2>Recorded report</h2><pre>${esc(report)}</pre></body></html>`,!!pack&&pack.profile!=='spine-hybrid-v1');
}
