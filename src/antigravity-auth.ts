import {spawn,type ChildProcessByStdio,type SpawnOptionsWithoutStdio} from 'node:child_process';
import {constants,openSync,readFileSync,closeSync,fstatSync,mkdirSync,writeFileSync,lstatSync} from 'node:fs';
import type {Readable} from 'node:stream';
import {homedir} from 'node:os';
import {dirname,join} from 'node:path';
import {ProviderFailure} from './provider-runtime.ts';

export type AntigravitySession='legacy'|'unified';
export type AntigravityKeychainReader=(session:AntigravitySession,signal:AbortSignal)=>Promise<Buffer|null>;
const limit=65536;
function failure(){return new ProviderFailure('configuration','Existing Antigravity login could not be reused safely. Check your account with agy login --status and keychain access, then retry. Synqo did not start another sign-in or model prompt.');}
// Synqo owns this reader. The sandboxed CLI never gains keychain/helper access.
// Read exactly the active Antigravity item; no listing, writes, deletes or account fallback.
type KeychainLaunch=(args:string[],options:SpawnOptionsWithoutStdio)=>ChildProcessByStdio<null,Readable,Readable>;
const keychainLaunch:KeychainLaunch=(args,options)=>spawn('/usr/bin/security',args,{...options,stdio:['ignore','pipe','pipe']});
export async function readAntigravityKeychain(session:AntigravitySession,signal:AbortSignal,launch:KeychainLaunch=keychainLaunch):Promise<Buffer|null>{
 signal.throwIfAborted();if(process.platform!=='darwin')throw failure();
 return new Promise((resolve,reject)=>{
  const child=launch(['find-generic-password','-s','gemini','-a',session==='unified'?'antigravity-unified':'antigravity','-w'],{shell:false,detached:true,env:{HOME:process.env.HOME||homedir(),PATH:'/usr/bin:/bin',LANG:'en_US.UTF-8'}});
  const chunks:Buffer[]=[];let bytes=0,failed=false,force:ReturnType<typeof setTimeout>|undefined;
  const kill=(kind:NodeJS.Signals)=>{try{if(child.pid)process.kill(-child.pid,kind);}catch{/* closed */}};
  const stop=()=>{failed=true;kill('SIGTERM');force??=setTimeout(()=>kill('SIGKILL'),500);};
  const timer=setTimeout(stop,10000);signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();child.once('error',stop);
  child.stdout.on('data',(part:Buffer)=>{bytes+=part.length;if(bytes>limit*2)stop();else chunks.push(part);});
  child.stderr.on('data',(part:Buffer)=>{bytes+=part.length;if(bytes>limit*2)stop();});
  child.once('close',code=>{
   clearTimeout(timer);clearTimeout(force);signal.removeEventListener('abort',stop);kill('SIGKILL');
   try{if(failed||signal.aborted)throw failure();if(code===44){resolve(null);return;}if(code!==0)throw failure();resolve(Buffer.concat(chunks));}
   catch{reject(failure());}finally{for(const chunk of chunks)chunk.fill(0);}
  });
 });
};
function regular(path:string,max:number,optional=false):Buffer|null{
 let fd:number|undefined;
 try{fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);const stat=fstatSync(fd);if(!stat.isFile()||stat.size>max||(typeof process.getuid==='function'&&stat.uid!==process.getuid()))throw failure();return readFileSync(fd);}
 catch(error){if(optional&&(error as NodeJS.ErrnoException).code==='ENOENT')return null;throw failure();}
 finally{if(fd!==undefined)closeSync(fd);}
}
function credential(raw:Buffer,session:AntigravitySession){
 const text=raw.toString('utf8').trim(),prefix='go-keyring-base64:';let bytes:Buffer;
 if(text.startsWith(prefix)){
  const body=text.slice(prefix.length);if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(body))throw failure();bytes=Buffer.from(body,'base64');
 }else bytes=Buffer.from(text,'utf8');
 try{if(!bytes.length||bytes.length>limit)throw failure();const parsed=JSON.parse(bytes.toString('utf8'));if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||(session==='unified'?parsed.unified!==true:parsed.unified===true))throw failure();return bytes;}
 catch{bytes.fill(0);throw failure();}
}
function put(home:string,relative:string,data:Buffer|string){const path=join(home,relative);mkdirSync(dirname(path),{recursive:true,mode:0o700});writeFileSync(path,data,{mode:0o600,flag:'wx'});}
export async function projectAntigravityLogin(home:string,signal:AbortSignal,options:{sourceHome?:string;unifiedLogin?:string;readKeychain?:AntigravityKeychainReader;fileOnly?:boolean}={}){
 signal.throwIfAborted();const target=lstatSync(home);if(!target.isDirectory()||target.isSymbolicLink()||(target.mode&0o077)!==0)throw failure();
 const source=options.sourceHome??process.env.GEMINI_AUTH_HOME??process.env.HOME??homedir();
 const setting=options.unifiedLogin??process.env.AGY_UNIFIED_LOGIN;
 if(setting!==undefined&&!['true','1','on','false','0','off'].includes(setting.toLowerCase()))throw failure();
 const marker=regular(join(source,'.gemini/antigravity-unified-session'),1024,true);
 const session:AntigravitySession=marker!==null&&!['false','0','off'].includes(setting?.toLowerCase()??'')?'unified':'legacy';
 // Pinned1.5.32 reads this same file for both keychain slots. The payload's
 // unified flag identifies the account family; a suffixed file is ignored.
 const filename='antigravity-oauth-token';
 // An explicit profile is file-only; never silently substitute the OS account.
 const fileOnly=options.fileOnly??!!process.env.GEMINI_AUTH_HOME;
 let raw:Buffer|null=null,token:Buffer|undefined;
 try{
  if(!fileOnly)raw=await (options.readKeychain??readAntigravityKeychain)(session,signal);
  const credentialSource=raw!==null?'keychain':'file';
  if(raw===null)raw=regular(join(source,'.gemini/antigravity-cli',filename),limit);
  if(!raw)throw failure();token=credential(raw,session);signal.throwIfAborted();
  put(home,join('.gemini/antigravity-cli',filename),token);
  if(session==='unified'){
   put(home,'.gemini/antigravity-unified-session','');
   const scope=regular(join(source,'Library/Application Support/Antigravity/credential-user-scope'),1024,true);
   if(scope)try{put(home,'Library/Application Support/Antigravity/credential-user-scope',scope);}finally{scope.fill(0);}
  }
  return {session,credentialSource};
 }catch{throw failure();}finally{raw?.fill(0);token?.fill(0);marker?.fill(0);}
}
