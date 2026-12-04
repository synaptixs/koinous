/** One bounded, read-only MCP session against the already installed pinned Spine. */
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const here=dirname(fileURLToPath(import.meta.url));
const allowed=new Set(['search_graph','docs_for','explain_symbol','blast_radius','regression_gaps','map_repo','file_insights','read_memory_bank']);
type Dict=Record<string,unknown>;
const object=(x:unknown):Dict=>{if(!x||typeof x!=='object'||Array.isArray(x))throw Error('BACKEND_FAILURE');return x as Dict;};
async function run(){
 const input=object(JSON.parse(readFileSync(process.argv[2]!, 'utf8')));
 const root=String(input.root), python=String(input.python), query=String(input.query);
 const topK=input.topK as number, contexts=input.context as string[];
 if(!root.startsWith('/')||!python.startsWith('/')||!Number.isInteger(topK)||topK<1||topK>20||!Array.isArray(contexts)||contexts.length>3||contexts.some(t=>!allowed.has(t)||t==='search_graph'))throw Error('BACKEND_FAILURE');
 const client=new Client({name:'synqo-spine-consumer',version:'2.1.0'});
 const env:Record<string,string>={SYNQO_SPINE_GUARD_REPORT:join(dirname(root),'guard.json'),PATH:process.env.PATH||'/usr/bin:/bin',SPINE_EMBED_MODEL:'none',HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',ORCHESTRATOR_PKG_CACHE_DIR:join(dirname(root),'cache'),ORCHESTRATOR_VECTOR_CACHE_DIR:join(dirname(root),'vectors'),SPINE_MODEL_DIR:join(dirname(root),'no-models'),KOINOUS_ENABLE_INFERENCE:'0',GROK_BUILD_ENABLE_INFERENCE:'0'};
 if(typeof input.nativeFactsSha256!=='string'||!/^[a-f0-9]{64}$/.test(input.nativeFactsSha256))throw Error('BACKEND_FAILURE');
 env.SYNQO_SPINE_SNAPSHOT_ROOT=root;env.SYNQO_SPINE_SNAPSHOT_SHA256=input.nativeFactsSha256;
 const transport=new StdioClientTransport({command:python,args:['-I','-B',join(here,'spine-mcp.py')],cwd:dirname(root),env,stderr:'pipe',maxBufferSize:256*1024});
 transport.stderr?.on('data',()=>{});
 const signal=AbortSignal.timeout(9500);
 try{
  await client.connect(transport,{signal,timeout:9500});
  const inventory=await client.listTools({}, {signal,timeout:9500});
  for(const name of ['search_graph',...contexts]){
   const tool=inventory.tools.find(t=>t.name===name);
   if(!tool||tool.annotations?.readOnlyHint!==true)throw Error('UNSUPPORTED_CAPABILITY');
  }
  const calls:Array<{tool:string;args:Dict;result:Dict}>=[];
  async function call(tool:string,args:Dict){
   const reply=await client.callTool({name:tool,arguments:{repo_path:root,...args}},undefined,{signal,timeout:9500});
   if(reply.isError)throw Error('BACKEND_FAILURE');
   let result:unknown=reply.structuredContent;
   if(!result){const block=(reply.content as Array<{type:string;text?:string}>).find(c=>c.type==='text');result=JSON.parse(block?.text||'null');}
   const data=object(result);if(data.error)throw Error('BACKEND_FAILURE');
   calls.push({tool,args,result:data});return data;
  }
  const search=await call('search_graph',{query,limit:topK});
  const symbols=search.symbols as Array<Dict>;
  if(!Array.isArray(symbols))throw Error('BACKEND_FAILURE');
  const first=symbols[0];
  for(const tool of contexts){
   if(tool==='map_repo'||tool==='read_memory_bank')await call(tool,{});
   else if(first){
    if(tool==='file_insights'){
     const path=String(first.where).replace(/:\d+$/,'');
     if(!(input.paths as string[]).includes(path))throw Error('BACKEND_FAILURE');
     await call(tool,{path});
    }else await call(tool,{symbol:String(first.id)});
   }
  }
  const text=JSON.stringify({calls});if(Buffer.byteLength(text)>256*1024)throw Error('LIMIT_EXCEEDED');
  process.stdout.write(text+'\n');
 }finally{await client.close();await transport.close();}
}
run().catch((e:unknown)=>{const message=e instanceof Error?e.message:'';const code=['UNSUPPORTED_CAPABILITY','LIMIT_EXCEEDED'].includes(message)?message:message.includes('timeout')||message.includes('abort')?'TIMEOUT':'BACKEND_FAILURE';process.stdout.write(JSON.stringify({error:code})+'\n');process.exitCode=1;});
