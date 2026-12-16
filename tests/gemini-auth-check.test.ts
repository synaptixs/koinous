import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,realpathSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {checkGeminiAuthentication} from '../src/account-onboarding.ts';
import {demoLive,runDemoCommand,type DemoCommand} from '../scripts/demo-live.ts';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {projectAntigravityLogin} from '../src/antigravity-auth.ts';
import {ANTIGRAVITY_TOKEN,cachedLogin} from '../src/gemini.ts';
const ok={code:0,stdout:'',stderr:''};
function fixture(t:test.TestContext,mode='success'){
 const before={...process.env},root=realpathSync(mkdtempSync(join(tmpdir(),'synqo-google-check-fixture-'))),home=join(root,'source'),cli=join(root,'fake-agy'),canary=join(root,'outside-secret');
 t.after(()=>{for(const k of Object.keys(process.env))if(!(k in before))delete process.env[k];Object.assign(process.env,before);rmSync(root,{recursive:true,force:true});});
 mkdirSync(join(home,'.gemini/antigravity-cli'),{recursive:true,mode:0o700});writeFileSync(join(home,ANTIGRAVITY_TOKEN),JSON.stringify({token:'SYNTHETIC_ONLY'}),{mode:0o600});writeFileSync(canary,'PRIVATE_CANARY');
 const source=join(root,'fake.c');writeFileSync(source,`#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\n#include <unistd.h>\n#include <sys/socket.h>\n#include <netinet/in.h>\n#include <errno.h>\nint main(int argc,char**argv){if(argc!=3||strcmp(argv[1],"login")||strcmp(argv[2],"--status"))return 2;if(getenv("GOOGLE_API_KEY")||getenv("GEMINI_API_KEY")||getenv("XAI_API_KEY")||getenv("NODE_OPTIONS"))return 3;if(strcmp(getenv("KOINOUS_ENABLE_INFERENCE"),"0")||strcmp(getenv("GROK_BUILD_ENABLE_INFERENCE"),"0"))return 4;FILE*f=fopen(${JSON.stringify(canary)},"r");if(f)return 5;if(fork()!=-1)return 6;int sock=socket(AF_INET,SOCK_STREAM,0);struct sockaddr_in addr={0};addr.sin_family=AF_INET;addr.sin_port=htons(9);addr.sin_addr.s_addr=htonl(0x7f000001);if(connect(sock,(struct sockaddr*)&addr,sizeof(addr))==0||(errno!=EPERM&&errno!=EACCES))return 7;char p[4096],buf[8192];snprintf(p,sizeof(p),"%s/.gemini/antigravity-cli/antigravity-oauth-token",getenv("HOME"));f=fopen(p,"r");if(!f)return 8;size_t n=fread(buf,1,sizeof(buf)-1,f);buf[n]=0;if(!strstr(buf,"SYNTHETIC_ONLY"))return 9;if(${mode==='hang'?1:0})sleep(30);fputs("SECRET_MUST_NOT_ESCAPE",stderr);return ${mode==='failure'?1:0};}`);
 execFileSync('/usr/bin/cc',[source,'-o',cli],{timeout:30000});
 Object.assign(process.env,{HOME:home,GEMINI_AUTH_HOME:home,GEMINI_CLI_PATH:cli,GOOGLE_API_KEY:'NEVER_FORWARD',GEMINI_API_KEY:'NEVER_FORWARD',XAI_API_KEY:'NEVER_FORWARD',NODE_OPTIONS:'--no-warnings',KOINOUS_ENABLE_INFERENCE:'1',GROK_BUILD_ENABLE_INFERENCE:'1'});
 let projectedHome='';const project=async(target:string,signal:AbortSignal)=>{projectedHome=target;return cachedLogin(target,signal);};
 return {root,home,cli,credential:join(home,ANTIGRAVITY_TOKEN),installation:()=>({cli,root}),project,projected:()=>projectedHome};
}
test('production auth-only command reuses a disposable login inside file/helper/network isolation and preserves the source',{skip:process.platform!=='darwin'},async t=>{
 const f=fixture(t),before=readFileSync(f.credential,'utf8');const result=await checkGeminiAuthentication(new AbortController().signal,f.installation,{project:f.project});
 assert.equal(result.authentication,'passed');assert.equal(result.isolation,'passed');assert.equal(result.discussionConnection,'connected');assert.equal(result.browserLoginStarted,false);assert.equal(result.inferencePerformed,false);assert.equal(result.entitlement,'not-verified');assert.equal(result.credentialSource,'file');assert.notEqual(f.projected(),f.home);assert.equal(existsSync(f.projected()),false);assert.equal(readFileSync(f.credential,'utf8'),before);
});
test('missing explicit login and wrong CLI pin fail without a new login or installation',{skip:process.platform!=='darwin'},async t=>{
 const f=fixture(t);rmSync(f.credential);await assert.rejects(checkGeminiAuthentication(new AbortController().signal,f.installation,{project:f.project}),/could not be reused safely/);assert.equal(existsSync(f.projected()),false);
 await assert.rejects(checkGeminiAuthentication(new AbortController().signal),/1\.5\.32/);
});
test('unified keychain projection is accepted through the exact production auth-only sandbox using synthetic credentials',{skip:process.platform!=='darwin'},async t=>{
 const f=fixture(t);delete process.env.GEMINI_AUTH_HOME;rmSync(f.credential);writeFileSync(join(f.home,'.gemini/antigravity-unified-session'),'');let calls=0,target='';
 const project=async(home:string,signal:AbortSignal)=>{target=home;return projectAntigravityLogin(home,signal,{sourceHome:f.home,fileOnly:false,readKeychain:async session=>{assert.equal(session,'unified');calls++;return Buffer.from('go-keyring-base64:'+Buffer.from(JSON.stringify({token:'SYNTHETIC_ONLY',unified:true})).toString('base64'));}});};
 const result=await checkGeminiAuthentication(new AbortController().signal,f.installation,{project});assert.equal(result.credentialSource,'keychain');assert.equal(result.credentialSession,'unified');assert.equal(result.discussionConnection,'connected');assert.equal(calls,1);assert.equal(existsSync(target),false);assert.equal(existsSync(f.credential),false);
});
test('native status failure is sanitized and deletes the temporary credential copy',{skip:process.platform!=='darwin'},async t=>{
 const f=fixture(t,'failure');await assert.rejects(checkGeminiAuthentication(new AbortController().signal,f.installation,{project:f.project}),e=>e instanceof Error&&!e.message.includes('SECRET')&&e.message.includes('not verified'));assert.equal(existsSync(f.projected()),false);assert.ok(existsSync(f.credential));
});
test('cancelling auth-only check waits for owned close and deletes the temporary credential copy',{skip:process.platform!=='darwin'},async t=>{
 const f=fixture(t,'hang'),controller=new AbortController(),pending=checkGeminiAuthentication(controller.signal,f.installation,{project:f.project});setTimeout(()=>controller.abort(),200);await assert.rejects(pending);assert.equal(existsSync(f.projected()),false);assert.ok(existsSync(f.credential));
});
test('launcher Google check is one standalone action and rejects mixed flags before work',async()=>{
 const calls:DemoCommand[]=[];await demoLive(['--gemini-check'],{npmPath:'/fixture/npm',nodeVersion:'22.16.0',run:async c=>{calls.push(c);return ok;},log:()=>{}});
 assert.equal(calls.length,1);assert.deepEqual(calls[0].args,['--experimental-strip-types','scripts/gemini-auth-check.ts']);assert.equal(calls[0].purpose,'gemini-setup');assert.equal(calls[0].timeoutMs,45000);
 for(const args of [['--gemini-check','--with-gemini'],['--gemini-check','--grok-check'],['--gemini-check','--gemini-check']])await assert.rejects(demoLive(args,{run:async()=>{throw Error('must not run');}}),/Use npm/);
});
test('actual entry point refuses an unverified CLI without exposing credentials or starting a server',async t=>{
 const f=fixture(t),command={file:process.execPath,args:['--experimental-strip-types',fileURLToPath(new URL('../scripts/gemini-auth-check.ts',import.meta.url))],capture:true,timeoutMs:10000,purpose:'gemini-setup' as const};
 const failed=await runDemoCommand(command,new AbortController().signal);assert.equal(failed.code,1);assert.equal(JSON.parse(failed.stderr).authentication,'not-verified');assert.equal(JSON.parse(failed.stderr).inferencePerformed,false);assert.equal(f.projected(),'');assert.doesNotMatch(failed.stderr,/SECRET_MUST_NOT_ESCAPE|SYNTHETIC_ONLY|NEVER_FORWARD/);
});
test('launcher forwards Google settings only to owning children, never keys/KG/Grok/search to check',async t=>{
 fixture(t);Object.assign(process.env,{SYNQO_KNOWLEDGE_REGISTRY:'/kg/registry',GROK_BUILD_AUTH_HOME:'/grok/profile',BRAVE_SEARCH_API_KEY:'SEARCH_SECRET',AGY_UNIFIED_LOGIN:'false'});
 for(const purpose of [undefined,'gemini-setup','server'] as const){
  const result=await runDemoCommand({file:process.execPath,args:['-e','console.log(JSON.stringify({cli:!!process.env.GEMINI_CLI_PATH,profile:!!process.env.GEMINI_AUTH_HOME,unified:process.env.AGY_UNIFIED_LOGIN,kg:!!process.env.SYNQO_KNOWLEDGE_REGISTRY,grok:!!process.env.GROK_BUILD_AUTH_HOME,search:!!process.env.BRAVE_SEARCH_API_KEY,key:!!process.env.GOOGLE_API_KEY,live:process.env.KOINOUS_ENABLE_INFERENCE}))'],capture:true,timeoutMs:5000,...(purpose?{purpose}:{})},new AbortController().signal);
  assert.deepEqual(JSON.parse(result.stdout),{cli:!!purpose,profile:!!purpose,...(purpose?{unified:'false'}:{}),kg:purpose==='server',grok:purpose==='server',search:purpose==='server',key:false,live:'0'});
 }
});

test('authentication broker admits only OAuth and rejects Google model destinations before DNS',async()=>{
 const {GOOGLE_AUTH_HOSTS}=await import('../src/account-onboarding.ts');const {WorkerEgress}=await import('../src/worker-egress.ts');const {connect}=await import('node:net');
 const lookedUp:string[]=[],broker=new WorkerEgress(GOOGLE_AUTH_HOSTS,{resolve:async host=>{lookedUp.push(host);throw Error('offline resolver');},dial:()=>{throw Error('must not dial');}});
 try{const proxy=await broker.start(),url=new URL(proxy.url),auth=Buffer.from(decodeURIComponent(url.username)+':'+decodeURIComponent(url.password)).toString('base64');
  const request=(host:string)=>new Promise<void>((resolve,reject)=>{const socket=connect(proxy.port,'127.0.0.1',()=>socket.write('CONNECT '+host+':443 HTTP/1.1\r\nHost: '+host+':443\r\nProxy-Authorization: Basic '+auth+'\r\n\r\n'));socket.setTimeout(3000,()=>{socket.destroy();reject(Error('broker timeout'));});socket.on('data',()=>{});socket.on('error',()=>{});socket.once('close',()=>resolve());});
  for(const host of ['cloudcode-pa.googleapis.com','daily-cloudcode-pa.googleapis.com','generativelanguage.googleapis.com'])await request(host);assert.deepEqual(lookedUp,[]);
  await request('oauth2.googleapis.com');assert.deepEqual(lookedUp,['oauth2.googleapis.com']);
 }finally{await broker.close();}
});
