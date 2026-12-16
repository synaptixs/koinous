import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer,request} from 'node:http';
import {mkdtempSync,rmSync,readFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {createApplication} from '../src/server.ts';
import {createProtectedApplication} from '../src/secure-server.ts';
import {GeminiConnectionCheck,type GeminiAuthChecker} from '../src/provider-auth-check.ts';
import {digest} from '../src/security.ts';
const result:Awaited<ReturnType<GeminiAuthChecker>>={provider:'gemini',transport:'antigravity',version:'1.5.32',authentication:'passed',profile:'existing-native',credentialSource:'keychain',credentialSession:'unified',discussionConnection:'connected',isolation:'passed',browserLoginStarted:false,inferencePerformed:false,entitlement:'not-verified'};
const supported={skip:process.platform!=='darwin'||process.arch!=='arm64'};
async function fixture(t:test.TestContext,check:GeminiAuthChecker,mode='real',enabled=true){
 const directory=mkdtempSync(join(tmpdir(),'synqo-auth-ui-'));let app:ReturnType<typeof createApplication>;
 const server=createServer((req,res)=>void app.handler(req,res));await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const address=server.address();assert.ok(address&&typeof address!=='string');
 let factoryCalls=0;app=createApplication({mode,port:address.port,outputDir:directory,defaults:{providers:['codex','claude'],models:{codex:'',claude:''}},personalAccountChecks:enabled,geminiAuthChecker:check,adapterFactory:()=>{factoryCalls++;throw Error('must not construct inference adapters');}});
 t.after(async()=>{await app.shutdown();await new Promise<void>(resolve=>server.close(()=>resolve()));rmSync(directory,{recursive:true,force:true});});
 const url='http://127.0.0.1:'+address.port;
 const post=(body='{}',headers:Record<string,string>={},path='/api/provider-auth/gemini/check')=>fetch(url+path,{method:'POST',headers:{'Content-Type':'application/json','X-Synqo-Auth-Check':'1',Origin:url,...headers},body});
 return {app,directory,url,post,get factoryCalls(){return factoryCalls;}};
}
test('local app check returns only authenticated metadata, never constructs adapters or creates/saves sessions',supported,async t=>{
 let calls=0;const f=await fixture(t,async()=>{calls++;return {...result,identity:'SECRET_IDENTITY',token:'SECRET_TOKEN'};});
 const health=await (await fetch(f.url+'/api/health')).json();assert.equal(calls,0);assert.equal(health.providerAuthChecks.gemini.available,true);
 const response=await f.post();assert.equal(response.status,200);const text=await response.text(),value=JSON.parse(text);assert.equal(value.authentication,'passed');assert.equal(value.isolation,'passed');assert.equal(value.inferencePerformed,false);assert.equal(value.browserLoginStarted,false);assert.match(value.checkedAt,/Z$/);assert.doesNotMatch(text,/SECRET/);
 assert.equal(calls,1);assert.equal(f.factoryCalls,0);assert.equal(f.app.engine.sessions.size,0);assert.deepEqual(readdirSync(f.directory),[]);
});
test('auth route rejects cross-origin, nonlocal host, wrong methods, query/config/prompt/credential payloads before a check',supported,async t=>{
 let calls=0;const f=await fixture(t,async()=>{calls++;return result;});
 for(const headers of [{Origin:'https://evil.example'},{Origin:'https://127.0.0.1:'+new URL(f.url).port},{'Sec-Fetch-Site':'cross-site'}] as Record<string,string>[])assert.equal((await f.post('{}',headers)).status,403,JSON.stringify(headers));
 const deniedHost=await new Promise<number>(resolve=>{const req=request(f.url+'/api/provider-auth/gemini/check',{method:'POST',headers:{Host:'evil.example','Content-Type':'application/json','X-Synqo-Auth-Check':'1'}},res=>{res.resume();resolve(res.statusCode!);});req.end('{}');});assert.equal(deniedHost,403);
 assert.equal((await fetch(f.url+'/api/provider-auth/gemini/check')).status,405);
 for(const body of ['{"prompt":"do work"}','{"credential":"SECRET"}','{"cli":"/tmp/other"}','null','[]','{bad','{"x":"'+'x'.repeat(1100)+'"}'])assert.equal((await f.post(body)).status,400);
 assert.equal((await f.post('{}',{},'/api/provider-auth/gemini/check?model=abc')).status,400);assert.equal((await f.post('{}',{'X-Synqo-Auth-Check':'0'})).status,400);assert.equal((await f.post('{}',{'Content-Type':'text/plain'})).status,400);assert.equal(calls,0);
});
test('concurrent app checks fail busy; client disconnect cancels and waits for check cleanup',supported,async t=>{
 let entered!:()=>void,finished!:()=>void,closed=false;const started=new Promise<void>(resolve=>entered=resolve),cleaned=new Promise<void>(resolve=>finished=resolve);
 const f=await fixture(t,signal=>new Promise((_resolve,reject)=>{entered();signal.addEventListener('abort',()=>setTimeout(()=>{closed=true;finished();reject(Error('SECRET_NATIVE_ERROR'));},20),{once:true});}));
 const controller=new AbortController(),pending=fetch(f.url+'/api/provider-auth/gemini/check',{method:'POST',headers:{'Content-Type':'application/json','X-Synqo-Auth-Check':'1',Origin:f.url},body:'{}',signal:controller.signal});
 await started;assert.equal((await f.post()).status,409);controller.abort();await assert.rejects(pending);await cleaned;assert.equal(closed,true);assert.equal(f.app.engine.sessions.size,0);
});
test('check failures are sanitized and never reported connected',supported,async t=>{
 const f=await fixture(t,async()=>{throw Error('SECRET_TOKEN stderr private home');});const response=await f.post();assert.equal(response.status,503);const text=await response.text();assert.doesNotMatch(text,/SECRET|private home/);assert.equal(JSON.parse(text).authentication,'not-verified');assert.equal(f.factoryCalls,0);
});
test('mock/explicitly disabled applications cannot read a personal account',async t=>{
 let calls=0;for(const [mode,enabled] of [['mock',true],['real',false]] as const){const f=await fixture(t,async()=>{calls++;return result;},mode,enabled);assert.equal((await f.post()).status,403);assert.equal((await (await fetch(f.url+'/api/health')).json()).providerAuthChecks.gemini.available,false);}assert.equal(calls,0);
});
test('shutdown cancels and awaits the owned authentication operation; unsafe checker results are refused',async()=>{
 let entered!:()=>void,cleaned=false;const started=new Promise<void>(resolve=>entered=resolve);
 const check=new GeminiConnectionCheck(signal=>new Promise((_resolve,reject)=>{entered();signal.addEventListener('abort',()=>setTimeout(()=>{cleaned=true;reject(Error('SECRET'));},10));}));
 const pending=check.run(new AbortController().signal);await started;const failure=assert.rejects(pending);await check.shutdown();await failure;assert.equal(cleaned,true);await assert.rejects(check.run(new AbortController().signal),/shutting down/);
 const unsafe=new GeminiConnectionCheck(async()=>({...result,inferencePerformed:true}));await assert.rejects(unsafe.run(new AbortController().signal),/Could not verify/);await unsafe.shutdown();
});
test('protected tenant routes refuse personal Google checks and never advertise the capability',async t=>{
 const root=mkdtempSync(join(tmpdir(),'synqo-protected-auth-')),token='a'.repeat(43),app=createProtectedApplication({root,mode:'mock',port:3031,principals:[{subject:'alice',tenant:'alpha',tokenSha256:digest(token)}]});t.after(async()=>{await app.shutdown();rmSync(root,{recursive:true,force:true});});
 const {Readable}=await import('node:stream');const req=Object.assign(Readable.from(['{}']),{method:'POST',url:'/api/provider-auth/gemini/check',headers:{host:'127.0.0.1:3031',authorization:'Bearer '+token}});let status=0,text='';await app.handler(req as any,{writeHead(code:number){status=code;},end(value:string){text+=value;}} as any);assert.equal(status,403);assert.match(text,/personal_provider_auth_unavailable/);
});

class Element{
 hidden=false;disabled=false;textContent='';dataset:Record<string,string>={};attributes:Record<string,string>={};children:Element[]=[];onclick?:()=>Promise<void>|void;
 setAttribute(key:string,value:string){this.attributes[key]=value;}append(...children:Element[]){this.children.push(...children);}replaceChildren(...children:Element[]){this.children=children;}
 set innerHTML(_value:string){throw Error('HTML interpolation prohibited');}
}
function ui(fetcher:typeof fetch){const ids=['geminiConnection','checkGeminiConnection','cancelGeminiConnection','geminiConnectionStatus','geminiConnectionDetails','geminiConnectionNote'];const elements=Object.fromEntries(ids.map(id=>[id,new Element()]));const context:any={document:{getElementById:(id:string)=>elements[id],createElement:()=>new Element()},fetch:fetcher,AbortController};runInNewContext(readFileSync(new URL('../public/provider-auth-ui.js',import.meta.url),'utf8'),context);return {elements,helper:context.synqoProviderAuth};}
test('UI checks only on explicit click with an empty body; renders connected transport, existing login and no prompts',async()=>{
 const calls:any[]=[];const f=ui(async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({...result,checkedAt:'2026-12-16T15:00:00Z'})} as Response;});assert.equal(calls.length,0);f.helper.configure({available:true,enabledForDiscussions:true});assert.equal(calls.length,0);assert.equal(f.elements.geminiConnection.hidden,false);await f.elements.checkGeminiConnection.onclick!();assert.equal(calls.length,1);assert.equal(calls[0].url,'/api/provider-auth/gemini/check');assert.equal(calls[0].options.body,'{}');assert.equal(calls[0].options.headers['X-Synqo-Auth-Check'],'1');assert.equal(f.elements.geminiConnection.dataset.state,'passed');assert.match(f.elements.geminiConnectionStatus.textContent,/existing Antigravity login/);assert.equal(f.elements.geminiConnectionDetails.children.map(e=>e.textContent).join('|'),'Transport|Antigravity 1.5.32|Login|Existing account · macOS Keychain|Isolation|Passed|Model prompts|None');
});
test('UI disables duplicate checks, supports cancellation, hides unavailable/tenant capability and never shows raw provider errors',async()=>{
 let calls=0;const f=ui((_url,options)=>new Promise((_resolve,reject)=>{calls++;options!.signal!.addEventListener('abort',()=>reject(Error('SECRET_NATIVE_OUTPUT')));}));f.helper.configure({available:true});const pending=f.elements.checkGeminiConnection.onclick!();assert.equal(f.elements.checkGeminiConnection.disabled,true);assert.equal(f.helper.pending(),true);await f.elements.checkGeminiConnection.onclick!();assert.equal(calls,1);f.elements.cancelGeminiConnection.onclick!();await pending;assert.equal(f.helper.pending(),false);assert.equal(f.elements.geminiConnection.dataset.state,'cancelled');assert.doesNotMatch(f.elements.geminiConnectionStatus.textContent,/SECRET/);f.helper.configure(undefined);assert.equal(f.elements.geminiConnection.hidden,true);assert.equal(f.elements.checkGeminiConnection.disabled,true);
 const failed=ui(async()=>({ok:false,json:async()=>({error:'SECRET_TOKEN'})} as Response));failed.helper.configure({available:true});await failed.elements.checkGeminiConnection.onclick!();assert.equal(failed.elements.geminiConnection.dataset.state,'failed');assert.doesNotMatch(failed.elements.geminiConnectionStatus.textContent,/SECRET/);
});
