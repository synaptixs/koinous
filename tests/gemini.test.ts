import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,existsSync,realpathSync} from 'node:fs';
import {spawnSync,execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {geminiReply,antigravityStream,geminiInstallation,GEMINI_SETTINGS,runGemini,geminiSandbox,ANTIGRAVITY_TOKEN} from '../src/gemini.ts';
const model='gemini-explicit-fixture';
const result={status:'SUCCESS',response:'Fixture answer',num_turns:1,usage:{input_tokens:9,output_tokens:4,cache_read_tokens:2,thinking_tokens:1}};
const stream=(r:unknown=result)=>JSON.stringify({event:'init',init:{model}})+'\n'+JSON.stringify({event:'result',result:r});
test('Antigravity uses native counters and keeps unreported model metadata and cost unknown',()=>{
 const reply=geminiReply(result,model);assert.equal(reply.model,undefined);assert.equal(reply.requestedModel,model);assert.equal(reply.usage?.inputTokens,9);assert.equal(reply.usage?.outputTokens,4);assert.equal(reply.usage?.reasoningTokens,1);assert.equal(reply.usage?.usd,null);
 for(const r of [{...result,status:'ERROR'},{...result,error:'bad'},{...result,num_turns:2},{...result,model:'wrong'}])assert.throws(()=>geminiReply(r,model));
 assert.equal(geminiReply({...result,usage:{}},model).usage?.inputTokens,undefined);
 assert.equal(GEMINI_SETTINGS.toolPermission,'strict');assert.deepEqual(GEMINI_SETTINGS.permissions.allow,[]);assert.equal(GEMINI_SETTINGS.modelProvider,'');
});
test('Antigravity stream validates selected model, single turn, terminal result and refuses tool/subagent events',()=>{
 assert.equal(antigravityStream(stream(),model).model,model);
 const init=JSON.stringify({event:'init',init:{model}}),end=JSON.stringify({event:'result',result});
 for(const step_type of ['user_input','checkpoint','agent_response'])assert.equal(antigravityStream(init+'\n'+JSON.stringify({event:'step_update',step_update:{step_type}})+'\n'+end,model).text,'Fixture answer');
 for(const step of [{step_type:'tool'},{step_type:'agent_response',tool_name:'read_file'},{step_type:'agent_response',subagent_info:{}},{step_type:'unknown'}])assert.throws(()=>antigravityStream(init+'\n'+JSON.stringify({event:'step_update',step_update:step})+'\n'+end,model));
 for(const s of [stream()+'\n'+end,end,init,stream().replace(model,'other'),stream()+'\n'+init,'null','not-json'])assert.throws(()=>antigravityStream(s,model));
});
test('Antigravity refuses wrong installation and inference without authorization',async()=>{
 assert.throws(()=>geminiInstallation('relative'));assert.throws(()=>geminiInstallation('/definitely/missing'));
 const old=process.env.KOINOUS_ENABLE_INFERENCE;process.env.KOINOUS_ENABLE_INFERENCE='0';try{await assert.rejects(runGemini('must not run',model,new AbortController().signal),/disabled/);}finally{if(old===undefined)delete process.env.KOINOUS_ENABLE_INFERENCE;else process.env.KOINOUS_ENABLE_INFERENCE=old;}
});
test('native production launcher confines files/helpers, strips secrets, uses stdin and cancels its process',{skip:process.platform!=='darwin'},async t=>{
 const root=realpathSync(mkdtempSync(join(tmpdir(),'synqo-agy-fixture-'))),home=join(root,'login'),cli=join(root,'fake-agy'),canary=join(root,'outside-secret'),outside=join(root,'forbidden-write');mkdirSync(join(home,'.gemini/antigravity-cli'),{recursive:true});writeFileSync(join(home,ANTIGRAVITY_TOKEN),JSON.stringify({token:'SYNTHETIC'}));writeFileSync(canary,'PRIVATE');
 const source=join(root,'fake.c');writeFileSync(source,`#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\n#include <unistd.h>\nint main(int argc,char**argv){char input[8192];if(!fgets(input,sizeof(input),stdin))return 2;if(strstr(input,"HANG"))sleep(30);if(!strstr(input,"PRIVATE_PROMPT"))return 3;for(int i=0;i<argc;i++)if(strstr(argv[i],"PRIVATE_PROMPT"))return 4;if(getenv("GEMINI_API_KEY")||getenv("NODE_OPTIONS")||getenv("GOOGLE_API_KEY")||getenv("XAI_API_KEY"))return 5;FILE*f=fopen(${JSON.stringify(canary)},"r");if(f)return 6;f=fopen(${JSON.stringify(outside)},"w");if(f)return 7;if(fork()!=-1)return 8;puts(${JSON.stringify(stream())});return 0;}`);
 execFileSync('/usr/bin/cc',[source,'-o',cli],{timeout:30000});
 const keys=['GEMINI_AUTH_HOME','KOINOUS_ENABLE_INFERENCE','GEMINI_API_KEY','NODE_OPTIONS'],old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));Object.assign(process.env,{GEMINI_AUTH_HOME:home,KOINOUS_ENABLE_INFERENCE:'1',GEMINI_API_KEY:'NEVER_FORWARD',NODE_OPTIONS:'--no-warnings'});
 t.after(()=>{for(const k of keys)if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];rmSync(root,{recursive:true,force:true});});
 const installation=()=>({cli,root});assert.equal((await runGemini('PRIVATE_PROMPT',model,new AbortController().signal,installation)).text,'Fixture answer');assert.equal(existsSync(outside),false);
 const abort=new AbortController(),pending=runGemini('HANG',model,abort.signal,installation);setTimeout(()=>abort.abort(),100);await assert.rejects(pending,/stopped/);
});
test('pinned native CLI version/help start confined without authentication or inference',{skip:!process.env.SYNQO_GEMINI_TEST_CLI},()=>{
 const root=realpathSync(mkdtempSync(join(tmpdir(),'synqo-agy-startup-'))),installed=geminiInstallation(process.env.SYNQO_GEMINI_TEST_CLI);
 try{for(const args of [['--version'],['--help']]){const run=spawnSync('/usr/bin/sandbox-exec',['-p',geminiSandbox(root,installed.cli,12345),installed.cli,...args],{cwd:root,env:{HOME:root,TMPDIR:root,AGY_CLI_DISABLE_AUTO_UPDATE:'1'},encoding:'utf8',timeout:15000,stdio:['ignore','pipe','pipe']});assert.equal(run.status,0);const out=run.stdout+run.stderr;assert.match(out,args[0]==='--version'?/1\.5\.32/:/output-format/);}}finally{rmSync(root,{recursive:true,force:true});}
});

test('pinned native CLI actually reads projected credentials in both legacy and unified modes',{skip:!process.env.SYNQO_GEMINI_TEST_CLI},async()=>{
 const {projectAntigravityLogin}=await import('../src/antigravity-auth.ts');const installed=geminiInstallation(process.env.SYNQO_GEMINI_TEST_CLI);
 for(const session of ['legacy','unified'] as const){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'synqo-agy-native-file-'))),home=join(root,'home'),source=join(root,'source');
  try{
   for(const dir of [home,source])mkdirSync(dir,{mode:0o700});if(session==='unified'){mkdirSync(join(source,'.gemini'));writeFileSync(join(source,'.gemini/antigravity-unified-session'),'');}
   // A deliberately invalid native token type proves the CLI parsed the projection.
   // It cannot authenticate or make a provider request; no real credential is read.
   await projectAntigravityLogin(home,new AbortController().signal,{sourceHome:source,fileOnly:false,readKeychain:async()=>Buffer.from(JSON.stringify({token:'SYNTHETIC_INVALID_NATIVE_TOKEN',unified:session==='unified'}))});
   const result=spawnSync('/usr/bin/sandbox-exec',['-p',geminiSandbox(root,installed.cli),installed.cli,'login','--status'],{cwd:root,env:{HOME:home,TMPDIR:root,PATH:'/usr/bin:/bin',AGY_CLI_DISABLE_AUTO_UPDATE:'1',AGY_CLI_FORCE_FILE_TOKEN_STORAGE:'1',AGY_UNIFIED_LOGIN:session==='unified'?'true':'false',NO_BROWSER:'true',CI:'true'},encoding:'utf8',timeout:15000,maxBuffer:65536});
   assert.equal(result.status,1);assert.match(result.stderr,/unmarshal/i);assert.doesNotMatch(result.stderr,/not signed in/i);
  }finally{rmSync(root,{recursive:true,force:true});}
 }
});
