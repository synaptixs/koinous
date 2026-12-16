import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,realpathSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {checkGeminiAuthentication} from '../src/account-onboarding.ts';
import {demoLive,runDemoCommand,type DemoCommand} from '../scripts/demo-live.ts';
import {fileURLToPath} from 'node:url';
import {ANTIGRAVITY_TOKEN} from '../src/gemini.ts';
const ok={code:0,stdout:'',stderr:''};
function fixture(t:test.TestContext,mode='success'){
 const before={...process.env},root=realpathSync(mkdtempSync(join(tmpdir(),'synqo-google-check-fixture-'))),home=join(root,'source'),cli=join(root,'agy.cjs'),observer=join(root,'observed.json');
 t.after(()=>{for(const k of Object.keys(process.env))if(!(k in before))delete process.env[k];Object.assign(process.env,before);rmSync(root,{recursive:true,force:true});});
 mkdirSync(join(home,'.gemini/antigravity-cli'),{recursive:true,mode:0o700});writeFileSync(join(home,ANTIGRAVITY_TOKEN),'SYNTHETIC_ONLY',{mode:0o600});
 writeFileSync(cli,`#!${process.execPath}\nconst fs=require('node:fs');fs.writeFileSync(${JSON.stringify(observer)},JSON.stringify({args:process.argv.slice(2),home:process.env.HOME,cwd:process.cwd(),noBrowser:process.env.NO_BROWSER,ci:process.env.CI,live:process.env.KOINOUS_ENABLE_INFERENCE,grok:process.env.GROK_BUILD_ENABLE_INFERENCE,fileMode:process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE,keysPresent:!!(process.env.GOOGLE_API_KEY||process.env.GEMINI_API_KEY||process.env.XAI_API_KEY||process.env.NODE_OPTIONS)}));if(${JSON.stringify(mode)}==='hang')setTimeout(()=>{},30000);else{console.error('SECRET_MUST_NOT_ESCAPE');process.exit(${mode==='failure'?1:0});}`,{mode:0o700});
 Object.assign(process.env,{HOME:home,GEMINI_AUTH_HOME:home,GEMINI_CLI_PATH:cli,GOOGLE_API_KEY:'NEVER_FORWARD',GEMINI_API_KEY:'NEVER_FORWARD',XAI_API_KEY:'NEVER_FORWARD',NODE_OPTIONS:'--no-warnings',KOINOUS_ENABLE_INFERENCE:'1',GROK_BUILD_ENABLE_INFERENCE:'1'});
 return {root,home,cli,observer,credential:join(home,ANTIGRAVITY_TOKEN),installation:()=>({cli,root})};
}
test('Google check invokes only native login-status, strips secrets and preserves credentials',async t=>{
 const f=fixture(t),before=readFileSync(f.credential,'utf8');const result=await checkGeminiAuthentication(new AbortController().signal,f.installation),seen=JSON.parse(readFileSync(f.observer,'utf8'));
 assert.equal(result.authentication,'passed');assert.equal(result.transport,'antigravity');assert.equal(result.inferencePerformed,false);assert.equal(result.browserLoginStarted,false);assert.equal(result.entitlement,'not-verified');assert.equal(result.discussionConnection,'connected');assert.deepEqual(seen.args,['login','--status']);
 assert.equal(seen.noBrowser,'true');assert.equal(seen.ci,'true');assert.equal(seen.live,'0');assert.equal(seen.grok,'0');assert.equal(seen.keysPresent,false);assert.equal(existsSync(seen.cwd),false);assert.equal(readFileSync(f.credential,'utf8'),before);
});
test('explicit missing profile and wrong pin fail before status or installation',async t=>{
 const f=fixture(t);rmSync(f.credential);await assert.rejects(checkGeminiAuthentication(new AbortController().signal,f.installation),/no credential/);assert.equal(existsSync(f.observer),false);
 await assert.rejects(checkGeminiAuthentication(new AbortController().signal),/1\.5\.32/);assert.equal(existsSync(f.observer),false);
});
test('native keychain status remains separate from a Synqo discussion connection and never forces file storage',async t=>{
 const f=fixture(t);delete process.env.GEMINI_AUTH_HOME;rmSync(f.credential);
 const result=await checkGeminiAuthentication(new AbortController().signal,f.installation),seen=JSON.parse(readFileSync(f.observer,'utf8'));
 assert.equal(result.profile,'existing-native');assert.equal(result.discussionConnection,'connect-through-wizard');assert.equal(seen.fileMode,undefined);assert.equal(seen.home,f.home);
});
test('provider authentication failure is sanitized and deletes temporary workspace',async t=>{
 const f=fixture(t,'failure');await assert.rejects(checkGeminiAuthentication(new AbortController().signal,f.installation),e=>e instanceof Error&&!e.message.includes('SECRET')&&e.message.includes('not verified'));
 const seen=JSON.parse(readFileSync(f.observer,'utf8'));assert.deepEqual(seen.args,['login','--status']);assert.equal(existsSync(seen.cwd),false);
});
test('cancelling authentication waits for owned process close and preserves the account',async t=>{
 const f=fixture(t,'hang'),controller=new AbortController(),pending=checkGeminiAuthentication(controller.signal,f.installation),deadline=Date.now()+5000;
 while(!existsSync(f.observer)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));assert.ok(existsSync(f.observer));controller.abort();await assert.rejects(pending);
 const seen=JSON.parse(readFileSync(f.observer,'utf8'));assert.equal(existsSync(seen.cwd),false);assert.ok(existsSync(f.credential));
});
test('launcher Google check is one standalone action and rejects mixed flags before work',async()=>{
 const calls:DemoCommand[]=[];await demoLive(['--gemini-check'],{npmPath:'/fixture/npm',nodeVersion:'22.16.0',run:async c=>{calls.push(c);return ok;},log:()=>{}});
 assert.equal(calls.length,1);assert.deepEqual(calls[0].args,['--experimental-strip-types','scripts/gemini-auth-check.ts']);assert.equal(calls[0].purpose,'gemini-setup');assert.equal(calls[0].timeoutMs,45000);
 for(const args of [['--gemini-check','--with-gemini'],['--gemini-check','--grok-check'],['--gemini-check','--gemini-check']])await assert.rejects(demoLive(args,{run:async()=>{throw Error('must not run');}}),/Use npm/);
});
test('actual entry point refuses an unverified CLI without exposing credentials or starting a server',async t=>{
 const f=fixture(t),command={file:process.execPath,args:['--experimental-strip-types',fileURLToPath(new URL('../scripts/gemini-auth-check.ts',import.meta.url))],capture:true,timeoutMs:10000,purpose:'gemini-setup' as const};
 const failed=await runDemoCommand(command,new AbortController().signal);assert.equal(failed.code,1);assert.equal(JSON.parse(failed.stderr).authentication,'not-verified');assert.equal(JSON.parse(failed.stderr).inferencePerformed,false);assert.equal(existsSync(f.observer),false);assert.doesNotMatch(failed.stderr,/SECRET_MUST_NOT_ESCAPE|SYNTHETIC_ONLY|NEVER_FORWARD/);
});
test('launcher forwards Google settings only to owning children, never keys/KG/Grok/search to check',async t=>{
 fixture(t);Object.assign(process.env,{SYNQO_KNOWLEDGE_REGISTRY:'/kg/registry',GROK_BUILD_AUTH_HOME:'/grok/profile',BRAVE_SEARCH_API_KEY:'SEARCH_SECRET'});
 for(const purpose of [undefined,'gemini-setup','server'] as const){
  const result=await runDemoCommand({file:process.execPath,args:['-e','console.log(JSON.stringify({cli:!!process.env.GEMINI_CLI_PATH,profile:!!process.env.GEMINI_AUTH_HOME,kg:!!process.env.SYNQO_KNOWLEDGE_REGISTRY,grok:!!process.env.GROK_BUILD_AUTH_HOME,search:!!process.env.BRAVE_SEARCH_API_KEY,key:!!process.env.GOOGLE_API_KEY,live:process.env.KOINOUS_ENABLE_INFERENCE}))'],capture:true,timeoutMs:5000,...(purpose?{purpose}:{})},new AbortController().signal);
  assert.deepEqual(JSON.parse(result.stdout),{cli:!!purpose,profile:!!purpose,kg:purpose==='server',grok:purpose==='server',search:purpose==='server',key:false,live:'0'});
 }
});
