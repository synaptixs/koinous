import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {accountSelection,connectAccounts,connectGemini} from '../src/account-onboarding.ts';
import {personalGrokSetup,personalGrokEnvironment} from '../src/grok-setup.ts';
import {preparePersonalDiscussion} from '../scripts/start-real.ts';
import {demoLive,type DemoCommand} from '../scripts/demo-live.ts';
import type {AuthRunner} from '../src/subscription-setup.ts';
const ok={code:0,stdout:'',stderr:''};
function environment(t:test.TestContext){const before={...process.env};t.after(()=>{for(const k of Object.keys(process.env))if(!(k in before))delete process.env[k];Object.assign(process.env,before);});}
test('account selection supports every cloud provider and refuses invalid or insufficient rosters before setup',()=>{
 assert.deepEqual(accountSelection('OpenAI, claude, grok, gemini'),['codex','claude','grok','gemini']);
 assert.deepEqual(accountSelection('gemini'),['gemini']);
 assert.deepEqual(accountSelection('1,3,4'),['codex','grok','gemini']);
 assert.deepEqual(accountSelection('OpenAI (ChatGPT),Google Gemini'),['codex','gemini']);
 assert.deepEqual(accountSelection('all'),['codex','claude','grok','gemini']);
 for(const input of ['grok','openai,codex','grok,api','',',','openai;prompt'])assert.throws(()=>accountSelection(input));
});
test('Enter visibly selects all four providers and confirms them before any account work',async()=>{
 const events:string[]=[],logs:string[]=[];let questions=0;
 const selected=await connectAccounts(new AbortController().signal,{ask:async question=>{
  questions++;
  if(question.startsWith('Accounts to connect')){
   for(const label of ['1. OpenAI (ChatGPT)','2. Claude','3. Grok','4. Google Gemini'])assert.ok(logs.some(s=>s.includes(label)));
   assert.match(question,/all four/);return '';
  }
  if(question.startsWith('Connect these')){assert.deepEqual(events,[]);assert.ok(logs.includes('Selected: OpenAI (ChatGPT), Claude, Grok, Google Gemini'));assert.ok(logs.includes('Skipped: none'));return '';}
  return 'n';
 },auth:async(p,action)=>{events.push(p+':'+action);return {...ok,stdout:p==='codex'?'Logged in using ChatGPT':'{"loggedIn":true,"authMethod":"claude.ai"}'};},grok:async()=>{events.push('grok:connect');},gemini:async()=>{events.push('gemini:connect');},log:s=>logs.push(s)});
 assert.deepEqual(selected,['codex','claude','grok','gemini']);assert.deepEqual(events,['codex:status','claude:status','grok:connect','gemini:connect']);assert.equal(questions,4);
});
test('declining the default lets users choose a subset, with skipped accounts explicit and untouched',async()=>{
 const answers=['','n','4','yes'],events:string[]=[],logs:string[]=[];
 const selected=await connectAccounts(new AbortController().signal,{ask:async()=>{assert.deepEqual(events,[]);return answers.shift()!;},auth:async()=>{throw Error('unselected native account');},grok:async()=>{throw Error('unselected Grok account');},gemini:async()=>{events.push('gemini:connect');},log:s=>logs.push(s)});
 assert.deepEqual(selected,['gemini']);assert.deepEqual(events,['gemini:connect']);assert.ok(logs.includes('Selected: Google Gemini'));assert.ok(logs.includes('Skipped: OpenAI (ChatGPT), Claude, Grok'));assert.equal(answers.length,0);
});
test('fresh users connect only their chosen accounts and never dispatch an idea during onboarding',async()=>{
 const events:string[]=[],logged=new Set<string>();
 const auth:AuthRunner=async(p,action,signal)=>{events.push(p+':'+action);assert.notEqual(signal?.aborted,true);if(action==='login'){logged.add(p);return ok;}return {code:0,stderr:'',stdout:logged.has(p)?p==='codex'?'Logged in using ChatGPT':'{"loggedIn":true,"authMethod":"claude.ai"}':''};};
 const selected=await connectAccounts(new AbortController().signal,{ask:async question=>question.startsWith('Connect these')?'y':'openai,claude,grok,gemini',auth,grok:async()=>{events.push('grok:connect');},gemini:async()=>{events.push('gemini:connect');},log:()=>{}});
 assert.deepEqual(selected,['codex','claude','grok','gemini']);assert.deepEqual(events,['codex:status','claude:status','codex:login','codex:status','claude:login','claude:status','grok:connect','gemini:connect']);
});
test('existing accounts are reused or explicitly reconnected, without checking unselected providers',async()=>{
 for(const reconnect of ['n','y']){
  const answers=['openai','y',reconnect],events:string[]=[];
  await connectAccounts(new AbortController().signal,{ask:async()=>answers.shift()!,auth:async(p,action)=>{events.push(p+':'+action);return {...ok,stdout:'Logged in using ChatGPT'};},log:()=>{}});
  assert.deepEqual(events,reconnect==='y'?['codex:status','codex:login','codex:status']:['codex:status']);
 }
});
test('invalid selection, cancellation and failed login stop without silently substituting providers',async()=>{
 let calls=0;const controller=new AbortController();
 const answers=['grok','gemini','y'],logs:string[]=[];await connectAccounts(controller.signal,{ask:async()=>answers.shift()!,auth:async()=>{calls++;return ok;},gemini:async()=>{},log:s=>logs.push(s)});assert.match(logs.join('\n'),/another provider/);assert.equal(calls,0);
 controller.abort();await assert.rejects(connectAccounts(controller.signal,{ask:async()=> 'gemini',gemini:async()=>{calls++;},log:()=>{}}),/abort/i);assert.equal(calls,0);
 await assert.rejects(connectAccounts(new AbortController().signal,{ask:async question=>question.startsWith('Connect these')?'y':'openai,grok',auth:async()=>({...ok,code:1}),grok:async()=>{calls++;},log:()=>{}}),/not confirmed/);assert.equal(calls,0);
});
test('plain interactive demo enters guided setup; explicit Grok launch connects its runtime before server startup',async()=>{
 const calls:DemoCommand[]=[],options={interactive:true,npmPath:'/fixture/npm',nodeVersion:'22.16.0',log:()=>{},run:async(c:DemoCommand)=>{calls.push(c);return ok;}};
 await demoLive([],options);assert.ok(calls.at(-1)?.args.includes('--connect'));assert.equal(calls.length,2);
 calls.length=0;await demoLive(['--with-grok'],options);assert.equal(calls.length,3);assert.deepEqual(calls[1].args,['--experimental-strip-types','scripts/grok-personal-setup.ts','connect']);assert.equal(calls[1].purpose,'grok-setup');assert.equal(calls[2].purpose,'server');
});
test('Grok connection derives each OS user runtime and installs before login/check with no manual settings',async t=>{
 const home=mkdtempSync(join(tmpdir(),'synqo-new-user-'));t.after(()=>rmSync(home,{recursive:true,force:true}));const events:string[]=[];
 const result=await personalGrokSetup('connect',new AbortController().signal,{env:{HOME:home},install:async(base)=>{
  events.push('install');assert.equal(base,join(home,'.local/share/synqo/grok'));const env=personalGrokEnvironment({HOME:home});
  for(const key of ['GROK_BUILD_PODMAN','GROK_BUILD_LINUX_BINARY','GROK_BUILD_VM_IMAGE']){mkdirSync(join(env[key]!,'..'),{recursive:true});writeFileSync(env[key]!,'fixture');}
 },command:env=>({file:'/fixture/verified-grok',args:['login','--oauth'],home:env!.GROK_BUILD_AUTH_HOME!}),login:async c=>{
  events.push('login');mkdirSync(c.home,{recursive:true,mode:0o700});writeFileSync(join(c.home,'auth.json'),'{}',{mode:0o600});return 0;
 },check:async()=>{events.push('authenticate-only');}});
 assert.deepEqual(events,['install','login','authenticate-only']);assert.equal(result.authentication,'passed');assert.equal(result.inferencePerformed,false);
});
test('Gemini-only guided startup needs no OpenAI or Claude account and opens no discussion',async t=>{
 environment(t);const root=mkdtempSync(join(tmpdir(),'synqo-google-start-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const bundle=join(root,'bundle');mkdirSync(bundle);writeFileSync(join(bundle,'gemini.js'),'fixture');writeFileSync(join(root,'package.json'),'{"name":"@google/gemini-cli","version":"0.65.0"}');process.env.GEMINI_CLI_PATH=join(bundle,'gemini.js');
 let nativeChecks=0;const app=await preparePersonalDiscussion(['--enable-inference','--connect'],async()=>{nativeChecks++;throw Error('unselected');},()=>{},{connect:async()=>{assert.equal(process.env.KOINOUS_ENABLE_INFERENCE,'0');return ['gemini'];}});t.after(()=>app.shutdown());
 let payload='';await app.handler({method:'GET',url:'/api/health',headers:{}} as IncomingMessage,{writeHead(){},end(body:string){payload=body;}} as unknown as ServerResponse);
 assert.equal(nativeChecks,0);assert.deepEqual(JSON.parse(payload).agents,['gemini','gemini-2']);assert.equal(app.engine.sessions.size,0);assert.equal(process.env.GROK_BUILD_ENABLE_INFERENCE,'0');
});
test('Gemini account setup keeps the account in a per-user profile and selects no model session',async t=>{
 environment(t);const root=mkdtempSync(join(tmpdir(),'synqo-google-connect-'));t.after(()=>rmSync(root,{recursive:true,force:true}));process.env.HOME=root;delete process.env.GEMINI_CLI_PATH;
 const base=join(root,'.local/share/synqo/gemini'),cli=join(base,'cli/node_modules/@google/gemini-cli/bundle/gemini.js');
 mkdirSync(base,{recursive:true,mode:0o700});
 mkdirSync(join(cli,'..'),{recursive:true});writeFileSync(cli,'fixture');writeFileSync(join(cli,'../../package.json'),'{"name":"@google/gemini-cli","version":"0.65.0"}');
 let auth=0;await connectGemini(new AbortController().signal,{authenticate:async(file,home)=>{assert.equal(file,realpathSync(cli));assert.equal(home,join(base,'login'));writeFileSync(join(home,'.gemini/oauth_creds.json'),'{}',{mode:0o600});auth++;}});
 assert.equal(auth,1);assert.equal(process.env.GEMINI_AUTH_HOME,join(base,'login'));assert.equal(process.env.GEMINI_CLI_PATH,realpathSync(cli));
});
test('production Gemini connector uses only initialize and Google authenticate, strips keys, and waits for cleanup',async t=>{
 environment(t);const root=realpathSync(mkdtempSync(join(tmpdir(),'synqo-google-protocol-')));t.after(()=>rmSync(root,{recursive:true,force:true}));process.env.HOME=root;process.env.GOOGLE_API_KEY='NEVER_FORWARD';
 const base=join(root,'.local/share/synqo/gemini'),cli=join(base,'cli/node_modules/@google/gemini-cli/bundle/gemini.js');mkdirSync(base,{recursive:true,mode:0o700});mkdirSync(join(cli,'..'),{recursive:true});writeFileSync(join(cli,'../../package.json'),'{"name":"@google/gemini-cli","version":"0.65.0"}');process.env.GEMINI_CLI_PATH=cli;
 writeFileSync(cli,`const fs=require('node:fs'),path=require('node:path'),readline=require('node:readline');
 const methods=[];readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);methods.push(m.method);
 let result={};if(m.method==='initialize')result={protocolVersion:1,authMethods:[{id:'oauth-personal'}]};
 else if(m.method==='authenticate'&&m.params.methodId==='oauth-personal'){
 fs.writeFileSync(path.join(process.env.HOME,'.gemini/oauth_creds.json'),'{}',{mode:384});
 fs.writeFileSync(path.join(process.env.HOME,'.gemini/probe.json'),JSON.stringify({methods,cwd:process.cwd(),key:process.env.GOOGLE_API_KEY,live:process.env.KOINOUS_ENABLE_INFERENCE}));
 }else process.exit(2);console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result}));});`);
 await connectGemini(new AbortController().signal);const data=JSON.parse(readFileSync(join(base,'login/.gemini/probe.json'),'utf8'));
 assert.deepEqual(data.methods,['initialize','authenticate']);assert.equal(data.key,undefined);assert.equal(data.live,'0');assert.equal(existsSync(data.cwd),false);
});
