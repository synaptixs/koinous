import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createReadStream,mkdtempSync,rmSync,readFileSync,existsSync,readdirSync} from 'node:fs';
import {Readable} from 'node:stream';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {verifiedDownload,installPersonalGrokRuntime,PODMAN_PACKAGE,GROK_MACHINE_IMAGE,GROK_PERSONAL_HOSTS} from '../src/grok-runtime-install.ts';
import {vmCommand} from '../src/vm-command.ts';
function fixture(t:test.TestContext){const root=mkdtempSync(join(tmpdir(),'synqo-runtime-download-'));t.after(()=>rmSync(root,{recursive:true,force:true}));return root;}
test('runtime download validates pinned contents before publishing and reuses only verified files',async t=>{
 const root=fixture(t),path=join(root,'file'),content='verified fixture',artifact={url:'https://official.example/artifact',sha256:createHash('sha256').update(content).digest('hex'),max:100};let calls=0;
 const fetcher:typeof fetch=async()=>{calls++;return new Response(content);};
 await verifiedDownload(artifact,path,new AbortController().signal,fetcher);assert.equal(readFileSync(path,'utf8'),content);
 await verifiedDownload(artifact,path,new AbortController().signal,fetcher);assert.equal(calls,1);
 await assert.rejects(verifiedDownload({...artifact,sha256:'0'.repeat(64)},path,new AbortController().signal,fetcher),/verification/);assert.equal(readFileSync(path,'utf8'),content);
});
test('bad checksum, overflow, unsafe redirects and cancellation publish no runtime artifact or temporary files',async t=>{
 const root=fixture(t),path=join(root,'file'),artifact={url:'https://official.example/artifact',sha256:'0'.repeat(64),max:4};
 for(const response of [new Response('bad'),new Response('overflow'),new Response(null,{status:302,headers:{location:'http://insecure.example/artifact'}})]){
  await assert.rejects(verifiedDownload(artifact,path,new AbortController().signal,async()=>response));assert.equal(existsSync(path),false);assert.deepEqual(readdirSync(root),[]);
 }
 await assert.rejects(verifiedDownload(artifact,path,AbortSignal.abort(),async()=>{throw Error('must not fetch');}),/abort/i);
});
test('official artifact pins and default egress are finite and do not admit wildcard destinations',()=>{
 for(const artifact of [PODMAN_PACKAGE,GROK_MACHINE_IMAGE]){assert.match(artifact.sha256,/^[a-f0-9]{64}$/);assert.equal(new URL(artifact.url).protocol,'https:');}
 assert.deepEqual(GROK_PERSONAL_HOSTS,['cli-chat-proxy.grok.com','accounts.x.ai','auth.x.ai','grok.com']);
});
test('real official artifacts produce a private working engine and cached guest/image without installing host services',{
 skip:!process.env.SYNQO_GROK_TEST_PODMAN_PACKAGE||!process.env.SYNQO_GROK_TEST_IMAGE||!process.env.SYNQO_GROK_TEST_LINUX_ARCHIVE,
},async t=>{
 const root=fixture(t),source=new Map([[PODMAN_PACKAGE.url,process.env.SYNQO_GROK_TEST_PODMAN_PACKAGE!],[GROK_MACHINE_IMAGE.url,process.env.SYNQO_GROK_TEST_IMAGE!],['https://x.ai/cli/grok-1.0.70-linux-aarch64.gz',process.env.SYNQO_GROK_TEST_LINUX_ARCHIVE!]]);
 const paths=await installPersonalGrokRuntime(root,new AbortController().signal,{download:(artifact,path,signal)=>verifiedDownload(artifact,path,signal,async()=>new Response(Readable.toWeb(createReadStream(source.get(artifact.url)!)) as ReadableStream))});
 assert.match(await vmCommand(paths.podman,['--version'],10000),/5\.8\.3/);assert.deepEqual(JSON.parse(await vmCommand(paths.podman,['machine','list','--format','json'],10000)),[]);
 const wrapper=readFileSync(paths.podman,'utf8');assert.match(wrapper,/XDG_CONFIG_HOME=/);assert.match(wrapper,/XDG_DATA_HOME=/);assert.doesNotMatch(wrapper,/sudo|installer|docker.sock/);assert.equal(existsSync(join(root,'runtime-install.lock')),false);
});
