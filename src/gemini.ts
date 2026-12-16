import {createHash} from 'node:crypto';
import {ANTIGRAVITY_VERSION,ANTIGRAVITY_SHA256} from './antigravity-install.ts';
import {StringDecoder} from 'node:string_decoder';
import {spawn} from 'node:child_process';
import {constants,openSync,closeSync,fstatSync,readFileSync,readSync,realpathSync,mkdtempSync,mkdirSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {dirname,join,isAbsolute} from 'node:path';
import type {Adapter,Reply,Round} from './core.ts';
import {ProviderFailure,tokenCount} from './provider-runtime.ts';
import {WorkerEgress} from './worker-egress.ts';

// Public Gemini identifiers remain stable for saved sessions and configuration.
export const GEMINI_CLI_PIN=ANTIGRAVITY_VERSION;
export const ANTIGRAVITY_TOKEN='.gemini/antigravity-cli/antigravity-oauth-token';
export function geminiPersonalPaths(home=process.env.HOME||homedir()){
 const base=join(home,'.local/share/synqo/gemini');return {base,cli:join(base,'agy-'+GEMINI_CLI_PIN),home:join(base,'antigravity-login')};
}
export function geminiInstallation(path=process.env.GEMINI_CLI_PATH||(existsSync(geminiPersonalPaths().cli)?geminiPersonalPaths().cli:join(process.env.HOME||homedir(),'.local/bin/agy'))){
 if(!isAbsolute(path))throw new ProviderFailure('configuration','GEMINI_CLI_PATH must be absolute');
 let fd:number|undefined;
 try{const cli=realpathSync(path);fd=openSync(cli,constants.O_RDONLY|constants.O_NOFOLLOW);const stat=fstatSync(fd);
  if(process.platform!=='darwin'||process.arch!=='arm64'||!stat.isFile()||stat.size>350*1024*1024)throw Error();
  const hash=createHash('sha256'),buffer=Buffer.alloc(256*1024);let size:number;while((size=readSync(fd,buffer,0,buffer.length,null))>0)hash.update(buffer.subarray(0,size));
  if(hash.digest('hex')!==ANTIGRAVITY_SHA256)throw Error();return {cli,root:dirname(cli)};
 }catch{throw new ProviderFailure('configuration',`Antigravity CLI ${GEMINI_CLI_PIN} is required. Use npm run demo:live to install the verified private binary, or point GEMINI_CLI_PATH at that pinned native executable. Gemini CLI is no longer supported.`);}
 finally{if(fd!==undefined)closeSync(fd);}
}
export const GEMINI_SETTINGS={agentMode:'',toolPermission:'strict',allowNonWorkspaceAccess:false,enableTerminalSandbox:true,disableSlashCommands:true,modelProvider:'',useG1Credits:false,statusLine:{enabled:false},title:{enabled:false},permissions:{allow:[],ask:[],deny:['command(*)','read_file(*)','write_file(*)','read_url(*)','execute_url(*)','mcp(*)']}};
export function geminiReply(output:unknown,requestedModel:string):Reply{
 const d=output as any;
 if(!d||d.error||d.status!=='SUCCESS'||typeof d.response!=='string'||!d.response.trim()||d.num_turns!==1)throw new ProviderFailure('provider_error','Antigravity returned no successful single-turn final response');
 if(d.model!==undefined&&d.model!==requestedModel)throw new ProviderFailure('protocol_violation','Antigravity reported a different model');
 return {text:d.response,requestedModel,...(typeof d.model==='string'?{model:d.model}:{}),sessionId:typeof d.conversation_id==='string'?d.conversation_id:undefined,usage:{inputTokens:tokenCount(d.usage?.input_tokens),outputTokens:tokenCount(d.usage?.output_tokens),reasoningTokens:tokenCount(d.usage?.thinking_tokens),cacheReadTokens:tokenCount(d.usage?.cache_read_tokens),usd:null}};
}
export function antigravityStream(output:string,model:string){
 let events:any[];try{events=output.trim().split('\n').map(line=>JSON.parse(line));}catch{throw new ProviderFailure('protocol_violation','Antigravity returned invalid stream JSON');}
 if(events.some(e=>!e||typeof e!=='object'||Array.isArray(e)))throw new ProviderFailure('protocol_violation','Antigravity returned an invalid stream event');
 if(events[0]?.event!=='init'||events.filter(e=>e.event==='init').length!==1||events[0].init?.model!==model||events.filter(e=>e.event==='result').length!==1||events.at(-1)?.event!=='result'||events.some(e=>!['init','step_update','result'].includes(e.event)||e.event==='step_update'&&(e.step_update?.tool_info||e.step_update?.tool_name||e.step_update?.subagent_info||!['user_input','agent_response','thinking','checkpoint'].includes(e.step_update?.type??e.step_update?.step_type))))throw new ProviderFailure('protocol_violation','Antigravity returned an unexpected event or tool action');
 return {...geminiReply(events.at(-1).result,model),model};
}
export function cachedLogin(target:string,source=process.env.GEMINI_AUTH_HOME||geminiPersonalPaths().home){
 let fd:number|undefined;
 try{fd=openSync(join(source,ANTIGRAVITY_TOKEN),constants.O_RDONLY|constants.O_NOFOLLOW);const stat=fstatSync(fd);if(!stat.isFile()||stat.size===0||stat.size>65536)throw Error();writeFileSync(join(target,'antigravity-oauth-token'),readFileSync(fd),{mode:0o600,flag:'wx'});}
 catch{throw new ProviderFailure('configuration','Connect Google through npm run demo:live first. Synqo needs its separate Antigravity login; it does not export your existing keychain credentials.');}
 finally{if(fd!==undefined)closeSync(fd);}
}
export function geminiSandbox(root:string,cli:string,port:number){
 if(process.platform!=='darwin')throw new ProviderFailure('configuration','Antigravity confinement currently requires macOS');
 if(!Number.isSafeInteger(port)||port<1024||port>65535)throw Error('Invalid Gemini broker port');
 const quote=(p:string)=>{if(!isAbsolute(p)||/[\x00-\x1f\x7f]/.test(p))throw Error('Invalid Gemini sandbox path');return JSON.stringify(realpathSync(p));};
 return `(version 1)
(deny default)
(import "dyld-support.sb")
(allow sysctl-read)
(allow process-exec (literal ${quote(cli)}))
(allow file-read* file-map-executable (literal ${quote(cli)})  (subpath "/usr/lib") (subpath "/System/Library") (subpath "/usr/share/icu"))
(allow file-read-metadata (path-ancestors ${quote(cli)}) (path-ancestors ${quote(root)}))
(allow file-read* file-write* (subpath ${quote(root)}))
(allow file-read* (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random"))
(allow network-outbound (remote tcp4 "localhost:${port}"))
`;
}
export type GeminiRun=(prompt:string,model:string,signal:AbortSignal)=>Promise<Reply>;
export async function runGemini(prompt:string,model:string,signal:AbortSignal,installation=geminiInstallation):Promise<Reply>{
 signal.throwIfAborted();
 if(process.env.KOINOUS_ENABLE_INFERENCE!=='1')throw new ProviderFailure('configuration','Inference is disabled');
 if(!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(model)||['auto','default'].includes(model.toLowerCase()))throw new ProviderFailure('configuration','Choose an explicit Gemini model ID');
 const installed=installation(),root=realpathSync(mkdtempSync(join(tmpdir(),'synqo-gemini-')));
 const broker=new WorkerEgress(['daily-cloudcode-pa.googleapis.com','cloudcode-pa.googleapis.com','oauth2.googleapis.com']);
 try{
  const home=join(root,'home'),login=join(home,'.gemini/antigravity-cli'),workspace=join(root,'workspace'),temp=join(root,'tmp');for(const dir of [home,login,workspace,temp])mkdirSync(dir,{recursive:true,mode:0o700});
  cachedLogin(login);const settings=join(root,'settings.json');writeFileSync(settings,JSON.stringify(GEMINI_SETTINGS),{mode:0o600});
  const proxy=await broker.start();signal.throwIfAborted();
  return await new Promise<Reply>((resolve,reject)=>{
   const child=spawn('/usr/bin/sandbox-exec',['-p',geminiSandbox(root,installed.cli,proxy.port),installed.cli,'--model',model,'--input-format','stream-json','--output-format','stream-json','--disable-slash-commands','--sandbox','--print-timeout','100s','--settings',settings,'--log-file',join(root,'cli.log')],{cwd:workspace,shell:false,detached:true,env:{HOME:home,PATH:'/usr/bin:/bin',TMPDIR:temp,TMP:temp,TEMP:temp,LANG:'en_US.UTF-8',AGY_CLI_DISABLE_AUTO_UPDATE:'1',AGY_CLI_FORCE_FILE_TOKEN_STORAGE:'1',NO_BROWSER:'true',OPENSSL_CONF:'/dev/null',HTTPS_PROXY:proxy.url,HTTP_PROXY:proxy.url,https_proxy:proxy.url,http_proxy:proxy.url,NO_PROXY:'',no_proxy:''},stdio:['pipe','pipe','pipe']});
   const decoder=new StringDecoder('utf8');let bytes=0,stdout='',failed=false;let force:ReturnType<typeof setTimeout>|undefined;
   const kill=(kind:NodeJS.Signals)=>{try{if(child.pid)process.kill(-child.pid,kind);}catch{/* already exited */}};
   const stop=()=>{failed=true;kill('SIGTERM');force??=setTimeout(()=>kill('SIGKILL'),500);};
   const timer=setTimeout(stop,110000);signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();
   child.once('error',stop);child.stdin.on('error',stop);
   child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>2*1024*1024)stop();else stdout+=decoder.write(chunk);});child.stderr.on('data',chunk=>{bytes+=chunk.length;if(bytes>2*1024*1024)stop();});
   child.once('close',code=>{clearTimeout(timer);clearTimeout(force);signal.removeEventListener('abort',stop);kill('SIGKILL');try{if(failed||signal.aborted||code!==0)throw new ProviderFailure('provider_error','Gemini stopped, failed or exceeded its bound. No replacement result was accepted.');resolve(antigravityStream(stdout+decoder.end(),model));}catch(error){reject(error);}});
   // stdin keeps task text out of argv, and does not expose a tool channel.
   child.stdin.end(JSON.stringify({event:'user',message:{content:prompt}})+'\n');
  });
 }finally{await broker.close();rmSync(root,{recursive:true,force:true});}
};
export class GeminiAdapter implements Adapter{
 readonly id='gemini' as const;
 private readonly model:string;private readonly invoke:GeminiRun;
 constructor(model:string,invoke:GeminiRun=runGemini){this.model=model;this.invoke=invoke;}
 run(prompt:string,_round:Round,signal:AbortSignal){return this.invoke(prompt,this.model,signal);}
}
