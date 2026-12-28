import {gunzipSync} from 'node:zlib';
import {constants,openSync,closeSync,fstatSync,readFileSync,existsSync,mkdirSync,mkdtempSync,rmSync,lstatSync,linkSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {isAbsolute,join,dirname} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {GROK_BUILD_SHA256,GROK_BUILD_VERSION,buildEnvironment} from './grok-build.ts';
import {grokEgressHosts} from './grok-egress-config.ts';
import {GrokVMLifecycle,vmConfig} from './grok-vm-lifecycle.ts';
import {authenticationPreflight,authenticationOnlySpawn} from '../scripts/grok-managed-auth-preflight.ts';
import {personalRuntimePaths,GROK_MACHINE_IMAGE,GROK_PERSONAL_HOSTS,installPersonalGrokRuntime} from './grok-runtime-install.ts';
// Paths and deployment configuration only. Never admit API keys, credential values,
// arbitrary auth helpers, endpoint overrides or inference switches from .env.
export const GROK_SETUP_SETTINGS=['GROK_TRANSPORT','GROK_BUILD_RUNTIME','GROK_BUILD_BINARY','GROK_BUILD_AUTH_HOME','GROK_BUILD_PODMAN','GROK_BUILD_LINUX_BINARY','GROK_BUILD_VM_IMAGE','GROK_BUILD_VM_IMAGE_SHA256','GROK_BUILD_VM','GROK_BUILD_EGRESS_HOSTS','GROK_BUILD_MODEL'] as const;
const pathNames=['GROK_BUILD_AUTH_HOME','GROK_BUILD_PODMAN','GROK_BUILD_LINUX_BINARY','GROK_BUILD_VM_IMAGE'] as const;
export function personalGrokEnvironment(source:NodeJS.ProcessEnv=process.env):NodeJS.ProcessEnv{
 const home=source.HOME??homedir();if(!isAbsolute(home))throw Error('Grok personal setup requires an absolute user home.');
 const base=join(home,'.local','share','synqo','grok');
 const runtime=personalRuntimePaths(base);
 return {...source,GROK_BUILD_BINARY:source.GROK_BUILD_BINARY??join(base,'bin','grok-'+GROK_BUILD_VERSION),GROK_BUILD_AUTH_HOME:source.GROK_BUILD_AUTH_HOME??join(base,'login'),GROK_BUILD_RUNTIME:source.GROK_BUILD_RUNTIME??'managed-vm',GROK_BUILD_PODMAN:source.GROK_BUILD_PODMAN??runtime.podman,GROK_BUILD_LINUX_BINARY:source.GROK_BUILD_LINUX_BINARY??runtime.binary,GROK_BUILD_VM_IMAGE:source.GROK_BUILD_VM_IMAGE??runtime.image,GROK_BUILD_VM_IMAGE_SHA256:source.GROK_BUILD_VM_IMAGE_SHA256??GROK_MACHINE_IMAGE.sha256,GROK_BUILD_EGRESS_HOSTS:source.GROK_BUILD_EGRESS_HOSTS??JSON.stringify(GROK_PERSONAL_HOSTS)};
}
export const GROK_LOGIN_URL='https://x.ai/cli/grok-'+GROK_BUILD_VERSION+'-macos-aarch64.gz';
export async function installPersonalGrokBinary(destination:string,signal:AbortSignal,fetcher:typeof fetch=fetch){
 if(process.platform!=='darwin'||process.arch!=='arm64')throw Error('Personal Grok setup requires macOS arm64.');
 signal.throwIfAborted();if(!isAbsolute(destination))throw Error('Grok CLI cache path must be absolute.');
 const downloadSignal=AbortSignal.any([signal,AbortSignal.timeout(120000)]);
 const response=await fetcher(GROK_LOGIN_URL,{signal:downloadSignal,redirect:'error'});if(!response.ok||!response.body)throw Error('Pinned Grok CLI download failed. No binary was installed.');
 const reader=response.body.getReader(),chunks:Uint8Array[]=[];let total=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>100*1024*1024)throw Error('Pinned Grok download exceeded its size bound.');chunks.push(value);}}finally{await reader.cancel();}
 const binary=gunzipSync(Buffer.concat(chunks),{maxOutputLength:256*1024*1024});if(createHash('sha256').update(binary).digest('hex')!==GROK_BUILD_SHA256)throw Error('Downloaded Grok CLI failed checksum verification. Nothing was installed.');
 signal.throwIfAborted();const parent=dirname(destination);mkdirSync(parent,{recursive:true,mode:0o700});const stat=lstatSync(parent);if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077)!==0)throw Error('Grok CLI cache must be private.');
 const temporary=mkdtempSync(join(parent,'.install-'));
 try{const file=join(temporary,'grok');const fd=openSync(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL,0o700);try{writeFileSync(fd,binary);}finally{closeSync(fd);}signal.throwIfAborted();linkSync(file,destination);}
 finally{rmSync(temporary,{recursive:true,force:true});}
}
function privateAuthFile(home:string){
 let fd:number|undefined;
 try{fd=openSync(join(home,'auth.json'),constants.O_RDONLY|constants.O_NOFOLLOW);const stat=fstatSync(fd);return stat.isFile()&&stat.size>0&&stat.size<=128*1024&&(stat.mode&0o077)===0;}
 catch{return false;}finally{if(fd!==undefined)closeSync(fd);}
}
export function grokSetupStatus(source:NodeJS.ProcessEnv=process.env){
 const env=personalGrokEnvironment(source);const missing:string[]=[];
 if((env.GROK_TRANSPORT||'build')!=='build')missing.push('GROK_TRANSPORT=build');
 const runtime=!env.GROK_BUILD_RUNTIME||env.GROK_BUILD_RUNTIME==='managed-vm'?'managed-vm':env.GROK_BUILD_RUNTIME==='vm'?'vm':'unsupported';
 if(!['managed-vm','vm'].includes(runtime))missing.push('GROK_BUILD_RUNTIME=managed-vm (or configured vm)');
 const names=runtime==='vm'?['GROK_BUILD_AUTH_HOME','GROK_BUILD_PODMAN']:pathNames;
 for(const name of names){const path=env[name];if(!path||!isAbsolute(path)||!existsSync(path))missing.push(name+' (existing absolute path)');}
 if(runtime==='managed-vm'&&!/^[a-f0-9]{64}$/.test(env.GROK_BUILD_VM_IMAGE_SHA256||''))missing.push('GROK_BUILD_VM_IMAGE_SHA256 (verified image hash)');
 if(runtime==='vm'&&!/^koinous-grok-[a-z0-9-]+$/.test(env.GROK_BUILD_VM||''))missing.push('GROK_BUILD_VM (dedicated koinous-grok-* VM)');
 try{if(!grokEgressHosts(JSON.parse(env.GROK_BUILD_EGRESS_HOSTS||'[]')).length)throw Error();}catch{missing.push('GROK_BUILD_EGRESS_HOSTS (nonempty JSON array of approved exact hosts)');}
 const credentialPresent=!!env.GROK_BUILD_AUTH_HOME&&isAbsolute(env.GROK_BUILD_AUTH_HOME)&&privateAuthFile(env.GROK_BUILD_AUTH_HOME);
 const loginMissing:string[]=[];if(!env.GROK_BUILD_BINARY||!isAbsolute(env.GROK_BUILD_BINARY)||!existsSync(env.GROK_BUILD_BINARY))loginMissing.push('GROK_BUILD_BINARY (existing absolute macOS '+GROK_BUILD_VERSION+' binary)');if(!env.GROK_BUILD_AUTH_HOME||!isAbsolute(env.GROK_BUILD_AUTH_HOME))loginMissing.push('GROK_BUILD_AUTH_HOME (absolute dedicated profile path)');
 return {loginMissing,runtime,configured:missing.length===0,missing,credentialPresent,authentication:'not-verified',inferencePerformed:false,browserLoginCommand:'npm run demo:live -- --grok-login',authenticationCheckCommand:'npm run demo:live -- --grok-check',expectedNativeLoginBinaryVersion:GROK_BUILD_VERSION};
}
export function requireGrokSetup(env:NodeJS.ProcessEnv=process.env){
 const status=grokSetupStatus(env);
 if(!status.configured||!status.credentialPresent)throw Error('Grok setup is incomplete. Run npm run demo:live -- --grok-status for details, then --grok-connect to install the private runtime and connect your account automatically. Clear partial advanced runtime overrides to use automatic setup. No model prompt was started.');
 return status;
}
export function grokLoginCommand(source:NodeJS.ProcessEnv=process.env){
 const env=personalGrokEnvironment(source);const binary=env.GROK_BUILD_BINARY,home=env.GROK_BUILD_AUTH_HOME;
 if(!binary||!home||!isAbsolute(binary)||!isAbsolute(home))throw Error('Set absolute GROK_BUILD_BINARY (pinned macOS '+GROK_BUILD_VERSION+') and GROK_BUILD_AUTH_HOME (dedicated private profile) in .env, then rerun --grok-login.');
 let fd:number|undefined;
 try{fd=openSync(binary,constants.O_RDONLY|constants.O_NOFOLLOW);const stat=fstatSync(fd);if(!stat.isFile()||stat.size>256*1024*1024||createHash('sha256').update(readFileSync(fd)).digest('hex')!==GROK_BUILD_SHA256)throw Error();}
 catch{throw Error('Grok login requires the pinned macOS '+GROK_BUILD_VERSION+' binary; verify GROK_BUILD_BINARY. It will not download or use an ambient CLI.');}finally{if(fd!==undefined)closeSync(fd);}
 mkdirSync(home,{recursive:true,mode:0o700});const stat=lstatSync(home);if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077)!==0)throw Error('GROK_BUILD_AUTH_HOME must be a private directory with mode0700.');
 return {file:binary,args:['login','--oauth'],home};
}
export type GrokLoginRunner=(command:ReturnType<typeof grokLoginCommand>,signal:AbortSignal)=>Promise<number>;
export const runGrokLogin:GrokLoginRunner=async(command,signal)=>{
 signal.throwIfAborted();const workspace=mkdtempSync(join(tmpdir(),'synqo-grok-login-'));
 try{return await new Promise<number>((resolve,reject)=>{
  const child=spawn(command.file,command.args,{cwd:workspace,env:{...buildEnvironment(command.home),KOINOUS_ENABLE_INFERENCE:'0',GROK_BUILD_ENABLE_INFERENCE:'0'},shell:false,detached:true,stdio:'inherit'});
  let failed=false,force:ReturnType<typeof setTimeout>|undefined;const kill=(kind:NodeJS.Signals)=>{try{if(child.pid)process.kill(-child.pid,kind);}catch{/* already exited */}};
  const stop=()=>{failed=true;kill('SIGTERM');force??=setTimeout(()=>kill('SIGKILL'),1000);};
  const timer=setTimeout(stop,300000);signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();child.once('error',stop);
  child.once('close',code=>{clearTimeout(timer);clearTimeout(force);signal.removeEventListener('abort',stop);kill('SIGKILL');if(failed)reject(Error('Grok browser login was cancelled, failed to launch or timed out.'));else resolve(code??1);});
 });}finally{rmSync(workspace,{recursive:true,force:true});}
};
export async function personalGrokSetup(action:string,signal:AbortSignal,options:{env?:NodeJS.ProcessEnv;login?:GrokLoginRunner;command?:typeof grokLoginCommand;check?:()=>Promise<void>;install?:(base:string,signal:AbortSignal)=>Promise<unknown>;log?:(message:string)=>void}={}){
 const source=options.env??process.env,env=personalGrokEnvironment(source);signal.throwIfAborted();
 if(action==='status')return grokSetupStatus(env);
 if(action==='reuse'){
  const status=grokSetupStatus(env);
  if(status.configured&&status.credentialPresent){
   options.log?.('Reusing the configured Grok private profile. Authentication and model access are unverified; use --grok-check for an explicit authentication-only check. No VM or prompt started.');
   return {...status,reused:true,browserLoginStarted:false};
  }
  return personalGrokSetup('connect',signal,options);
 }
 if(action==='connect'){
  // Advanced operator overrides remain explicit. Default setup owns every artifact.
  const override=['GROK_BUILD_PODMAN','GROK_BUILD_LINUX_BINARY','GROK_BUILD_VM_IMAGE','GROK_BUILD_VM_IMAGE_SHA256'].some(k=>source[k]!==undefined);
  if(!override)await (options.install??((base,signal)=>installPersonalGrokRuntime(base,signal,{log:options.log})))(join(source.HOME??homedir(),'.local/share/synqo/grok'),signal);
  if(!privateAuthFile(env.GROK_BUILD_AUTH_HOME!))await personalGrokSetup('login',signal,options);
  return personalGrokSetup('check',signal,{...options,env});
 }
 if(action==='login'){
  if(!env.GROK_BUILD_AUTH_HOME||!isAbsolute(env.GROK_BUILD_AUTH_HOME)||!env.GROK_BUILD_BINARY||!isAbsolute(env.GROK_BUILD_BINARY))throw Error('Grok login requires absolute binary and profile paths; run --grok-status.');
  if(!options.command&&source.GROK_BUILD_BINARY===undefined&&!existsSync(env.GROK_BUILD_BINARY!))await installPersonalGrokBinary(env.GROK_BUILD_BINARY!,signal);
  const command=(options.command??grokLoginCommand)(env);if(await (options.login??runGrokLogin)(command,signal)!==0)throw Error('Grok browser login did not complete; no API-key fallback or model request.');
  signal.throwIfAborted();if(!privateAuthFile(command.home))throw Error('Grok login did not create a private auth.json in the selected profile.');
  return {browserLogin:'completed',credentialPresent:true,authentication:'not-verified',inferencePerformed:false,next:'npm run demo:live -- --grok-check'};
 }
 if(action==='check'){
  requireGrokSetup(env);if((env.GROK_BUILD_RUNTIME||'managed-vm')!=='managed-vm')throw Error('--grok-check currently verifies managed-vm. Use the existing operator VM preflight for runtime=vm.');
  if(options.check)await options.check();else await authenticationPreflight(new GrokVMLifecycle(vmConfig(env)),signal,undefined,authenticationOnlySpawn([]));
  signal.throwIfAborted();return {authentication:'passed',inferencePerformed:false,next:'npm run demo:live -- --with-grok'};
 }
 throw Error('Choose Grok status, login, check, connect or reuse.');
}
