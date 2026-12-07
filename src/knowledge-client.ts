import {readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {dirname,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {canonicalJSON} from './published-pkg.ts';
import {knowledgeEvidence} from './knowledge-pack.ts';
import type {Evidence} from './core.ts';
const exec=promisify(execFile);
export async function configuredKnowledge(env:NodeJS.ProcessEnv,signal?:AbortSignal):Promise<Evidence> {
 const python=env.SYNQO_KNOWLEDGE_PYTHON,registry=env.SYNQO_KNOWLEDGE_REGISTRY,requestFile=env.SYNQO_KNOWLEDGE_REQUEST_FILE;
 if(!python||!registry||!requestFile||![python,registry,requestFile].every(isAbsolute))throw Error('Knowledge grounding requires absolute SYNQO_KNOWLEDGE_PYTHON, SYNQO_KNOWLEDGE_REGISTRY and SYNQO_KNOWLEDGE_REQUEST_FILE paths; no fallback');
 signal?.throwIfAborted();
 const raw=await readFile(requestFile,{encoding:'utf8',signal});
 if(Buffer.byteLength(raw)>128*1024)throw Error('Knowledge request exceeds limit');
 const params=JSON.parse(raw);
 if(!params||!((params.contractVersion==='2.1.0'&&params.profile==='spine-hybrid-v1')||(params.contractVersion==='2.2.0'&&params.profile==='spine-hybrid-full-v1')||(params.contractVersion==='2.3.0'&&params.profile==='spine-hybrid-all-v1')))throw Error('Explicit supported knowledge contract/profile required');
 const [result]=await knowledgeWorker(env,[{id:'collaboration',method:'knowledge.retrieve',params}],signal);
 return checkedKnowledge(result,params);
}
export type KnowledgeRequest={id:string;method:'knowledge.describe'|'knowledge.snapshot'|'knowledge.retrieve';params:Record<string,unknown>};
export class FullKnowledgeLimitError extends Error {constructor(){super('Full knowledge evidence exceeded a process resource limit. Nothing was clipped or sent to a provider. Use a more focused query.');}}
const responseLimit=(r:KnowledgeRequest)=>r.method==='knowledge.snapshot'?2*1024*1024+4096:((r.params.contractVersion==='2.2.0'&&r.params.profile==='spine-hybrid-full-v1')||(r.params.contractVersion==='2.3.0'&&r.params.profile==='spine-hybrid-all-v1')||(r.params.contractVersion==='2.4.0'&&r.params.profile==='spine-hybrid-semantic-v1'))?16*1024*1024:256*1024;
export async function knowledgeWorker(env:NodeJS.ProcessEnv,requests:KnowledgeRequest[],signal?:AbortSignal):Promise<any[]> {
 const python=env.SYNQO_KNOWLEDGE_PYTHON,registry=env.SYNQO_KNOWLEDGE_REGISTRY;
 if(!python||!registry||![python,registry].every(isAbsolute)||requests.length<1||requests.length>9)throw Error('Knowledge runtime requires absolute operator configuration');
 signal?.throwIfAborted();
 const script=fileURLToPath(new URL('../scripts/knowledge/main.py',import.meta.url));
 // Fixed worker/argv, no shell, no provider credentials or ambient Python settings.
 const child=exec(python,['-I','-B',script,'serve','--registry',registry],{
  signal,timeout:30000,killSignal:'SIGTERM',maxBuffer:requests.reduce((size,r)=>size+responseLimit(r)+1,0),
  env:{PATH:`${dirname(process.execPath)}:/usr/bin:/bin`,SPINE_EMBED_MODEL:'none',KOINOUS_ENABLE_INFERENCE:'0',GROK_BUILD_ENABLE_INFERENCE:'0'}
 });
 const closed=new Promise<void>(resolve=>child.child.once('close',()=>resolve()));
 child.child.stdin!.on('error',()=>{});
 child.child.stdin!.end(requests.map(r=>JSON.stringify({jsonrpc:'2.0',...r})).join('\n')+'\n');
 let stdout:string;
 try{({stdout}=await child);}catch(cause){throw Error('Knowledge worker refused or did not finish; no provider dispatched',{cause});}
 finally{
  // Abort errors can arrive before the worker has cleaned its owned MCP group.
  let timer:ReturnType<typeof setTimeout>|undefined;
  const clean=await Promise.race([closed.then(()=>true),new Promise<boolean>(resolve=>{timer=setTimeout(()=>resolve(false),2500);})]);
  clearTimeout(timer);
  if(!clean){child.child.kill('SIGKILL');throw Error('Knowledge cleanup unverified; no provider dispatched');}
 }
 signal?.throwIfAborted();
 const rows=stdout.trim().split('\n');
 if(rows.length!==requests.length)throw Error('Invalid knowledge worker response');
 return rows.map((line,i)=>{
  if(Buffer.byteLength(line)>responseLimit(requests[i]))throw Error('Knowledge response exceeds limit');
  const reply=JSON.parse(line);
  if(reply.id===requests[i].id&&reply.jsonrpc==='2.0'&&reply.error?.data?.code==='LIMIT_EXCEEDED'&&((requests[i].params.contractVersion==='2.2.0'&&requests[i].params.profile==='spine-hybrid-full-v1')||(requests[i].params.contractVersion==='2.3.0'&&requests[i].params.profile==='spine-hybrid-all-v1')||(requests[i].params.contractVersion==='2.4.0'&&requests[i].params.profile==='spine-hybrid-semantic-v1')))throw new FullKnowledgeLimitError();
  if(reply.id!==requests[i].id||reply.jsonrpc!=='2.0'||reply.error||!reply.result)throw Error('Knowledge worker refused request');
  return reply.result;
 });
}
export function checkedKnowledge(result:any,params:any):Evidence {
 if(result?.kind!=='evidence'||result.modelsCalled!==0||result.diagnostics?.guard?.pinVerified!==true||result.diagnostics?.guard?.modelCallsAllowed!==false||JSON.stringify(result.diagnostics?.guard?.blockedAttempts)!=='[]')throw Error('Knowledge worker did not return guarded evidence');
 const evidence=knowledgeEvidence(result.pack);
 for(const field of ['contractVersion','profile','projectId','snapshotId','manifestSha256','scopeHash','query','purpose'] as const)if(evidence.knowledge![field]!==params[field])throw Error('Knowledge response scope differs from request');
 for(const [requestKey,packKey] of [['sourceIds','selectedSourceIds'],['limits','limits'],['context','contextTools'],['semantic','semantic']] as const)if(canonicalJSON(params[requestKey])!==canonicalJSON(evidence.knowledge![packKey]))throw Error('Knowledge response limits or source selection differ from request');
 return evidence;
}
