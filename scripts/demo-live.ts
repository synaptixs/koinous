import {GROK_SETUP_SETTINGS} from '../src/grok-setup.ts';
import {spawn} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {openSync,readFileSync,fstatSync,closeSync,constants} from 'node:fs';
import {parseEnv} from 'node:util';
import type {AuthResult} from '../src/subscription-setup.ts';
import {subscriptionEnvironment} from '../src/provider-config.ts';

export type DemoCommand={file:string;args:string[];capture:boolean;timeoutMs:number;purpose?:'server'|'grok-setup'};
export type DemoRunner=(command:DemoCommand,signal:AbortSignal)=>Promise<AuthResult>;
const root=fileURLToPath(new URL('../',import.meta.url));
const extraProviderSettings=['GEMINI_CLI_PATH','GEMINI_MODEL'] as const;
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
  if(command.purpose==='server'){Object.assign(env,localKnowledgeEnvironment(root));for(const key of extraProviderSettings)if(process.env[key])Object.assign(env,{[key]:process.env[key]});}
  // PORT is an optional launcher setting.
  if(process.env.PORT)Object.assign(env,{PORT:process.env.PORT});
  const child=spawn(command.file,command.args,{cwd:root,env,shell:false,stdio:command.capture?['ignore','pipe','pipe']:'inherit'});
  let stdout='',stderr='',bytes=0,failed=false;
  let killTimer:ReturnType<typeof setTimeout>|undefined;
  // A managed setup can need up to150s for credential checks, stop, removal and inventory.
  const stop=()=>{failed=true;child.kill('SIGTERM');killTimer??=setTimeout(()=>child.kill('SIGKILL'),command.purpose==='grok-setup'?180000:command.timeoutMs===0?10000:1000);};
  signal.addEventListener('abort',stop,{once:true});
  const timer=command.timeoutMs?setTimeout(stop,command.timeoutMs):undefined;
  const collect=(kind:'stdout'|'stderr',chunk:Buffer)=>{bytes+=chunk.length;if(bytes>65536){stop();return;}if(kind==='stdout')stdout+=chunk;else stderr+=chunk;};
  child.stdout?.on('data',chunk=>collect('stdout',chunk));child.stderr?.on('data',chunk=>collect('stderr',chunk));
  child.once('error',()=>{failed=true;});
  child.once('close',code=>{clearTimeout(timer);clearTimeout(killTimer);signal.removeEventListener('abort',stop);if(failed)reject(Error('Demo step stopped, timed out or failed to launch. No automatic retry.'));else resolveResult({code:code??1,stdout,stderr});});
  if(signal.aborted)stop();
 });
}
export async function demoLive(args:string[],options:{run?:DemoRunner;signal?:AbortSignal;log?:(s:string)=>void;npmPath?:string;nodeVersion?:string}={}){
 const log=options.log??console.log,run=options.run??runDemoCommand,signal=options.signal??new AbortController().signal;
 if(args.length===1&&args[0]==='--help'){log('npm run demo:live — installs pinned dependencies, checks personal/enterprise provider logins, skips unavailable providers, then starts the live UI. Reads local SYNQO_KNOWLEDGE_* paths from .env for the server only; explicit environment values take precedence. No automatic browser login or model calls until Start discussion. Sign in explicitly with npm run setup -- login codex or npm run setup -- login claude. Ctrl+C stops. Use -- --grok-status to check local prerequisites, -- --grok-login for explicit browser login, or -- --grok-check for authentication-only VM verification. Setup actions start no server or model discussion. Grok path/model/VM/egress settings are read from .env with environment precedence. Use -- --with-grok --with-gemini to expose those providers (no prompt at startup; Grok dispatch uses its managed VM). Gemini requires pinned local CLI and an existing Google login. Use -- --openai-only for two OpenAI models with one ChatGPT/Codex login (no Claude check). Requires Node 22.16+ and internet.');return;}
 const grokAction=args.length===1&&['--grok-status','--grok-login','--grok-check'].includes(args[0])?args[0].slice(7):undefined;
 const openaiOnly=args.includes('--openai-only');
 if(!grokAction&&(new Set(args).size!==args.length||args.some(arg=>!['--openai-only','--with-grok','--with-gemini'].includes(arg))||openaiOnly&&args.length>1))throw Error('Use npm run demo:live, -- --openai-only, -- --with-grok --with-gemini, -- --grok-status, -- --grok-login, -- --grok-check, or -- --help.');
 const [major,minor]=(options.nodeVersion??process.versions.node).split('.').map(Number);
 if(!Number.isInteger(major)||major<22||(major===22&&minor<16))throw Error('Install Node.js 22.16 or newer (with npm), then retry.');
 const npmPath=options.npmPath??process.env.npm_execpath;
 if(!npmPath)throw Error('Start with npm run demo:live so the installed npm CLI can be located.');
 const step=async(command:DemoCommand)=>{signal.throwIfAborted();const result=await run(command,signal);signal.throwIfAborted();return result;};
 if(grokAction){const result=await step({file:process.execPath,args:['--experimental-strip-types','scripts/grok-personal-setup.ts',grokAction],capture:false,timeoutMs:grokAction==='status'?30000:600000,purpose:'grok-setup'});if(result.code!==0)throw Error('Grok '+grokAction+' did not complete. Follow the setup message above; no model prompt was sent.');return;}
 log('Installing pinned dependencies with npm ci. Existing node_modules will be replaced. Grok off; inference disabled during setup.');
 if((await step({file:process.execPath,args:[npmPath,'ci','--include=dev','--include=optional'],capture:false,timeoutMs:600000})).code!==0)throw Error('Dependency installation failed. Check internet/registry access, then rerun npm run demo:live.');
 // The guarded server owns status checks and the available-provider roster.
 log('Checking '+(openaiOnly?'Codex':'OpenAI/Claude')+' account logins and starting the live UI; unavailable providers are skipped. Open the URL printed below. Start discussion uses account quota. Ctrl+C stops the server.');
 const result=await step({file:process.execPath,args:['--experimental-strip-types','scripts/start-real.ts','--enable-inference',...args],capture:false,timeoutMs:0,purpose:'server'});
 if(result.code!==0)throw Error('Live demo server exited unsuccessfully. Check the message above; no automatic restart.');
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const controller=new AbortController();const stop=()=>controller.abort();
 process.on('SIGINT',stop);process.on('SIGTERM',stop);
 try{await demoLive(process.argv.slice(2),{signal:controller.signal});}
 catch(error){if(!controller.signal.aborted){console.error(error instanceof Error?error.message:'Demo startup failed.');process.exitCode=1;}}
 finally{process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);}
}
