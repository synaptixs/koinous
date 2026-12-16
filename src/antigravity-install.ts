import {createHash} from 'node:crypto';
import {createReadStream,mkdirSync,mkdtempSync,rmSync,writeFileSync,renameSync,lstatSync,chmodSync} from 'node:fs';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
export const ANTIGRAVITY_VERSION='1.5.32';
export const ANTIGRAVITY_SHA256='1eb7aa7b5e2129b4a4996fef0f45466c6e371a3745833c6e1a222c8116b4c2c5';
export const ANTIGRAVITY_ARCHIVE={url:'https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.32-6473668667244544/darwin-arm/cli_mac_arm64.tar.gz',sha512:'deb377d78df310c2a03dfa93092bc56f20db4152a14d9eda9f81615334a2808f3869e27b4ddc63985dcabc23e88169f5b4a73db9aa26f9b93a3a3069dca09ec6',max:200*1024*1024};
export async function installAntigravity(base:string,signal:AbortSignal,fetcher:typeof fetch=fetch){
 if(process.platform!=='darwin'||process.arch!=='arm64')throw Error('Automatic Antigravity setup requires macOS Apple Silicon.');
 signal.throwIfAborted();mkdirSync(base,{recursive:true,mode:0o700});const stat=lstatSync(base);if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077)!==0)throw Error('Antigravity cache must be private.');
 const lock=join(base,'install.lock');mkdirSync(lock,{mode:0o700});const stage=mkdtempSync(join(base,'.install-'));
 try{
  const response=await fetcher(ANTIGRAVITY_ARCHIVE.url,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(300000)])});
  if(!response.ok||!response.body)throw Error('Official Antigravity download failed.');
  const chunks:Uint8Array[]=[];let bytes=0;const hash=createHash('sha512');
  for await(const chunk of response.body){bytes+=chunk.length;if(bytes>ANTIGRAVITY_ARCHIVE.max)throw Error('Antigravity archive exceeded its bound.');hash.update(chunk);chunks.push(chunk);}
  if(hash.digest('hex')!==ANTIGRAVITY_ARCHIVE.sha512)throw Error('Antigravity archive checksum mismatch.');
  const archive=join(stage,'cli.tgz');writeFileSync(archive,Buffer.concat(chunks),{mode:0o600,flag:'wx'});signal.throwIfAborted();
  // Exact official, checksum-pinned archive member; no installation scripts.
  await new Promise<void>((resolve,reject)=>execFile('/usr/bin/tar',['-xzf',archive,'-C',stage,'antigravity'],{signal,timeout:60000,env:{PATH:'/usr/bin:/bin'}},error=>error?reject(Error('Antigravity extraction failed.')):resolve()));
  const binary=join(stage,'antigravity'),digest=createHash('sha256');for await(const part of createReadStream(binary))digest.update(part);
  if(digest.digest('hex')!==ANTIGRAVITY_SHA256)throw Error('Antigravity binary checksum mismatch.');
  signal.throwIfAborted();chmodSync(binary,0o700);renameSync(binary,join(base,'agy-'+ANTIGRAVITY_VERSION));
 }finally{rmSync(stage,{recursive:true,force:true});rmSync(lock,{recursive:true,force:true});}
}
