import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,symlinkSync,chmodSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {demoLive,configuredDemoProviders,localGrokEnvironment,localKnowledgeEnvironment,runDemoCommand} from '../scripts/demo-live.ts';
import {grokSetupStatus,requireGrokSetup,personalGrokSetup,grokLoginCommand,GROK_SETUP_SETTINGS,personalGrokEnvironment,installPersonalGrokBinary,GROK_LOGIN_URL,runGrokLogin} from '../src/grok-setup.ts';
import {vmConfig} from '../src/grok-vm-lifecycle.ts';
const ok={code:0,stdout:'',stderr:''};
function fixture(t:test.TestContext){const root=mkdtempSync(join(tmpdir(),'synqo-grok-setup-'));mkdirSync(join(root,'auth'),{mode:0o700});writeFileSync(join(root,'auth/auth.json'),'{}',{mode:0o600});writeFileSync(join(root,'artifact'),'fixture');t.after(()=>rmSync(root,{recursive:true,force:true}));return {root,env:{GROK_BUILD_AUTH_HOME:join(root,'auth'),GROK_BUILD_PODMAN:join(root,'artifact'),GROK_BUILD_LINUX_BINARY:join(root,'artifact'),GROK_BUILD_VM_IMAGE:join(root,'artifact'),GROK_BUILD_VM_IMAGE_SHA256:'a'.repeat(64),GROK_BUILD_EGRESS_HOSTS:'["grok.com"]'}};}
test('Grok settings survive local .env with explicit precedence, never load credentials/live flags, and leave KG settings unchanged',t=>{
 const {root}=fixture(t);writeFileSync(join(root,'.env'),'GROK_BUILD_AUTH_HOME="/private/profile with spaces"\nGROK_BUILD_EGRESS_HOSTS=\'["grok.com"]\'\nGROK_BUILD_VM_IMAGE_SHA256='+ 'a'.repeat(64)+'\nSYNQO_KNOWLEDGE_REGISTRY=/registered/graphs.json\nXAI_API_KEY=SECRET\nGROK_BUILD_ENABLE_INFERENCE=1\nGROK_AUTH_PROVIDER_COMMAND=BAD\nGROK_CLI_CHAT_PROXY_BASE_URL=https://bad.invalid\n');
 const before=readFileSync(join(root,'.env'),'utf8');assert.deepEqual(localGrokEnvironment(root,{GROK_BUILD_AUTH_HOME:'/override'}),{GROK_BUILD_AUTH_HOME:'/override',GROK_BUILD_VM_IMAGE_SHA256:'a'.repeat(64),GROK_BUILD_EGRESS_HOSTS:'["grok.com"]'});assert.deepEqual(localKnowledgeEnvironment(root,{}),{SYNQO_KNOWLEDGE_REGISTRY:'/registered/graphs.json'});assert.equal(readFileSync(join(root,'.env'),'utf8'),before);
 rmSync(join(root,'.env'));symlinkSync(join(root,'artifact'),join(root,'.env'));assert.throws(()=>localGrokEnvironment(root,{}),/Cannot read local Grok configuration/);
});
test('launcher forwards all Grok settings only to server/explicit setup and strips API keys and inherited inference',async()=>{
 const keys=[...GROK_SETUP_SETTINGS,'XAI_API_KEY','GROK_BUILD_ENABLE_INFERENCE','KOINOUS_ENABLE_INFERENCE','SYNQO_KNOWLEDGE_REGISTRY'],before=Object.fromEntries(keys.map(k=>[k,process.env[k]]));for(const key of GROK_SETUP_SETTINGS)process.env[key]='/fixture/'+key;Object.assign(process.env,{XAI_API_KEY:'SECRET',GROK_BUILD_ENABLE_INFERENCE:'1',KOINOUS_ENABLE_INFERENCE:'1',SYNQO_KNOWLEDGE_REGISTRY:'/kg/registry'});
 try{for(const purpose of [undefined,'server','grok-setup'] as const){const r=await runDemoCommand({file:process.execPath,args:['-e',`console.log(JSON.stringify(Object.fromEntries(${JSON.stringify(keys)}.map(k=>[k,process.env[k]]))))`],capture:true,timeoutMs:5000,...(purpose?{purpose}:{})},new AbortController().signal);const env=JSON.parse(r.stdout);assert.equal(env.XAI_API_KEY,undefined);assert.equal(env.GROK_BUILD_ENABLE_INFERENCE,'0');assert.equal(env.KOINOUS_ENABLE_INFERENCE,'0');for(const key of GROK_SETUP_SETTINGS)assert.equal(env[key],purpose?'/fixture/'+key:undefined);assert.equal(env.SYNQO_KNOWLEDGE_REGISTRY,purpose==='server'?'/kg/registry':undefined);}}
 finally{for(const key of keys)if(before[key]===undefined)delete process.env[key];else process.env[key]=before[key];}
});
test('explicit Grok setup actions bypass installs and server/inference startup; combined or unknown flags fail before work',async()=>{
 for(const action of ['status','login','check']){const calls:any[]=[];await demoLive(['--grok-'+action],{npmPath:'/fixture/npm',nodeVersion:'22.16.0',run:async c=>{calls.push(c);return ok;},log:()=>{}});assert.equal(calls.length,1);assert.deepEqual(calls[0].args,['--experimental-strip-types','scripts/grok-personal-setup.ts',action]);assert.equal(calls[0].purpose,'grok-setup');assert.ok(!calls[0].args.includes('--enable-inference'));}
 await assert.rejects(demoLive(['--grok-login','--with-grok'],{npmPath:'/fixture/npm',run:async()=>{throw Error('must not run');},log:()=>{}}),/Use npm/);
});
test('readiness reports missing fields without reflecting private values and never equates a credential file with verified authentication',t=>{
 const {env,root}=fixture(t);assert.equal(grokSetupStatus(env).configured,true);assert.equal(grokSetupStatus(env).credentialPresent,true);assert.equal(grokSetupStatus(env).authentication,'not-verified');assert.doesNotThrow(()=>requireGrokSetup(env));assert.deepEqual(vmConfig(env).egressHosts,['grok.com']);assert.equal(vmConfig(env).binary,env.GROK_BUILD_LINUX_BINARY);
 for(const edit of [{GROK_BUILD_RUNTIME:'SECRET'},{GROK_BUILD_VM_IMAGE_SHA256:'SECRET'},{GROK_BUILD_EGRESS_HOSTS:'["*"]'},{GROK_BUILD_PODMAN:'SECRET'}]){const status=grokSetupStatus({...env,...edit});assert.equal(status.configured,false);assert.doesNotMatch(JSON.stringify(status),/SECRET/);assert.throws(()=>requireGrokSetup({...env,...edit}),/grok-status/);}
 chmodSync(join(root,'auth/auth.json'),0o644);assert.equal(grokSetupStatus(env).credentialPresent,false);assert.throws(()=>requireGrokSetup(env),/grok-connect/);
});
test('login and authentication check are separate, cancellable actions with no app/model dispatch and no raw credential output',async t=>{
 const {env}=fixture(t);const events:string[]=[];
 const result=await personalGrokSetup('login',new AbortController().signal,{env,command:()=>({file:'/pinned/grok',args:['login'],home:env.GROK_BUILD_AUTH_HOME}),login:async c=>{events.push(...c.args);return 0;}});assert.deepEqual(events,['login']);assert.equal((result as any).inferencePerformed,false);assert.equal((result as any).authentication,'not-verified');assert.doesNotMatch(JSON.stringify(result),/\{\}/);
 let checks=0;const status=await personalGrokSetup('check',new AbortController().signal,{env,check:async()=>{checks++;}});assert.equal(checks,1);assert.equal(status.authentication,'passed');assert.equal(status.inferencePerformed,false);
 await assert.rejects(personalGrokSetup('check',new AbortController().signal,{env:{},check:async()=>{throw Error('must not run');}}),/setup is incomplete/);await assert.rejects(personalGrokSetup('login',AbortSignal.abort(),{env}),/abort/i);assert.throws(()=>grokLoginCommand({...env,GROK_BUILD_BINARY:env.GROK_BUILD_LINUX_BINARY}),/pinned/);
});
test('actual setup child overrides inherited inference and prints only readiness metadata',async()=>{
 const r=await runDemoCommand({file:process.execPath,args:['--experimental-strip-types',fileURLToPath(new URL('../scripts/grok-personal-setup.ts',import.meta.url)),'status'],capture:true,timeoutMs:10000,purpose:'grok-setup'},new AbortController().signal);assert.equal(r.code,0);const status=JSON.parse(r.stdout);assert.equal(status.inferencePerformed,false);assert.equal(status.authentication,'not-verified');assert.ok(Array.isArray(status.missing));
});


test('pinned official login command supports the forced browser flag without logging in',{skip:!process.env.GROK_SETUP_TEST_BINARY},async t=>{
 const {root,env}=fixture(t);const {execFileSync}=await import('node:child_process');const c=grokLoginCommand({...env,GROK_BUILD_BINARY:process.env.GROK_SETUP_TEST_BINARY});assert.deepEqual(c.args,['login','--oauth']);
 const output=execFileSync(c.file,[...c.args,'--help'],{cwd:root,env:{HOME:root,GROK_HOME:c.home,GROK_DISABLE_AUTOUPDATER:'1',GROK_TELEMETRY_ENABLED:'0',KOINOUS_ENABLE_INFERENCE:'0',GROK_BUILD_ENABLE_INFERENCE:'0'},timeout:20000,encoding:'utf8'});assert.match(output,/Sign in to Grok/);assert.match(output,/--oauth/);assert.equal(grokSetupStatus(env).authentication,'not-verified');
});


test('cancelling explicit setup waits for owned cleanup longer than the generic child grace',async t=>{
 const {root}=fixture(t),ready=join(root,'ready'),cleaned=join(root,'cleaned'),abort=new AbortController();
 const code=`const fs=require('node:fs');process.on('SIGTERM',()=>setTimeout(()=>{fs.writeFileSync(process.argv[2],'done');process.exit(0)},1200));fs.writeFileSync(process.argv[1],'ready');setInterval(()=>{},1000);`;
 const pending=runDemoCommand({file:process.execPath,args:['-e',code,ready,cleaned],capture:true,timeoutMs:10000,purpose:'grok-setup'},abort.signal);const deadline=Date.now()+5000;
 while(!existsSync(ready)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));assert.ok(existsSync(ready));abort.abort();await assert.rejects(pending,/stopped/);assert.ok(existsSync(cleaned));
});


test('default personal profile is shared by login/status/runtime while explicit and empty settings retain precedence',()=>{
 const env=personalGrokEnvironment({HOME:'/private/example-user'});assert.equal(env.GROK_BUILD_AUTH_HOME,'/private/example-user/.local/share/synqo/grok/login');assert.equal(env.GROK_BUILD_BINARY,'/private/example-user/.local/share/synqo/grok/bin/grok-1.0.70');assert.equal(personalGrokEnvironment({GROK_BUILD_AUTH_HOME:''}).GROK_BUILD_AUTH_HOME,'');assert.equal(personalGrokEnvironment({GROK_BUILD_BINARY:'/explicit/pin'}).GROK_BUILD_BINARY,'/explicit/pin');
});
test('explicit login installer rejects a wrong checksum without touching an existing destination',{skip:process.platform!=='darwin'||process.arch!=='arm64'},async t=>{
 const {root}=fixture(t);const {gzipSync}=await import('node:zlib');const dest=join(root,'untouched');writeFileSync(dest,'KEEP');let requests=0;
 await assert.rejects(installPersonalGrokBinary(dest,new AbortController().signal,async(url,options)=>{requests++;assert.equal(url,GROK_LOGIN_URL);assert.equal(options?.redirect,'error');return new Response(gzipSync('wrong binary'));}),/checksum/);assert.equal(requests,1);assert.equal(readFileSync(dest,'utf8'),'KEEP');
});
test('verified official archive installs atomically into a private cache and produces the pinned login command',{skip:!process.env.GROK_SETUP_TEST_ARCHIVE},async t=>{
 const {root}=fixture(t);const dest=join(root,'bin/grok');await installPersonalGrokBinary(dest,new AbortController().signal,async()=>new Response(readFileSync(process.env.GROK_SETUP_TEST_ARCHIVE!)));
 const command=grokLoginCommand({GROK_BUILD_BINARY:dest,GROK_BUILD_AUTH_HOME:join(root,'fresh-profile')});assert.equal(command.file,dest);assert.deepEqual(command.args,['login','--oauth']);assert.equal(grokSetupStatus({GROK_BUILD_BINARY:dest,GROK_BUILD_AUTH_HOME:command.home}).credentialPresent,false);
});


test('browser-login runner uses only the private profile and cleans its workspace after success and cancellation',async t=>{
 const {root,env}=fixture(t),observed=join(root,'observed'),ready=join(root,'login-ready');const before=process.env.XAI_API_KEY;process.env.XAI_API_KEY='NEVER_FORWARD';t.after(()=>{if(before===undefined)delete process.env.XAI_API_KEY;else process.env.XAI_API_KEY=before;});
 const code=`require('node:fs').writeFileSync(process.argv[1],JSON.stringify({cwd:process.cwd(),profile:process.env.GROK_HOME,key:process.env.XAI_API_KEY,live:process.env.KOINOUS_ENABLE_INFERENCE,grok:process.env.GROK_BUILD_ENABLE_INFERENCE}));`;
 assert.equal(await runGrokLogin({file:process.execPath,args:['-e',code,observed],home:env.GROK_BUILD_AUTH_HOME},new AbortController().signal),0);const data=JSON.parse(readFileSync(observed,'utf8'));assert.equal(data.key,undefined);assert.equal(data.profile,env.GROK_BUILD_AUTH_HOME);assert.equal(data.live,'0');assert.equal(data.grok,'0');assert.equal(existsSync(data.cwd),false);
 const abort=new AbortController(),pending=runGrokLogin({file:process.execPath,args:['-e',`require('node:fs').writeFileSync(process.argv[1],process.cwd());setInterval(()=>{},1000);`,ready],home:env.GROK_BUILD_AUTH_HOME},abort.signal);const deadline=Date.now()+5000;while(!existsSync(ready)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));assert.ok(existsSync(ready));abort.abort();await assert.rejects(pending,/cancelled/);assert.equal(existsSync(readFileSync(ready,'utf8')),false);
});


test('routine reuse of configured Grok never installs, logs in or runs VM authentication; explicit check remains available',async t=>{
 const {env}=fixture(t),before=readFileSync(join(env.GROK_BUILD_AUTH_HOME,'auth.json'));let checks=0;
 const options={env,install:async()=>{throw Error('MUST_NOT_INSTALL');},login:async()=>{throw Error('MUST_NOT_LOGIN');},check:async()=>{checks++;throw Error('AUTH_DEADLINE');}};
 const result=await personalGrokSetup('reuse',new AbortController().signal,options);
 assert.equal(result.authentication,'not-verified');assert.equal(result.inferencePerformed,false);assert.ok('reused' in result&&result.reused);assert.equal(checks,0);
 assert.deepEqual(readFileSync(join(env.GROK_BUILD_AUTH_HOME,'auth.json')),before);
 const old=process.env.GROK_BUILD_ENABLE_INFERENCE;process.env.GROK_BUILD_ENABLE_INFERENCE='0';t.after(()=>{if(old===undefined)delete process.env.GROK_BUILD_ENABLE_INFERENCE;else process.env.GROK_BUILD_ENABLE_INFERENCE=old;});
 await assert.rejects(personalGrokSetup('check',new AbortController().signal,options),/AUTH_DEADLINE/);assert.equal(checks,1);
 await assert.rejects(personalGrokSetup('reuse',AbortSignal.abort(),options));assert.equal(checks,1);
});
test('missing Grok credentials still require setup, while configured transport discovery is metadata only',async t=>{
 const {root,env}=fixture(t);const discovered=configuredDemoProviders(root,{...env,GEMINI_CLI_PATH:join(root,'missing-agy')});assert.deepEqual(discovered,{grok:true,gemini:false});
 rmSync(join(env.GROK_BUILD_AUTH_HOME,'auth.json'));assert.deepEqual(configuredDemoProviders(root,{...env,GEMINI_CLI_PATH:join(root,'missing-agy')}),{grok:false,gemini:false});
 let logins=0;await assert.rejects(personalGrokSetup('reuse',new AbortController().signal,{env,command:()=>({file:'/fixture/grok',args:['login'],home:env.GROK_BUILD_AUTH_HOME}),login:async()=>{logins++;return 1;},check:async()=>{throw Error('MUST_NOT_CHECK');}}),/login did not complete/);assert.equal(logins,1);
});


test('configured discovery recognizes the pinned existing Google transport without authentication or model calls',{skip:!process.env.SYNQO_GEMINI_TEST_CLI},t=>{
 const {root,env}=fixture(t);assert.deepEqual(configuredDemoProviders(root,{...env,GEMINI_CLI_PATH:process.env.SYNQO_GEMINI_TEST_CLI}),{grok:true,gemini:true});
});


test('Google transport discovery stays within the supplied home and respects explicit and empty CLI overrides',{skip:!process.env.SYNQO_GEMINI_TEST_CLI},t=>{
 const {root,env}=fixture(t),old=process.env.GEMINI_CLI_PATH;process.env.GEMINI_CLI_PATH=process.env.SYNQO_GEMINI_TEST_CLI;t.after(()=>{if(old===undefined)delete process.env.GEMINI_CLI_PATH;else process.env.GEMINI_CLI_PATH=old;});
 const source={...env,HOME:root};assert.equal(configuredDemoProviders(root,source).gemini,false);
 mkdirSync(join(root,'.local/bin'),{recursive:true});symlinkSync(process.env.SYNQO_GEMINI_TEST_CLI!,join(root,'.local/bin/agy'));assert.equal(configuredDemoProviders(root,source).gemini,true);
 assert.equal(configuredDemoProviders(root,{...source,GEMINI_CLI_PATH:''}).gemini,false);assert.equal(configuredDemoProviders(root,{...source,GEMINI_CLI_PATH:join(root,'missing')}).gemini,false);
});
