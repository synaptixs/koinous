import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {geminiReply,geminiInstallation,GEMINI_SETTINGS,runGemini} from '../src/gemini.ts';
const model='gemini-explicit-fixture';
const result={response:'Fixture answer',stats:{models:{[model]:{tokens:{prompt:9,candidates:3,cached:2,thoughts:1}}},tools:{totalCalls:0}}};
test('Gemini validates exact model provenance and zero tools, keeps missing usage and costs unknown',()=>{
 const reply=geminiReply(result,model);assert.equal(reply.model,model);assert.equal(reply.usage?.inputTokens,9);assert.equal(reply.usage?.outputTokens,4);assert.equal(reply.usage?.usd,null);
 assert.throws(()=>geminiReply({...result,error:{message:'failure'}},model));assert.throws(()=>geminiReply({...result,stats:{...result.stats,tools:{totalCalls:1}}},model));assert.throws(()=>geminiReply(result,'other-model'));assert.throws(()=>geminiReply({...result,stats:{...result.stats,models:{...result.stats.models,other:{}}}},model));
 assert.equal(geminiReply({...result,stats:{models:{[model]:{}},tools:{totalCalls:0}}},model).usage?.inputTokens,undefined);
 assert.deepEqual(GEMINI_SETTINGS.tools.core,[]);assert.equal(GEMINI_SETTINGS.hooksConfig.enabled,false);assert.equal(GEMINI_SETTINGS.security.auth.enforcedType,'oauth-personal');
});
test('Gemini refuses wrong installation and inference without authorization',async()=>{
 assert.throws(()=>geminiInstallation('relative'));assert.throws(()=>geminiInstallation('/definitely/missing'));
 const old=process.env.KOINOUS_ENABLE_INFERENCE;process.env.KOINOUS_ENABLE_INFERENCE='0';try{await assert.rejects(runGemini('must not run',model,new AbortController().signal),/disabled/);}finally{if(old===undefined)delete process.env.KOINOUS_ENABLE_INFERENCE;else process.env.KOINOUS_ENABLE_INFERENCE=old;}
});
// A fake CLI proves the actual production process boundary without provider calls.
// It cannot read an outside canary, write outside its profile, or execute a helper.
test('Gemini production launcher confines files/helpers, sends prompt on stdin, strips secrets, and cancels its owned process',{skip:process.platform!=='darwin'},async t=>{
 const root=mkdtempSync(join(tmpdir(),'synqo-gemini-fixture-')),pkg=join(root,'cli'),home=join(root,'login');mkdirSync(join(pkg,'bundle'),{recursive:true});mkdirSync(join(home,'.gemini'),{recursive:true});writeFileSync(join(home,'.gemini/oauth_creds.json'),'{}');writeFileSync(join(pkg,'package.json'),JSON.stringify({name:'@google/gemini-cli',version:'0.65.0',type:'module'}));
 const cli=join(pkg,'bundle/gemini.js'),canary=join(root,'outside-secret'),outside=join(root,'forbidden-write');writeFileSync(canary,'PRIVATE_CANARY');
 writeFileSync(cli,`import fs from 'node:fs';import {execFileSync} from 'node:child_process';let prompt='';for await(const c of process.stdin)prompt+=c;if(prompt==='HANG'){await new Promise(r=>setTimeout(r,30000));}let denied=0;try{fs.readFileSync(${JSON.stringify(canary)})}catch{denied++}try{fs.writeFileSync(${JSON.stringify(outside)},'bad')}catch{denied++}try{execFileSync('/bin/echo',['bad'])}catch{denied++}try{execFileSync(process.execPath,['-e','process.exit(0)'])}catch{denied++}if(denied!==4||process.env.GEMINI_API_KEY||process.env.GOOGLE_API_KEY||process.env.XAI_API_KEY||process.env.NODE_OPTIONS||process.argv.includes(prompt))process.exit(4);const cfg=JSON.parse(fs.readFileSync(process.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH));if(cfg.tools.core.length||cfg.security.auth.enforcedType!=='oauth-personal')process.exit(5);console.log(JSON.stringify(${JSON.stringify(result)}));`);
 const keys=['HOME','GEMINI_CLI_PATH','KOINOUS_ENABLE_INFERENCE','GEMINI_API_KEY','NODE_OPTIONS'],old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));Object.assign(process.env,{HOME:home,GEMINI_CLI_PATH:cli,KOINOUS_ENABLE_INFERENCE:'1',GEMINI_API_KEY:'NEVER_FORWARD',NODE_OPTIONS:'--no-warnings'});
 t.after(()=>{for(const k of keys)if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];rmSync(root,{recursive:true,force:true});});
 const reply=await runGemini('PRIVATE_PROMPT',model,new AbortController().signal);assert.equal(reply.text,'Fixture answer');assert.equal(existsSync(outside),false);
 const abort=new AbortController(),pending=runGemini('HANG',model,abort.signal);setTimeout(()=>abort.abort(),100);await assert.rejects(pending,/stopped/);
});

test('installed pinned Gemini CLI version and help start inside confinement without authentication or inference',{skip:!process.env.SYNQO_GEMINI_TEST_CLI},async()=>{
 const {execFileSync}=await import('node:child_process');const {realpathSync}=await import('node:fs');const {geminiSandbox}=await import('../src/gemini.ts');
 const root=realpathSync(mkdtempSync(join(tmpdir(),'synqo-gemini-startup-'))),installed=geminiInstallation(process.env.SYNQO_GEMINI_TEST_CLI);
 try{mkdirSync(join(root,'.gemini'));const settings=join(root,'settings.json');writeFileSync(settings,JSON.stringify(GEMINI_SETTINGS));
  for(const args of [['--version'],['--help']]){const out=execFileSync('/usr/bin/sandbox-exec',['-p',geminiSandbox(root,installed.root,12345),process.execPath,'--openssl-config=/dev/null',installed.cli,...args],{cwd:root,env:{HOME:root,GEMINI_CLI_HOME:root,GEMINI_CLI_NO_RELAUNCH:'1',GEMINI_CLI_SYSTEM_SETTINGS_PATH:settings,OPENSSL_CONF:'/dev/null',NO_BROWSER:'true'},encoding:'utf8',timeout:15000,stdio:['ignore','pipe','pipe']});assert.match(out,args[0]==='--version'?/0\.65\.0/:/output-format/);}
 }finally{rmSync(root,{recursive:true,force:true});}
});
