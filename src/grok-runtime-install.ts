import {createHash} from 'node:crypto';
import {createReadStream,readFileSync,existsSync,mkdirSync,mkdtempSync,rmSync,renameSync,writeFileSync,lstatSync,cpSync} from 'node:fs';
import {open} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {vmCommand} from './vm-command.ts';
import {LINUX_BUILD_SHA256} from './grok-vm-lifecycle.ts';

// Official release asset digest and OCI layer digest, pinned December 15, 2026.
export const PODMAN_PACKAGE={url:'https://github.com/podman-container-tools/podman/releases/download/v5.8.3/podman-installer-macos-arm64.pkg',sha256:'06396c16a8d9be1fc645708ca78d6b50d27781bcdc8911ffc7ce5f8efb458bc7',max:64*1024*1024};
export const GROK_MACHINE_IMAGE={url:'https://quay.io/v2/podman/machine-os/blobs/sha256:a737e98e930f25134ee234c1684e588bb814e4eab75a30f236bbde2cf0baaecc',sha256:'a737e98e930f25134ee234c1684e588bb814e4eab75a30f236bbde2cf0baaecc',max:1024*1024*1024};
const executables={podman:'c58915cea095b6a48ed4cf953517f652c8ccc184e6bafaa08674586093e390e3',gvproxy:'4c48ca0e1c3dcd9dc8229a9b092c2ea888d380fd6e7dd5ac459f2d78d28e8efb',vfkit:'1d4af1b9e1098b83c811b25a253051b493617b96635621f69a8f5a602149d245'};
export const GROK_PERSONAL_HOSTS=['cli-chat-proxy.grok.com','accounts.x.ai','auth.x.ai','grok.com'] as const;
export type Artifact={url:string;sha256:string;max:number};
async function digest(path:string){const hash=createHash('sha256');for await(const part of createReadStream(path))hash.update(part);return hash.digest('hex');}
function privateDirectory(path:string){mkdirSync(path,{recursive:true,mode:0o700});const s=lstatSync(path);if(!s.isDirectory()||s.isSymbolicLink()||(s.mode&0o077)!==0)throw Error('Synqo Grok cache must be a private directory.');}
export async function verifiedDownload(artifact:Artifact,path:string,signal:AbortSignal,fetcher:typeof fetch=fetch){
 signal.throwIfAborted();
 if(existsSync(path)){const s=lstatSync(path);if(!s.isFile()||s.isSymbolicLink()||s.size>artifact.max||await digest(path)!==artifact.sha256)throw Error('Cached Grok runtime artifact failed verification. No file was replaced.');return;}
 privateDirectory(dirname(path));const stage=mkdtempSync(join(dirname(path),'.download-')),file=join(stage,'artifact');
 const bounded=AbortSignal.any([signal,AbortSignal.timeout(600000)]);
 try{
  let url=artifact.url,response:Response|undefined;
  for(let hop=0;hop<5;hop++){
   if(new URL(url).protocol!=='https:')throw Error('Runtime downloads require HTTPS.');
   response=await fetcher(url,{signal:bounded,redirect:'manual'});
   if(![301,302,303,307,308].includes(response.status))break;
   const location=response.headers.get('location');await response.body?.cancel();if(!location)throw Error('Runtime artifact redirect is invalid.');url=new URL(location,url).href;response=undefined;
  }
  if(!response?.ok||!response.body)throw Error('Official Grok runtime download failed.');
  const reader=response.body.getReader(),fd=await open(file,'wx',0o600),hash=createHash('sha256');let bytes=0;
  try{for(;;){bounded.throwIfAborted();const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>artifact.max)throw Error('Runtime download exceeded its bound.');hash.update(value);await fd.writeFile(value);}}
  finally{await fd.close();await reader.cancel();}
  if(hash.digest('hex')!==artifact.sha256)throw Error('Official Grok runtime checksum mismatch. Nothing was installed.');
  signal.throwIfAborted();renameSync(file,path);
 }finally{rmSync(stage,{recursive:true,force:true});}
}
// No package installation scripts, sudo, system service, socket changes or host-wide config.
const wrapper=readFileSync(new URL('../scripts/runtime/podman-personal.sh',import.meta.url),'utf8');
export function personalRuntimePaths(base:string){const runtime=join(base,'runtime-5.8.3');return {runtime,podman:join(runtime,'podman'),binary:join(base,'grok-1.0.70-linux-arm64'),image:join(base,'machine-a737e98e.raw.zst')};}
async function verifyEngine(runtime:string){for(const [file,sha] of Object.entries(executables))if(await digest(join(runtime,'engine/bin',file))!==sha)throw Error('Private Podman runtime verification failed.');if(readFileSync(join(runtime,'podman'),'utf8')!==wrapper)throw Error('Private Podman launcher verification failed.');}
export async function installPersonalGrokRuntime(base:string,signal:AbortSignal,options:{download?:typeof verifiedDownload;command?:typeof vmCommand;log?:(s:string)=>void}={}){
 if(process.platform!=='darwin'||process.arch!=='arm64')throw Error('Automatic Grok runtime currently supports macOS Apple Silicon. Other providers remain available.');
 privateDirectory(base);const paths=personalRuntimePaths(base),lock=join(base,'runtime-install.lock');
 try{mkdirSync(lock,{mode:0o700});}catch{throw Error('Grok runtime installation is already running; wait for it to finish.');}
 const download=options.download??verifiedDownload,command=options.command??vmCommand,log=options.log??(()=>{});
 try{
  if(!existsSync(paths.runtime)){
   log('Downloading verified private Podman runtime (57 MiB).');const pkg=join(base,'podman-5.8.3.pkg');await download(PODMAN_PACKAGE,pkg,signal);
   const stage=mkdtempSync(join(base,'.podman-'));
   try{
    await command('/usr/sbin/pkgutil',['--expand-full',pkg,join(stage,'expanded')],60000,signal);
    const ready=join(stage,'ready');mkdirSync(ready,{mode:0o700});cpSync(join(stage,'expanded/podman.pkg/Payload/podman'),join(ready,'engine'),{recursive:true});
    // Use final paths in the configuration, then publish the complete runtime atomically.
    writeFileSync(join(ready,'containers.conf'),'[engine]\nhelper_binaries_dir = '+JSON.stringify([join(paths.runtime,'engine/bin')])+'\n',{mode:0o600});
    writeFileSync(join(ready,'podman'),wrapper,{mode:0o700});for(const name of ['config','data','cache','run'])mkdirSync(join(ready,'state',name),{recursive:true,mode:0o700});
    await verifyEngine(ready);signal.throwIfAborted();renameSync(ready,paths.runtime);
   }finally{rmSync(stage,{recursive:true,force:true});}
  }
  await verifyEngine(paths.runtime);
  if(!existsSync(paths.binary)){
   log('Downloading verified Grok guest CLI.');const archive=join(base,'grok-linux.gz');await download({url:'https://x.ai/cli/grok-1.0.70-linux-aarch64.gz',sha256:'0d9e47fc2cb14db2f52f99e9289c41b3723b64de05c284a9f18c2e8df52550cf',max:100*1024*1024},archive,signal);
   const binary=gunzipSync(readFileSync(archive),{maxOutputLength:256*1024*1024});if(createHash('sha256').update(binary).digest('hex')!==LINUX_BUILD_SHA256)throw Error('Grok guest CLI checksum mismatch.');signal.throwIfAborted();writeFileSync(paths.binary,binary,{mode:0o700,flag:'wx'});
  }
  if(await digest(paths.binary)!==LINUX_BUILD_SHA256)throw Error('Cached Grok guest CLI checksum mismatch.');
  log('Preparing verified private VM image (892 MiB on first connection).');await download(GROK_MACHINE_IMAGE,paths.image,signal);signal.throwIfAborted();
  return paths;
 }finally{rmSync(lock,{recursive:true,force:true});}
}
