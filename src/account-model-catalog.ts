import {spawn,type ChildProcessWithoutNullStreams} from 'node:child_process';
import {mkdtempSync,mkdirSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {StringDecoder} from 'node:string_decoder';
import {geminiInstallation,cachedLogin,geminiSandbox} from './gemini.ts';
import {WorkerEgress} from './worker-egress.ts';
import {GrokVMLifecycle,vmConfig} from './grok-vm-lifecycle.ts';
import {personalGrokEnvironment} from './grok-setup.ts';
import {spawnIsolatedBuild} from './grok-build-vm.ts';
import type {ModelCatalog} from './model-catalog.ts';
export type AccountCatalogProvider='grok'|'gemini';
const unavailable=()=>Error('Account model catalog unavailable. Check your existing provider login and retry. No discussion or prompt was started.');
// Native metadata commands only: stdin never receives a user message or protocol session.
export async function collectModels(child:ChildProcessWithoutNullStreams,signal:AbortSignal,killGroup=false):Promise<string>{
 return await new Promise<string>((resolve,reject)=>{
  const decoder=new StringDecoder('utf8');let output='',bytes=0,failed=false,force:ReturnType<typeof setTimeout>|undefined;
  const kill=(kind:NodeJS.Signals)=>{try{if(killGroup&&child.pid)process.kill(-child.pid,kind);else child.kill(kind);}catch{/* closed */}};
  const stop=()=>{failed=true;kill('SIGTERM');force??=setTimeout(()=>kill('SIGKILL'),1000);};
  const timer=setTimeout(stop,60000);signal.addEventListener('abort',stop,{once:true});
  child.once('error',stop);child.stdin.on('error',stop);
  child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>1024*1024)stop();else output+=decoder.write(chunk);});
  child.stderr.on('data',chunk=>{bytes+=chunk.length;if(bytes>1024*1024)stop();});
  child.once('close',code=>{clearTimeout(timer);clearTimeout(force);signal.removeEventListener('abort',stop);if(killGroup)kill('SIGKILL');if(failed||signal.aborted||code!==0)reject(unavailable());else resolve(output+decoder.end());});
  if(signal.aborted)stop();
 });
}
export const ANTIGRAVITY_MODEL_HOSTS=['daily-cloudcode-pa.googleapis.com','cloudcode-pa.googleapis.com','oauth2.googleapis.com','www.googleapis.com'] as const;
export function antigravityCatalogSandbox(root:string,cli:string,port:number){
 // The pinned models command starts an in-process loopback listener. Outbound
 // access remains restricted to the authenticated broker; no helper/fork access.
 return geminiSandbox(root,cli,port)+`
(allow file-read* (literal "/private/etc/hosts") (literal "/etc/hosts"))
(allow file-read-metadata (literal "/private") (literal "/private/etc") (literal "/etc"))
(allow network-bind (local tcp4 "localhost:*"))
(allow network-inbound (local tcp4 "localhost:*"))
`;
}
export async function antigravityModels(signal:AbortSignal,options:{installation?:typeof geminiInstallation;project?:typeof cachedLogin}={}){
 signal.throwIfAborted();const installed=(options.installation??geminiInstallation)(),root=realpathSync(mkdtempSync(join(tmpdir(),'synqo-google-models-'))),broker=new WorkerEgress(ANTIGRAVITY_MODEL_HOSTS);
 try{
  for(const dir of ['home','workspace','tmp'])mkdirSync(join(root,dir),{mode:0o700});
  const auth=await (options.project??cachedLogin)(join(root,'home'),signal),proxy=await broker.start();signal.throwIfAborted();
  const child=spawn('/usr/bin/sandbox-exec',['-p',antigravityCatalogSandbox(root,installed.cli,proxy.port),installed.cli,'models'],{cwd:join(root,'workspace'),detached:true,shell:false,env:{HOME:join(root,'home'),PATH:'/usr/bin:/bin',LANG:'en_US.UTF-8',TMPDIR:join(root,'tmp'),AGY_CLI_DISABLE_AUTO_UPDATE:'1',AGY_CLI_FORCE_FILE_TOKEN_STORAGE:'1',AGY_UNIFIED_LOGIN:auth.session==='unified'?'true':'false',NO_BROWSER:'true',CI:'true',GODEBUG:'netdns=go',KOINOUS_ENABLE_INFERENCE:'0',GROK_BUILD_ENABLE_INFERENCE:'0',HTTPS_PROXY:proxy.url,HTTP_PROXY:proxy.url,https_proxy:proxy.url,http_proxy:proxy.url,NO_PROXY:'',no_proxy:''},stdio:['pipe','pipe','pipe']});
  child.stdin.end();return await collectModels(child,signal,true);
 }finally{await broker.close();rmSync(root,{recursive:true,force:true});}
}
export async function grokModels(signal:AbortSignal,options:{runtime?:Pick<GrokVMLifecycle,'prepare'|'assertReady'|'dispose'|'connection'>;launch?:typeof spawnIsolatedBuild}={}){
 signal.throwIfAborted();const env=personalGrokEnvironment();
 if(!options.runtime&&env.GROK_BUILD_RUNTIME!=='managed-vm')throw unavailable();
 const runtime=options.runtime??new GrokVMLifecycle(vmConfig(env));
 try{await runtime.prepare(signal);runtime.assertReady();signal.throwIfAborted();
  const child=(options.launch??spawnIsolatedBuild)('',60000,undefined,runtime.connection,'models');
  // Guest metadata mode closes native stdin and accepts no ACP/session frames.
  return await collectModels(child,signal);
 }finally{await runtime.dispose();}
}
export type AccountCatalogLoader=(provider:AccountCatalogProvider,signal:AbortSignal)=>Promise<ModelCatalog>;
export class AccountModelDiscovery<P extends string=AccountCatalogProvider>{
 private readonly checks=new Map<P,{abort:AbortController;task:Promise<ModelCatalog>}>();private stopped=false;private readonly load:(provider:P,signal:AbortSignal)=>Promise<ModelCatalog>;
 constructor(load:(provider:P,signal:AbortSignal)=>Promise<ModelCatalog>){this.load=load;}
 pending(){return this.checks.size>0;}
 async run(provider:P,signal:AbortSignal){
  if(this.stopped||this.checks.has(provider))throw unavailable();signal.throwIfAborted();
  const abort=new AbortController(),bounded=AbortSignal.any([signal,abort.signal,AbortSignal.timeout(provider==='grok'?300000:45000)]);
  const task=Promise.resolve().then(()=>this.load(provider,bounded));this.checks.set(provider,{abort,task});
  try{const catalog=await task;bounded.throwIfAborted();return catalog;}catch{throw unavailable();}finally{this.checks.delete(provider);}
 }
 async shutdown(){this.stopped=true;const checks=[...this.checks.values()];for(const check of checks)check.abort.abort();await Promise.allSettled(checks.map(check=>check.task));}
}
export async function accountModelCatalog(provider:AccountCatalogProvider,signal:AbortSignal):Promise<ModelCatalog>{
 if(!['grok','gemini'].includes(provider))throw unavailable();
 const raw=provider==='gemini'?await antigravityModels(signal):await grokModels(signal);signal.throwIfAborted();return parseAccountModels(provider,raw);
}
export function parseAccountModels(provider:AccountCatalogProvider,raw:string):ModelCatalog{
 if(raw.length>1024*1024||!['grok','gemini'].includes(provider))throw unavailable();
 const models:string[]=[],labels:Record<string,string>={};let omitted=0,section=false;
 for(const line of raw.replace(/\x1b\[[0-9;]*m/g,'').split('\n')){
  if(!line.trim())continue;
  let id:string,label:string;
  if(provider==='gemini'){
   const fields=line.split('\t');if(fields.length!==2)throw unavailable();
   [id,label]=fields as [string,string];
  }else{
   if(!section){if(line.trim()==='Available models:')section=true;else if(!/^You are logged in with grok\.com\.$|^Default model: [a-zA-Z0-9._:/-]+$/.test(line.trim()))throw unavailable();continue;}
   const match=/^\s+[*-] ([a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127})(?: \(default\))?\s*$/.exec(line);if(!match)throw unavailable();id=match[1]!;label=id;
  }
  if(!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(id)||!label.trim()||label.length>160||/[\x00-\x1f\x7f]/.test(label))throw unavailable();
  if(['auto','default'].includes(id.toLowerCase())){omitted++;continue;}
  if(!models.includes(id)){models.push(id);if(models.length<=200)labels[id]=label;}
 }
 if(!models.length)throw unavailable();
 return {provider,models:models.slice(0,200),labels,total:models.length,truncated:models.length>200,omitted,source:provider==='gemini'?'antigravity-account-catalog':'grok-account-catalog',availabilityVerified:false,inferencePerformed:false};
}
