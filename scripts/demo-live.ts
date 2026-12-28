import {homedir} from 'node:os';
import {geminiInstallation,geminiPersonalPaths} from '../src/gemini.ts';
import {GROK_SETUP_SETTINGS,grokSetupStatus} from '../src/grok-setup.ts';
import {spawn} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {openSync,readFileSync,fstatSync,closeSync,constants,existsSync} from 'node:fs';
import {parseEnv} from 'node:util';
import type {AuthResult} from '../src/subscription-setup.ts';
import {subscriptionEnvironment} from '../src/provider-config.ts';

export type DemoCommand={file:string;args:string[];capture:boolean;timeoutMs:number;purpose?:'server'|'grok-setup'|'gemini-setup'};
export type DemoRunner=(command:DemoCommand,signal:AbortSignal)=>Promise<AuthResult>;
const root=fileURLToPath(new URL('../',import.meta.url));
const extraProviderSettings=['GEMINI_CLI_PATH','GEMINI_MODEL','GEMINI_AUTH_HOME','AGY_UNIFIED_LOGIN'] as const;
const knowledgeSettings=['SYNQO_KNOWLEDGE_PYTHON','SYNQO_KNOWLEDGE_REGISTRY','SYNQO_KNOWLEDGE_REQUEST_FILE','SYNQO_KNOWLEDGE_SNAPSHOT_DIR','SYNQO_KNOWLEDGE_EMBED_MODEL','SYNQO_KNOWLEDGE_MODEL_DIR','SYNQO_KNOWLEDGE_VECTOR_DIR'] as const;
// Read only named local settings for their owning child process.
// Never load .env into process.env or admit credential values/inference switches.
function localSettings(directory:string,source:NodeJS.ProcessEnv,names:readonly string[],label:string):Record<string,string>{
 let saved:NodeJS.ProcessEnv={},fd:number|undefined;
 try{fd=openSync(resolve(directory,'.env'),constants.O_RDONLY|constants.O_NOFOLLOW);const stat=fstatSync(fd);if(!stat.isFile()||stat.size>65536)throw Error('Invalid local configuration');saved=parseEnv(readFileSync(fd,'utf8'));}
 catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw Error('Cannot read local '+label+' configuration from .env. Use a regular file up to64KiB.');}
 finally{if(fd!==undefined)closeSync(fd);}
 return Object.fromEntries(names.flatMap(name=>{const value=source[name]??saved[name];return value===undefined?[]:[[name,value]];}));
}
export function localKnowledgeEnvironment(directory:string,source:NodeJS.ProcessEnv=process.env):Record<string,string>{return localSettings(directory,source,knowledgeSettings,'knowledge');}
export function localGrokEnvironment(directory:string,source:NodeJS.ProcessEnv=process.env):Record<string,string>{return localSettings(directory,source,GROK_SETUP_SETTINGS,'Grok');}
// Shell-free argv supports spaces and Windows npm paths. Never forward ambient API keys.
export function runDemoCommand(command:DemoCommand,signal:AbortSignal):Promise<AuthResult>{
 signal.throwIfAborted();
 return new Promise((resolveResult,reject)=>{
  const env={...subscriptionEnvironment(),KOINOUS_ENABLE_INFERENCE:'0',GROK_BUILD_ENABLE_INFERENCE:'0',KOINOUS_DISABLED_PROVIDERS:'grok'};
  // Search credentials belong only to the app server, never install/auth children.
  if(command.purpose==='server'&&process.env.BRAVE_SEARCH_API_KEY)Object.assign(env,{BRAVE_SEARCH_API_KEY:process.env.BRAVE_SEARCH_API_KEY});
  // Knowledge configuration belongs only to the app server, never install/auth children.
  if(command.purpose==='server'||command.purpose==='grok-setup')Object.assign(env,localGrokEnvironment(root));
  if(command.purpose==='server')Object.assign(env,localKnowledgeEnvironment(root));
  if(command.purpose==='server'||command.purpose==='gemini-setup')Object.assign(env,localSettings(root,process.env,extraProviderSettings,'Google'));
  // PORT is an optional launcher setting.
  if(process.env.PORT)Object.assign(env,{PORT:process.env.PORT});
  if(command.purpose==='server'&&process.env.npm_execpath)Object.assign(env,{SYNQO_SETUP_NPM_CLI:process.env.npm_execpath});
  const child=spawn(command.file,command.args,{cwd:root,env,shell:false,stdio:command.capture?['ignore','pipe','pipe']:'inherit'});
  let stdout='',stderr='',bytes=0,failed=false;
  let killTimer:ReturnType<typeof setTimeout>|undefined;
  // A managed setup can need up to150s for credential checks, stop, removal and inventory.
  const stop=()=>{failed=true;child.kill('SIGTERM');killTimer??=setTimeout(()=>child.kill('SIGKILL'),command.purpose==='grok-setup'||command.purpose==='server'&&command.args.some(a=>a==='--connect'||a==='--with-grok')?180000:command.purpose==='gemini-setup'||command.timeoutMs===0?10000:1000);};
  signal.addEventListener('abort',stop,{once:true});
  const timer=command.timeoutMs?setTimeout(stop,command.timeoutMs):undefined;
  const collect=(kind:'stdout'|'stderr',chunk:Buffer)=>{bytes+=chunk.length;if(bytes>65536){stop();return;}if(kind==='stdout')stdout+=chunk;else stderr+=chunk;};
  child.stdout?.on('data',chunk=>collect('stdout',chunk));child.stderr?.on('data',chunk=>collect('stderr',chunk));
  child.once('error',()=>{failed=true;});
  child.once('close',code=>{clearTimeout(timer);clearTimeout(killTimer);signal.removeEventListener('abort',stop);if(failed)reject(Error('Demo step stopped, timed out or failed to launch. No automatic retry.'));else resolveResult({code:code??1,stdout,stderr});});
  if(signal.aborted)stop();
 });
}
// Metadata-only availability. Neither this probe nor reuse certifies authentication.
export function configuredDemoProviders(directory=root,source:NodeJS.ProcessEnv=process.env){
 const grok=grokSetupStatus({...source,...localGrokEnvironment(directory,source)});
 const google=localSettings(directory,source,extraProviderSettings,'Google');let gemini=false;
 const home=source.HOME??homedir(),paths=geminiPersonalPaths(home);
 const cli=google.GEMINI_CLI_PATH??(existsSync(paths.cli)?paths.cli:resolve(home,'.local/bin/agy'));
 try{geminiInstallation(cli);gemini=true;}catch{/* Unavailable Google transport stays off until explicit setup. */}
 return {grok:grok.configured&&grok.credentialPresent,gemini};
}
export async function demoLive(args:string[],options:{run?:DemoRunner;signal?:AbortSignal;log?:(s:string)=>void;npmPath?:string;nodeVersion?:string;interactive?:boolean;configuredProviders?:()=>{grok:boolean;gemini:boolean}}={}){
 const log=options.log??console.log,run=options.run??runDemoCommand,signal=options.signal??new AbortController().signal;
 if(args.length===1&&args[0]==='--help'){log('npm run demo:live — installs pinned dependencies and opens guided account setup in an interactive terminal. Choose OpenAI, Claude, Grok and/or Gemini; reuse or connect your own accounts, then use the live UI. No model prompt until Start discussion. Grok downloads its verified private runtime automatically on macOS Apple Silicon; no manual VM configuration. Google uses the pinned Antigravity CLI, installed privately when needed. Google reuses the existing Antigravity account without a separate sign-in; its credential is read into a disposable isolated profile and deleted afterward. Registered KGs and saved sessions are preserved. Noninteractive startup checks existing OpenAI/Claude logins and reuses configured Grok/Google transports; authentication and model access remain unverified until explicit checks. Use -- --connect to request the wizard explicitly, -- --grok-connect for automatic Grok setup only, -- --grok-login for browser login only, -- --grok-status for metadata, -- --grok-check for authentication-only VM verification, or -- --gemini-check for Antigravity Google login status without login or a model prompt. Legacy -- --openai-only and -- --with-grok --with-gemini remain available. Requires Node 22.16+ and internet for installation. Ctrl+C cancels setup or stops the server.');return;}
 const grokAction=args.length===1&&['--grok-status','--grok-login','--grok-check','--grok-connect'].includes(args[0])?args[0].slice(7):undefined;
 const geminiCheck=args.length===1&&args[0]==='--gemini-check';
 const openaiOnly=args.includes('--openai-only');
 if(!grokAction&&!geminiCheck&&(new Set(args).size!==args.length||args.some(arg=>!['--openai-only','--with-grok','--with-gemini','--connect'].includes(arg))||(openaiOnly||args.includes('--connect'))&&args.length>1))throw Error('Use npm run demo:live, -- --connect, -- --openai-only, -- --with-grok --with-gemini, -- --grok-status, -- --grok-login, -- --grok-check, -- --grok-connect, -- --gemini-check, or -- --help.');
 const [major,minor]=(options.nodeVersion??process.versions.node).split('.').map(Number);
 if(!Number.isInteger(major)||major<22||(major===22&&minor<16))throw Error('Install Node.js 22.16 or newer (with npm), then retry.');
 const npmPath=options.npmPath??process.env.npm_execpath;
 if(!npmPath)throw Error('Start with npm run demo:live so the installed npm CLI can be located.');
 const step=async(command:DemoCommand)=>{signal.throwIfAborted();const result=await run(command,signal);signal.throwIfAborted();return result;};
 if(grokAction){const result=await step({file:process.execPath,args:['--experimental-strip-types','scripts/grok-personal-setup.ts',grokAction],capture:false,timeoutMs:grokAction==='status'?30000:1800000,purpose:'grok-setup'});if(result.code!==0)throw Error('Grok '+grokAction+' did not complete. Follow the setup message above; no model prompt was sent.');return;}
 if(geminiCheck){const result=await step({file:process.execPath,args:['--experimental-strip-types','scripts/gemini-auth-check.ts'],capture:false,timeoutMs:45000,purpose:'gemini-setup'});if(result.code!==0)throw Error('Gemini authentication was not verified. Follow the check message above; no model prompt was sent.');return;}
 log('Installing pinned dependencies with npm ci. Existing node_modules will be replaced. Grok off; inference disabled during setup.');
 if((await step({file:process.execPath,args:[npmPath,'ci','--include=dev','--include=optional'],capture:false,timeoutMs:600000})).code!==0)throw Error('Dependency installation failed. Check internet/registry access, then rerun npm run demo:live.');
 // The guarded server owns status checks and the available-provider roster.
 log('Preparing '+(openaiOnly?'Codex':'selected provider')+' account logins and starting the live UI; unavailable providers are skipped. Open the URL printed below. Start discussion uses account quota. Ctrl+C stops the server.');
 const guided=!args.length&&(options.interactive??process.stdin.isTTY);
 const configured=!args.length&&!guided?(options.configuredProviders??configuredDemoProviders)():{grok:false,gemini:false};
 const serverArgs=args.length?args:[...(configured.grok?['--with-grok']:[]),...(configured.gemini?['--with-gemini']:[])];
 if(serverArgs.includes('--with-grok')){
  log('Reusing configured Grok setup, or connecting it if incomplete; no model prompt.');
  if((await step({file:process.execPath,args:['--experimental-strip-types','scripts/grok-personal-setup.ts','reuse'],capture:false,timeoutMs:1800000,purpose:'grok-setup'})).code!==0)throw Error('Grok account setup did not complete. No app or discussion started.');
 }
 const result=await step({file:process.execPath,args:['--experimental-strip-types','scripts/start-real.ts','--enable-inference',...(guided?['--connect']:serverArgs)],capture:false,timeoutMs:0,purpose:'server'});
 if(result.code!==0)throw Error('Live demo server exited unsuccessfully. Check the message above; no automatic restart.');
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const controller=new AbortController();const stop=()=>controller.abort();
 process.on('SIGINT',stop);process.on('SIGTERM',stop);
 try{await demoLive(process.argv.slice(2),{signal:controller.signal});}
 catch(error){if(!controller.signal.aborted){console.error(error instanceof Error?error.message:'Demo startup failed.');process.exitCode=1;}}
 finally{process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);}
}
