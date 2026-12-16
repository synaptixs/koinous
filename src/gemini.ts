import {StringDecoder} from 'node:string_decoder';
import {spawn} from 'node:child_process';
import {constants,openSync,closeSync,fstatSync,readFileSync,realpathSync,mkdtempSync,mkdirSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {dirname,join,isAbsolute} from 'node:path';
import type {Adapter,Reply,Round} from './core.ts';
import {ProviderFailure,tokenCount} from './provider-runtime.ts';
import {WorkerEgress} from './worker-egress.ts';

export const GEMINI_CLI_PIN='0.65.0';
// Explicit model IDs only. The CLI's auto model/fallback is not a selected model.
export function geminiPersonalPaths(home=process.env.HOME||homedir()){
 const base=join(home,'.local/share/synqo/gemini');return {base,cli:join(base,'cli/node_modules/@google/gemini-cli/bundle/gemini.js'),home:join(base,'login')};
}
export function geminiInstallation(path=process.env.GEMINI_CLI_PATH||(existsSync(geminiPersonalPaths().cli)?geminiPersonalPaths().cli:'/opt/homebrew/bin/gemini')){
 if(!isAbsolute(path))throw new ProviderFailure('configuration','GEMINI_CLI_PATH must be absolute');
 try{const cli=realpathSync(path),root=dirname(dirname(cli)),pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
  if(pkg.name!=='@google/gemini-cli'||pkg.version!==GEMINI_CLI_PIN||cli!==join(root,'bundle/gemini.js'))throw Error();
  return {cli,root};
 }catch{throw new ProviderFailure('configuration',`Install Google Gemini CLI ${GEMINI_CLI_PIN} and set GEMINI_CLI_PATH to its executable. Sign in with Google separately; no API-key fallback.`);}
}
export const GEMINI_SETTINGS={security:{auth:{selectedType:'oauth-personal',enforcedType:'oauth-personal'},disableYoloMode:true},tools:{core:[]},mcpServers:{},mcp:{allowed:[]},hooksConfig:{enabled:false},hooks:{},context:{fileName:[],includeDirectories:[]},general:{maxSessionTurns:1,enableAutoUpdate:false},telemetry:{enabled:false},experimental:{enableAgents:false},advanced:{autoConfigureMemory:false,ignoreLocalEnv:true}};
export function geminiReply(output:unknown,requestedModel:string):Reply{
 const d=output as any;
 if(!d||d.error||typeof d.response!=='string'||!d.response.trim())throw new ProviderFailure('provider_error','Gemini returned no successful final response');
 const models=d.stats?.models;
 if(!models||typeof models!=='object'||Array.isArray(models)||Object.keys(models).length!==1||!Object.hasOwn(models,requestedModel))throw new ProviderFailure('protocol_violation','Gemini model provenance differs from the explicitly selected model; response refused');
 if(d.stats?.tools?.totalCalls!==0)throw new ProviderFailure('protocol_violation','Gemini must report zero tool calls');
 const tokens=models[requestedModel]?.tokens;
 const candidates=tokenCount(tokens?.candidates),thoughts=tokenCount(tokens?.thoughts),outputTokens=candidates!==undefined&&thoughts!==undefined&&Number.isSafeInteger(candidates+thoughts)?candidates+thoughts:undefined;
 const usage={inputTokens:tokenCount(tokens?.prompt),outputTokens,cacheReadTokens:tokenCount(tokens?.cached),reasoningTokens:tokenCount(tokens?.thoughts),usd:null};
 return {text:d.response,model:requestedModel,requestedModel,sessionId:typeof d.session_id==='string'?d.session_id:undefined,usage};
}
export function cachedLogin(target:string,source=process.env.GEMINI_AUTH_HOME||(existsSync(join(geminiPersonalPaths().home,'.gemini/oauth_creds.json'))?geminiPersonalPaths().home:process.env.HOME||homedir())){
 // Copy only the already authorized Google login into an invocation-private home.
 // No global/project settings, extensions, hooks, MCP credentials or context files.
 for(const file of ['oauth_creds.json','google_accounts.json']){
  let fd:number|undefined;
  try{fd=openSync(join(source,'.gemini',file),constants.O_RDONLY|constants.O_NOFOLLOW);const stat=fstatSync(fd);if(!stat.isFile()||stat.size>65536)throw Error();writeFileSync(join(target,file),readFileSync(fd),{mode:0o600,flag:'wx'});}
  catch(error){if(file==='oauth_creds.json')throw new ProviderFailure('configuration','Gemini Google login is unavailable. Run gemini interactively and choose Sign in with Google, then retry.');if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  finally{if(fd!==undefined)closeSync(fd);}
 }
}
export function geminiSandbox(root:string,cliRoot:string,port:number){
 if(process.platform!=='darwin')throw new ProviderFailure('configuration','Gemini CLI confinement currently requires macOS');
 if(!Number.isSafeInteger(port)||port<1024||port>65535)throw Error('Invalid Gemini broker port');
 const quote=(p:string)=>{if(!isAbsolute(p)||/[\x00-\x1f\x7f]/.test(p))throw Error('Invalid Gemini sandbox path');return JSON.stringify(realpathSync(p));};
 const node=realpathSync(process.execPath),report=process.report.getReport() as {sharedObjects?:string[]};
 const libraries=(report.sharedObjects||[]).filter(p=>!p.startsWith('/usr/lib/')&&!p.startsWith('/System/')).map(p=>{const path=realpathSync(p);if(path!==node&&!path.endsWith('.dylib'))throw Error('Unsupported runtime dependency');return path;});
 return `(version 1)
(deny default)
(import "dyld-support.sb")
(allow sysctl-read)
(allow process-exec (literal ${quote(node)}))
(allow file-read* file-map-executable (literal ${quote(node)}) ${libraries.map(p=>`(literal ${quote(p)})`).join(' ')} (subpath ${quote(cliRoot)}) (subpath "/usr/lib") (subpath "/System/Library") (subpath "/usr/share/icu"))
(allow file-read-metadata (subpath "/opt/homebrew/opt") ${libraries.map(p=>`(subpath ${quote(dirname(p))}) (path-ancestors ${quote(p)})`).join(' ')} (path-ancestors ${quote(node)}) (path-ancestors ${quote(cliRoot)}) (path-ancestors ${quote(root)}))
(allow file-read* file-write* (subpath ${quote(root)}))
(allow file-read* (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random"))
(allow network-outbound (remote tcp4 "localhost:${port}"))
`;
}
export type GeminiRun=(prompt:string,model:string,signal:AbortSignal)=>Promise<Reply>;
export const runGemini:GeminiRun=async(prompt,model,signal)=>{
 signal.throwIfAborted();
 if(process.env.KOINOUS_ENABLE_INFERENCE!=='1')throw new ProviderFailure('configuration','Inference is disabled');
 if(!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(model)||['auto','default'].includes(model.toLowerCase()))throw new ProviderFailure('configuration','Choose an explicit Gemini model ID');
 const installed=geminiInstallation(),root=realpathSync(mkdtempSync(join(tmpdir(),'synqo-gemini-')));
 const broker=new WorkerEgress(['cloudcode-pa.googleapis.com','oauth2.googleapis.com']);
 try{
  const home=join(root,'home'),login=join(home,'.gemini'),workspace=join(root,'workspace'),temp=join(root,'tmp');for(const dir of [home,login,workspace,temp])mkdirSync(dir,{mode:0o700});
  cachedLogin(login);const settings=join(root,'settings.json');writeFileSync(settings,JSON.stringify(GEMINI_SETTINGS),{mode:0o600});
  const proxy=await broker.start();signal.throwIfAborted();
  return await new Promise<Reply>((resolve,reject)=>{
   const child=spawn('/usr/bin/sandbox-exec',['-p',geminiSandbox(root,installed.root,proxy.port),realpathSync(process.execPath),'--openssl-config=/dev/null',installed.cli,'--model',model,'--output-format','json','--extensions','none'],{cwd:workspace,shell:false,detached:true,env:{HOME:home,GEMINI_CLI_HOME:home,PATH:dirname(process.execPath),TMPDIR:temp,TMP:temp,TEMP:temp,LANG:'en_US.UTF-8',GEMINI_CLI_NO_RELAUNCH:'1',GEMINI_CLI_SYSTEM_SETTINGS_PATH:settings,NO_BROWSER:'true',OPENSSL_CONF:'/dev/null',HTTPS_PROXY:proxy.url,HTTP_PROXY:proxy.url,https_proxy:proxy.url,http_proxy:proxy.url,NO_PROXY:'',no_proxy:''},stdio:['pipe','pipe','pipe']});
   const decoder=new StringDecoder('utf8');let bytes=0,stdout='',failed=false;let force:ReturnType<typeof setTimeout>|undefined;
   const kill=(kind:NodeJS.Signals)=>{try{if(child.pid)process.kill(-child.pid,kind);}catch{/* already exited */}};
   const stop=()=>{failed=true;kill('SIGTERM');force??=setTimeout(()=>kill('SIGKILL'),500);};
   const timer=setTimeout(stop,110000);signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();
   child.once('error',stop);child.stdin.on('error',stop);
   child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>2*1024*1024)stop();else stdout+=decoder.write(chunk);});child.stderr.on('data',chunk=>{bytes+=chunk.length;if(bytes>2*1024*1024)stop();});
   child.once('close',code=>{clearTimeout(timer);clearTimeout(force);signal.removeEventListener('abort',stop);kill('SIGKILL');try{if(failed||signal.aborted||code!==0)throw new ProviderFailure('provider_error','Gemini stopped, failed or exceeded its bound. No replacement result was accepted.');resolve(geminiReply(JSON.parse(stdout+decoder.end()),model));}catch(error){reject(error);}});
   // stdin keeps task text out of argv, and does not expose a tool channel.
   child.stdin.end(prompt);
  });
 }finally{await broker.close();rmSync(root,{recursive:true,force:true});}
};
export class GeminiAdapter implements Adapter{
 readonly id='gemini' as const;
 private readonly model:string;private readonly invoke:GeminiRun;
 constructor(model:string,invoke:GeminiRun=runGemini){this.model=model;this.invoke=invoke;}
 run(prompt:string,_round:Round,signal:AbortSignal){return this.invoke(prompt,this.model,signal);}
}
