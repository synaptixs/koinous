import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync,statSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {projectAntigravityLogin} from '../src/antigravity-auth.ts';
const sample={token:{access_token:'SYNTHETIC_ACCESS',refresh_token:'SYNTHETIC_REFRESH'},unified:true,writer_id:'SYNTHETIC_METADATA'};
function fixture(t:test.TestContext){
 const root=mkdtempSync(join(tmpdir(),'synqo-agy-projection-')),source=join(root,'source'),home=join(root,'target');for(const p of [source,home])mkdirSync(p,{mode:0o700});mkdirSync(join(source,'.gemini/antigravity-cli'),{recursive:true,mode:0o700});
 writeFileSync(join(source,'.gemini/antigravity-unified-session'),'');t.after(()=>rmSync(root,{recursive:true,force:true}));return {root,source,home};
}
test('active unified credential is read once, projected privately with metadata, never copies settings or inactive login',async t=>{
 const f=fixture(t),scope='Library/Application Support/Antigravity/credential-user-scope';mkdirSync(join(f.source,'Library/Application Support/Antigravity'),{recursive:true});writeFileSync(join(f.source,scope),'SYNTHETIC_SCOPE');writeFileSync(join(f.source,'.gemini/antigravity-cli/settings.json'),'{"hooks":"MUST_NOT_COPY"}');writeFileSync(join(f.source,'.gemini/antigravity-cli/antigravity-oauth-token'),'INACTIVE_DECOY');
 const raw=Buffer.from('go-keyring-base64:'+Buffer.from(JSON.stringify(sample)).toString('base64'));let calls=0;
 const auth=await projectAntigravityLogin(f.home,new AbortController().signal,{sourceHome:f.source,fileOnly:false,readKeychain:async session=>{calls++;assert.equal(session,'unified');return raw;}});
 assert.deepEqual(auth,{session:'unified',credentialSource:'keychain'});assert.equal(calls,1);assert.ok(raw.every(b=>b===0));
 const target=join(f.home,'.gemini/antigravity-cli/antigravity-oauth-token');assert.deepEqual(JSON.parse(readFileSync(target,'utf8')),sample);assert.equal(statSync(target).mode&0o777,0o600);assert.equal(statSync(join(f.home,'.gemini')).mode&0o777,0o700);
 assert.equal(readFileSync(join(f.home,scope),'utf8'),'SYNTHETIC_SCOPE');assert.ok(existsSync(join(f.home,'.gemini/antigravity-unified-session')));assert.equal(existsSync(join(f.home,'.gemini/antigravity-cli/settings.json')),false);assert.equal(existsSync(join(f.home,'.gemini/antigravity-cli/antigravity-oauth-token-unified')),false);assert.equal(readFileSync(join(f.source,'.gemini/antigravity-cli/antigravity-oauth-token'),'utf8'),'INACTIVE_DECOY');
});
test('explicit legacy session reads only legacy and never transfers the unified selector or scope',async t=>{
 const f=fixture(t);let read='';const auth=await projectAntigravityLogin(f.home,new AbortController().signal,{sourceHome:f.source,unifiedLogin:'false',fileOnly:false,readKeychain:async session=>{read=session;return Buffer.from(JSON.stringify({...sample,unified:false}));}});
 assert.equal(read,'legacy');assert.equal(auth.session,'legacy');assert.equal(existsSync(join(f.home,'.gemini/antigravity-unified-session')),false);assert.equal(existsSync(join(f.home,'Library')),false);assert.ok(existsSync(join(f.home,'.gemini/antigravity-cli/antigravity-oauth-token')));
});
test('missing active credential never falls back to another account; keychain failures never fall back to files',async t=>{
 const f=fixture(t);writeFileSync(join(f.source,'.gemini/antigravity-cli/antigravity-oauth-token'),JSON.stringify({...sample,unified:false}));
 await assert.rejects(projectAntigravityLogin(f.home,new AbortController().signal,{sourceHome:f.source,fileOnly:false,readKeychain:async()=>null}),/could not be reused safely/);
 writeFileSync(join(f.source,'.gemini/antigravity-cli/antigravity-oauth-token'),JSON.stringify(sample));
 await assert.rejects(projectAntigravityLogin(f.home,new AbortController().signal,{sourceHome:f.source,fileOnly:false,readKeychain:async()=>{throw Error('SECRET_MUST_NOT_ESCAPE');}}),e=>e instanceof Error&&!e.message.includes('SECRET'));
 assert.equal(existsSync(join(f.home,'.gemini')),false);
});
test('an explicitly configured file profile never queries or substitutes the OS keychain',async t=>{
 const f=fixture(t),path=join(f.source,'.gemini/antigravity-cli/antigravity-oauth-token');writeFileSync(path,JSON.stringify(sample),{mode:0o600});
 const auth=await projectAntigravityLogin(f.home,new AbortController().signal,{sourceHome:f.source,fileOnly:true,readKeychain:async()=>{throw Error('must not query');}});assert.equal(auth.credentialSource,'file');assert.deepEqual(JSON.parse(readFileSync(path,'utf8')),sample);
});
test('active-file fallback requires item absence and uses exactly that session',async t=>{
 const f=fixture(t);writeFileSync(join(f.source,'.gemini/antigravity-cli/antigravity-oauth-token'),JSON.stringify(sample));
 const auth=await projectAntigravityLogin(f.home,new AbortController().signal,{sourceHome:f.source,fileOnly:false,readKeychain:async()=>null});assert.equal(auth.credentialSource,'file');assert.equal(auth.session,'unified');
});
test('corrupt envelopes, symlinks, oversized credentials and cancellation fail without exposing contents',async t=>{
 for(const value of ['go-keyring-base64:invalid???','SECRET_MUST_NOT_ESCAPE','null','[]','x'.repeat(65537)]){
  const f=fixture(t);await assert.rejects(projectAntigravityLogin(f.home,new AbortController().signal,{sourceHome:f.source,fileOnly:false,readKeychain:async()=>Buffer.from(value)}),e=>e instanceof Error&&!e.message.includes('SECRET'));assert.equal(existsSync(join(f.home,'.gemini')),false);
 }
 const f=fixture(t),file=join(f.source,'.gemini/antigravity-cli/antigravity-oauth-token');writeFileSync(join(f.root,'secret'),JSON.stringify(sample));symlinkSync(join(f.root,'secret'),file);await assert.rejects(projectAntigravityLogin(f.home,new AbortController().signal,{sourceHome:f.source,fileOnly:true}));
 const controller=new AbortController();controller.abort();let called=false;await assert.rejects(projectAntigravityLogin(f.home,controller.signal,{readKeychain:async()=>{called=true;return null;}}));assert.equal(called,false);
});

test('production keychain reader uses one fixed active item, strips inherited secrets, and distinguishes absence from failure',{skip:process.platform!=='darwin'},async()=>{
 const {readAntigravityKeychain}=await import('../src/antigravity-auth.ts');const {spawn}=await import('node:child_process');
 const signal=new AbortController().signal;let calls=0;
 const value=await readAntigravityKeychain('unified',signal,(args,options)=>{
  calls++;assert.deepEqual(args,['find-generic-password','-s','gemini','-a','antigravity-unified','-w']);assert.equal(options.shell,false);assert.equal(options.detached,true);assert.deepEqual(Object.keys(options.env!).sort(),['HOME','LANG','PATH']);
  return spawn(process.execPath,['-e',"process.stdout.write('go-keyring-base64:U1lOVEhFVElDX09OTFk=')"],{...options,stdio:['ignore','pipe','pipe']});
 });assert.equal(calls,1);assert.equal(value?.toString(),'go-keyring-base64:U1lOVEhFVElDX09OTFk=');value?.fill(0);
 for(const code of [44,1]){
  const pending=readAntigravityKeychain('legacy',signal,(args,options)=>{assert.deepEqual(args,['find-generic-password','-s','gemini','-a','antigravity','-w']);return spawn(process.execPath,['-e',`console.error('SECRET_MUST_NOT_ESCAPE');process.exit(${code})`],{...options,stdio:['ignore','pipe','pipe']});});
  if(code===44)assert.equal(await pending,null);else await assert.rejects(pending,e=>e instanceof Error&&!e.message.includes('SECRET'));
 }
});
test('keychain reader bounds output and awaits child cleanup after cancellation',{skip:process.platform!=='darwin'},async()=>{
 const {readAntigravityKeychain}=await import('../src/antigravity-auth.ts');const {spawn}=await import('node:child_process');
 await assert.rejects(readAntigravityKeychain('unified',new AbortController().signal,(_args,options)=>spawn(process.execPath,['-e',"process.stdout.write('x'.repeat(140000));setTimeout(()=>{},30000)"],{...options,stdio:['ignore','pipe','pipe']})));
 const controller=new AbortController();let closed=false;const pending=readAntigravityKeychain('unified',controller.signal,(_args,options)=>{const child=spawn(process.execPath,['-e','setTimeout(()=>{},30000)'],{...options,stdio:['ignore','pipe','pipe']});child.once('close',()=>{closed=true;});return child;});setTimeout(()=>controller.abort(),100);await assert.rejects(pending);assert.equal(closed,true);
});
