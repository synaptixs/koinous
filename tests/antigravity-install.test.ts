import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,existsSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {installAntigravity} from '../src/antigravity-install.ts';
import {geminiInstallation} from '../src/gemini.ts';
test('Antigravity rejects unverified downloads without publishing a binary or executing scripts',{skip:process.platform!=='darwin'||process.arch!=='arm64'},async t=>{
 const root=mkdtempSync(join(tmpdir(),'synqo-agy-install-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 await assert.rejects(installAntigravity(root,new AbortController().signal,async(_url,options)=>{assert.equal(options?.redirect,'error');return new Response('SYNTHETIC_CORRUPT');}),/checksum/);
 assert.equal(existsSync(join(root,'agy-1.5.32')),false);assert.equal(existsSync(join(root,'install.lock')),false);
 mkdirSync(join(root,'install.lock'));let called=false;await assert.rejects(installAntigravity(root,new AbortController().signal,async()=>{called=true;throw Error();}));assert.equal(called,false);
});
test('verified official Antigravity archive installs privately without login or inference',{skip:!process.env.SYNQO_ANTIGRAVITY_TEST_ARCHIVE},async t=>{
 const root=mkdtempSync(join(tmpdir(),'synqo-agy-real-archive-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const archive=readFileSync(process.env.SYNQO_ANTIGRAVITY_TEST_ARCHIVE!);await installAntigravity(root,new AbortController().signal,async()=>new Response(archive));
 assert.ok(geminiInstallation(join(root,'agy-1.5.32')).cli.endsWith('agy-1.5.32'));
});
