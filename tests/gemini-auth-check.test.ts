import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,realpathSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {checkGeminiAuthentication} from '../src/account-onboarding.ts';
import {demoLive,runDemoCommand,type DemoCommand} from '../scripts/demo-live.ts';
import {fileURLToPath} from 'node:url';
const ok={code:0,stdout:'',stderr:''};
function fixture(t:test.TestContext,mode='success'){
 const before={...process.env},root=realpathSync(mkdtempSync(join(tmpdir(),'synqo-google-check-fixture-'))),home=join(root,'source'),cli=join(root,'cli/bundle/gemini.js'),observer=join(root,'observed.json');
 t.after(()=>{for(const k of Object.keys(process.env))if(!(k in before))delete process.env[k];Object.assign(process.env,before);rmSync(root,{recursive:true,force:true});});
 mkdirSync(join(home,'.gemini'),{recursive:true,mode:0o700});mkdirSync(join(root,'cli/bundle'),{recursive:true});writeFileSync(join(root,'cli/package.json'),'{"name":"@google/gemini-cli","version":"0.65.0"}');
 writeFileSync(join(home,'.gemini/oauth_creds.json'),JSON.stringify({fixture:'SYNTHETIC_ONLY',mode,observer}),{mode:0o600});
 writeFileSync(join(home,'.gemini/settings.json'),'{"mustNotCopy":true}');
 writeFileSync(cli,`const fs=require('node:fs'),path=require('node:path'),readline=require('node:readline');
 const profile=path.join(process.env.HOME,'.gemini'),credential=path.join(profile,'oauth_creds.json'),fixture=JSON.parse(fs.readFileSync(credential)),methods=[];
 const record=()=>fs.writeFileSync(fixture.observer,JSON.stringify({home:process.env.HOME,cwd:process.cwd(),methods,noBrowser:process.env.NO_BROWSER,ci:process.env.CI,live:process.env.KOINOUS_ENABLE_INFERENCE,grok:process.env.GROK_BUILD_ENABLE_INFERENCE,keysPresent:!!(process.env.GOOGLE_API_KEY||process.env.GEMINI_API_KEY||process.env.XAI_API_KEY||process.env.NODE_OPTIONS),userSettingsCopied:fs.existsSync(path.join(profile,'settings.json'))}));
 readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);methods.push(m.method);record();if(fixture.mode==='hang')return;
 if(m.method!=='initialize'&&m.method!=='authenticate')process.exit(9);
 let result=m.method==='initialize'?{protocolVersion:1,authMethods:[{id:'oauth-personal'}]}:{};
 if(m.method==='authenticate'){
  if(m.params.methodId!=='oauth-personal')process.exit(8);
  if(fixture.mode==='failure'){console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,error:{code:-32000,message:'SECRET_MUST_NOT_ESCAPE'}}));return;}
  fs.writeFileSync(credential,'refreshed disposable fixture');
 }
 console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result}));});`);
 Object.assign(process.env,{HOME:home,GEMINI_AUTH_HOME:home,GEMINI_CLI_PATH:cli,GOOGLE_API_KEY:'NEVER_FORWARD',GEMINI_API_KEY:'NEVER_FORWARD',XAI_API_KEY:'NEVER_FORWARD',NODE_OPTIONS:'--no-warnings',KOINOUS_ENABLE_INFERENCE:'1',GROK_BUILD_ENABLE_INFERENCE:'1'});
 return {root,home,cli,observer,credential:join(home,'.gemini/oauth_creds.json')};
}
test('standalone Gemini check authenticates Google only in a disposable copy, strips keys and preserves the source',async t=>{
 const f=fixture(t),before=readFileSync(f.credential,'utf8');const result=await checkGeminiAuthentication(new AbortController().signal),seen=JSON.parse(readFileSync(f.observer,'utf8'));
 assert.equal(result.authentication,'passed');assert.equal(result.inferencePerformed,false);assert.equal(result.browserLoginStarted,false);assert.equal(result.entitlement,'not-verified');assert.deepEqual(seen.methods,['initialize','authenticate']);
 assert.equal(seen.noBrowser,'true');assert.equal(seen.ci,'true');assert.equal(seen.live,'0');assert.equal(seen.grok,'0');assert.equal(seen.keysPresent,false);assert.equal(seen.userSettingsCopied,false);assert.notEqual(seen.home,f.home);assert.equal(existsSync(seen.home),false);assert.equal(existsSync(seen.cwd),false);assert.equal(readFileSync(f.credential,'utf8'),before);
});
test('missing cached login and wrong CLI pin fail before process launch or installation',async t=>{
 const f=fixture(t);rmSync(f.credential);await assert.rejects(checkGeminiAuthentication(new AbortController().signal),/login is unavailable/);assert.equal(existsSync(f.observer),false);
 writeFileSync(f.credential,'{}');writeFileSync(join(f.root,'cli/package.json'),'{"name":"@google/gemini-cli","version":"wrong"}');await assert.rejects(checkGeminiAuthentication(new AbortController().signal),/0\.65\.0/);assert.equal(existsSync(f.observer),false);
});
test('default check finds the same private wizard login used by Gemini inference',async t=>{
 const f=fixture(t),credential=readFileSync(f.credential),profile=join(f.home,'.local/share/synqo/gemini/login/.gemini');
 delete process.env.GEMINI_AUTH_HOME;mkdirSync(profile,{recursive:true,mode:0o700});writeFileSync(join(profile,'oauth_creds.json'),credential,{mode:0o600});rmSync(f.credential);
 assert.equal((await checkGeminiAuthentication(new AbortController().signal)).authentication,'passed');assert.deepEqual(JSON.parse(readFileSync(f.observer,'utf8')).methods,['initialize','authenticate']);assert.deepEqual(readFileSync(join(profile,'oauth_creds.json')),credential);
});
test('provider authentication failure is sanitized and cleans the temporary profile',async t=>{
 const f=fixture(t,'failure');await assert.rejects(checkGeminiAuthentication(new AbortController().signal),e=>e instanceof Error&&!e.message.includes('SECRET')&&e.message.includes('not verified'));
 const seen=JSON.parse(readFileSync(f.observer,'utf8'));assert.deepEqual(seen.methods,['initialize','authenticate']);assert.equal(existsSync(seen.home),false);assert.equal(existsSync(seen.cwd),false);
});
test('cancelling Gemini auth-only check waits for owned close and deletes the credential copy',async t=>{
 const f=fixture(t,'hang'),controller=new AbortController(),pending=checkGeminiAuthentication(controller.signal),deadline=Date.now()+5000;
 while(!existsSync(f.observer)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));assert.ok(existsSync(f.observer));controller.abort();await assert.rejects(pending);
 const seen=JSON.parse(readFileSync(f.observer,'utf8'));assert.deepEqual(seen.methods,['initialize']);assert.equal(existsSync(seen.home),false);assert.equal(existsSync(seen.cwd),false);assert.ok(existsSync(f.credential));
});
test('launcher Gemini check is one standalone action and rejects mixed flags before doing work',async()=>{
 const calls:DemoCommand[]=[];await demoLive(['--gemini-check'],{npmPath:'/fixture/npm',nodeVersion:'22.16.0',run:async c=>{calls.push(c);return ok;},log:()=>{}});
 assert.equal(calls.length,1);assert.deepEqual(calls[0].args,['--experimental-strip-types','scripts/gemini-auth-check.ts']);assert.equal(calls[0].purpose,'gemini-setup');assert.equal(calls[0].timeoutMs,45000);
 for(const args of [['--gemini-check','--with-gemini'],['--gemini-check','--grok-check'],['--gemini-check','--gemini-check']])await assert.rejects(demoLive(args,{run:async()=>{throw Error('must not run');}}),/Use npm/);
});
test('actual check entry point reports pass/failure without credentials, login, install or a server',async t=>{
 const f=fixture(t),command={file:process.execPath,args:['--experimental-strip-types',fileURLToPath(new URL('../scripts/gemini-auth-check.ts',import.meta.url))],capture:true,timeoutMs:10000,purpose:'gemini-setup' as const};
 const passed=await runDemoCommand(command,new AbortController().signal);assert.equal(passed.code,0);assert.equal(JSON.parse(passed.stdout).authentication,'passed');assert.doesNotMatch(passed.stdout+passed.stderr,/SYNTHETIC_ONLY|NEVER_FORWARD/);
 rmSync(f.observer);rmSync(f.credential);const failed=await runDemoCommand(command,new AbortController().signal);assert.equal(failed.code,1);assert.equal(JSON.parse(failed.stderr).authentication,'not-verified');assert.equal(JSON.parse(failed.stderr).inferencePerformed,false);assert.equal(existsSync(f.observer),false);
});
test('launcher forwards Gemini settings only to their owning children and never forwards KG/Grok/search settings to the check',async t=>{
 fixture(t);Object.assign(process.env,{SYNQO_KNOWLEDGE_REGISTRY:'/kg/registry',GROK_BUILD_AUTH_HOME:'/grok/profile',BRAVE_SEARCH_API_KEY:'SEARCH_SECRET'});
 for(const purpose of [undefined,'gemini-setup','server'] as const){
  const result=await runDemoCommand({file:process.execPath,args:['-e','console.log(JSON.stringify({cli:!!process.env.GEMINI_CLI_PATH,profile:!!process.env.GEMINI_AUTH_HOME,kg:!!process.env.SYNQO_KNOWLEDGE_REGISTRY,grok:!!process.env.GROK_BUILD_AUTH_HOME,search:!!process.env.BRAVE_SEARCH_API_KEY,key:!!process.env.GOOGLE_API_KEY,live:process.env.KOINOUS_ENABLE_INFERENCE}))'],capture:true,timeoutMs:5000,...(purpose?{purpose}:{})},new AbortController().signal);
  assert.deepEqual(JSON.parse(result.stdout),{cli:!!purpose,profile:!!purpose,kg:purpose==='server',grok:purpose==='server',search:purpose==='server',key:false,live:'0'});
 }
});
