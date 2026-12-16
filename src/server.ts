import {AccountModelDiscovery,accountModelCatalog,type AccountCatalogLoader} from './account-model-catalog.ts';
import {GeminiConnectionCheck,ProviderAuthError,type GeminiAuthChecker} from './provider-auth-check.ts';
import {KnowledgeManagementError} from './knowledge-registry.ts';
import {FullKnowledgeLimitError} from './knowledge-client.ts';
import {CollectionError} from './knowledge-collections.ts';
import {KnowledgeSetup} from './knowledge-setup.ts';
import {savedKnowledge,standaloneReport,boundedExport} from './knowledge-export.ts';
import {researchAvailability} from './research.ts';
import {ollamaCloudSetup} from './ollama-setup.ts';
import {providerModelCatalog} from './model-catalog.ts';
import type {CatalogProvider,ModelCatalog} from './model-catalog.ts';
import {tokenAccounting} from './token-accounting.ts';
import {ollamaModels,ollamaReasoning,isOllama} from './ollama.ts';
import {PARTICIPANTS,providerFor} from './participants.ts';
import {workflowAssessment,responseValidation} from './discussion-workflow.ts';
import {createServer} from 'node:http';
import type {IncomingMessage, ServerResponse} from 'node:http';
import {pathToFileURL} from 'node:url';
import {historyQuery,historyPage} from './saved-history.ts';
import {SavedSessions,sessionSummary,TERMINAL} from './saved-sessions.ts';
import {modelDefaults, resolveSelection, defaultParticipants} from './selection.ts';
import type {Selection} from './selection.ts';
import {readFileSync,createReadStream,openSync,constants} from 'node:fs';
import {resolve} from 'node:path';
import {Engine} from './engine.ts';
import {createAdapters} from './adapters.ts';
import {REASONING_LEVELS} from './reasoning.ts';
import {enabledProviders,assertProvidersEnabled} from './provider-config.ts';
import {usageSummary} from './provider-runtime.ts';
import {boundedInt,makeReport,originalMarkdown,PROVIDER_LABELS} from './core.ts';

export function createApplication(options: {mode?: string; outputDir?: string; defaults?: Selection; port?: number; adapterFactory?: typeof createAdapters; ollamaFetch?:typeof fetch;ollamaCloudFetch?:typeof fetch;modelCatalog?:(provider:CatalogProvider)=>Promise<ModelCatalog>;knowledgeSetup?:KnowledgeSetup;personalAccountChecks?:boolean;accountModelCatalog?:AccountCatalogLoader;geminiAuthChecker?:GeminiAuthChecker} = {}) {
const port=options.port ?? boundedInt(process.env.PORT,3030,1,65535);
const host='127.0.0.1';
const mode=options.mode || process.env.MODE || 'mock';
if(!['mock','real'].includes(mode))throw new Error('MODE must be mock or real');
const initial:Selection=options.defaults ?? {providers: defaultParticipants(), models: modelDefaults()};
const defaults=Object.freeze({providers:Object.freeze([...initial.providers]),models:Object.freeze({...initial.models}),...(initial.efforts?{efforts:Object.freeze({...initial.efforts})}:{})});
const configuredModels=defaults.models;
const providers=[...resolveSelection(undefined,defaults,true).providers];
assertProvidersEnabled(providers);
const factory=options.adapterFactory ?? createAdapters;
const outputDir=options.outputDir ?? resolve('runs');
const engine=new Engine((session,stage)=>factory(mode,session.selection!.providers,session.selection!.models,stage?.effort,stage?.effort,!!stage,session.selection!.efforts),outputDir);
const saved=new SavedSessions(outputDir);
const knowledge=options.knowledgeSetup??new KnowledgeSetup();
const personalAccountChecks=(options.personalAccountChecks??mode==='real')&&mode==='real'&&process.platform==='darwin'&&process.arch==='arm64';
const googleCheck=new GeminiConnectionCheck(options.geminiAuthChecker);
const accountModels=new AccountModelDiscovery(options.accountModelCatalog??accountModelCatalog);
const cloudModels=new AccountModelDiscovery<'ollama-cloud'>((_provider,signal)=>ollamaModels('ollama-cloud',options.ollamaFetch,undefined,options.ollamaCloudFetch,signal));
const html=readFileSync(new URL('../public/index.html',import.meta.url));
const script=readFileSync(new URL('../public/app.js',import.meta.url));
const providerAuthScript=readFileSync(new URL('../public/provider-auth-ui.js',import.meta.url));
const knowledgeScript=readFileSync(new URL('../public/knowledge-ui.js',import.meta.url));
function json(res:any,code:number,obj:any){res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj));}
// Snapshot metadata is capped at 256 KiB; allow its source IDs plus query/envelope.
const knowledgeBodyLimit=320*1024;
async function body(req:any,limit=16000){let s='';for await (const chunk of req){s+=chunk;if(s.length>limit)throw new Error('Request body too large');}return JSON.parse(s || '{}');}
let stopping=false;
const active=new Set<Promise<void>>();
async function shutdown(){stopping=true;knowledge.clear();for(const s of engine.sessions.values())engine.cancel(s);await Promise.allSettled([...active,googleCheck.shutdown(),accountModels.shutdown(),cloudModels.shutdown()]);}
const handler=async(req:IncomingMessage,res:ServerResponse)=>{
  const url=new URL(req.url||'/',`http://${host}:${port}`);
  try{
    // Do not accept browser cross-origin POSTs to this localhost service.
    if(req.method==='POST'&&req.headers.origin){const origin=new URL(req.headers.origin);if(!(['localhost','127.0.0.1'].includes(origin.hostname)&&Number(origin.port)===port)){return json(res,403,{error:'Origin denied'});}}
    if(req.method==='GET'&&url.pathname==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'"});return res.end(html);}
    if(req.method==='GET'&&url.pathname==='/app.js'){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'});return res.end(script);}
    if(req.method==='GET'&&url.pathname==='/knowledge-ui.js'){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'});return res.end(knowledgeScript);}
    if(req.method==='GET'&&url.pathname==='/provider-auth-ui.js'){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'});return res.end(providerAuthScript);}
    if(url.pathname.startsWith('/api/provider-auth')){
      if(!personalAccountChecks)return json(res,403,{error:'Personal account checks are unavailable on this server.'});
      if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress??'')||!['localhost:'+port,'127.0.0.1:'+port].includes(req.headers.host??'')||req.headers['sec-fetch-site']==='cross-site'||req.headers.origin&&!['http://localhost:'+port,'http://127.0.0.1:'+port].includes(req.headers.origin))return json(res,403,{error:'Local same-origin access required.'});
      if(url.pathname!=='/api/provider-auth/gemini/check')return json(res,404,{error:'Not found'});
      if(req.method!=='POST')return json(res,405,{error:'Use the Check Gemini connection button.'});
      if(stopping)return json(res,503,{error:'Application is shutting down'});
      if(url.search||req.headers['x-synqo-auth-check']!=='1'||req.headers['content-type']?.split(';')[0]?.trim()!=='application/json')return json(res,400,{error:'Invalid connection-check request.'});
      const abort=new AbortController(),stop=()=>{if(!res.writableEnded)abort.abort();};res.once('close',stop);req.once('aborted',stop);
      try{
        let value:unknown;try{value=await body(req,1024);}catch{return json(res,400,{error:'Invalid connection-check request.'});}
        if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length)return json(res,400,{error:'Connection checks accept no prompts, credentials or configuration.'});
        const result=await googleCheck.run(abort.signal);if(!res.destroyed)return json(res,200,result);
      }catch(error){if(!res.destroyed)return json(res,error instanceof ProviderAuthError?error.status:503,{error:error instanceof ProviderAuthError?error.message:'Gemini connection check unavailable.',authentication:'not-verified',browserLoginStarted:false,inferencePerformed:false});}
      finally{res.off('close',stop);req.off('aborted',stop);}
      return;
    }
    if(url.pathname.startsWith('/api/knowledge')){
      if(req.headers.host&&!['localhost:'+port,'127.0.0.1:'+port].includes(req.headers.host))return json(res,403,{error:'Host denied'});
      if(stopping)return json(res,503,{error:'Application is shutting down'});
      const abort=new AbortController();res.on('close',()=>{if(!res.writableEnded)abort.abort();});
      try {
        if(req.method==='GET'&&url.pathname==='/api/knowledge'){const snapshots=await knowledge.catalog(abort.signal);return json(res,200,{version:1,available:snapshots.length>0,snapshots});}
        const management=url.pathname.match(/^\/api\/knowledge\/(inspect|register|build)$/);
        if(req.method==='POST'&&management)return json(res,200,await knowledge.manage(management[1] as 'inspect'|'register'|'build',await body(req,knowledgeBodyLimit),abort.signal));
        if(req.method==='POST'&&url.pathname==='/api/knowledge/preview')return json(res,200,await knowledge.preview(await body(req,knowledgeBodyLimit),abort.signal));
        if(req.method==='POST'&&url.pathname==='/api/knowledge/collections')return json(res,200,await knowledge.searchAll(await body(req,knowledgeBodyLimit),abort.signal));
        const collection=url.pathname.match(/^\/api\/knowledge\/collections\/([a-f0-9-]{36})(?:\/(item|prepare|export))?$/);
        if(collection){
          const [,handle,action]=collection;
          if(req.method==='GET'&&!action)return json(res,200,knowledge.collectionPage(handle,Number(url.searchParams.get('offset')??0),Number(url.searchParams.get('size')??50)));
          if(req.method==='POST'&&action==='item'){const value=await body(req);if(value?.version!==1||Object.keys(value).sort().join(',')!=='nativeEntityId,version')throw new CollectionError('Invalid complete-search item request.');return json(res,200,await knowledge.collectionItem(handle,value.nativeEntityId,abort.signal));}
          if(req.method==='POST'&&action==='prepare'){const value=await body(req);if(value?.version!==1||Object.keys(value).join(',')!=='version')throw new CollectionError('Invalid complete-context request.');return json(res,200,await knowledge.collectionPreview(handle,abort.signal));}
          if(req.method==='GET'&&action==='export'){const archive=await knowledge.collectionArchive(handle,abort.signal);res.writeHead(200,{'Content-Type':'application/zip','Content-Length':archive.bytes,'Content-Disposition':'attachment; filename="complete-knowledge.zip"','Cache-Control':'no-store'});const stream=createReadStream(archive.file,{fd:openSync(archive.file,constants.O_RDONLY|constants.O_NOFOLLOW),autoClose:true});stream.on('error',()=>res.destroy());res.once('close',()=>stream.destroy());stream.pipe(res);return;}
        }
        if(req.method==='POST'&&url.pathname==='/api/knowledge/discard'){const d=await body(req);knowledge.discard(d.handle);return json(res,200,{ok:true});}
      }catch(error){if(error instanceof KnowledgeManagementError||error instanceof FullKnowledgeLimitError||error instanceof CollectionError)return json(res,400,{error:error.message});return json(res,400,{error:'Knowledge unavailable. Check the operator’s registered snapshot and pinned runtime, then preview again, or turn Knowledge off.'});}
      return json(res,404,{error:'Not found'});
    }
    if(req.method==='GET'&&url.pathname==='/api/models'){
      const provider=url.searchParams.get('provider')||'';
      const reasoningModel=url.searchParams.get('model');
      if(!['codex','claude','grok','gemini','ollama-local','ollama-cloud'].includes(provider)||!enabledProviders().includes(provider as import('./core.ts').AgentId))return json(res,400,{error:'Choose an enabled provider'});
      if(mode==='real'&&provider==='ollama-cloud'){
        if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress??'')||!['localhost:'+port,'127.0.0.1:'+port].includes(req.headers.host??'')||req.headers['sec-fetch-site']==='cross-site'||req.headers.origin&&!['http://localhost:'+port,'http://127.0.0.1:'+port].includes(req.headers.origin))return json(res,403,{error:'Local same-origin account model discovery required.'});
        if(req.headers['x-synqo-model-catalog']!=='1'||[...url.searchParams.keys()].some(key=>!['provider','model'].includes(key))||url.searchParams.getAll('provider').length!==1||url.searchParams.getAll('model').length>1)return json(res,400,{error:'Use Load models to request provider metadata.'});
      }
      if(reasoningModel!==null){
        if(!isOllama(provider))return json(res,400,{error:'Model reasoning metadata is available here for Ollama only'});
        if(!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(reasoningModel))return json(res,400,{error:'Choose a valid model ID'});
        if(mode==='mock')return json(res,200,{provider,model:reasoningModel,values:['low','medium','high'],source:'mock',inferencePerformed:false});
        try{return json(res,200,await ollamaReasoning(provider,reasoningModel,options.ollamaFetch));}
        catch{return json(res,503,{error:'Reasoning metadata unavailable. Refresh choices before selecting a level. No inference was requested.'});}
      }
      if(provider==='codex'||provider==='claude'){
        if(mode==='mock')return json(res,200,{provider,models:[`mock-${provider}-a`,`mock-${provider}-b`],labels:{},efforts:Object.fromEntries([`mock-${provider}-a`,`mock-${provider}-b`].map(model=>[model,REASONING_LEVELS[provider]])),total:2,truncated:false,omitted:0,source:'mock',availabilityVerified:false,inferencePerformed:false});
        try{return json(res,200,await (options.modelCatalog??providerModelCatalog)(provider));}
        catch{return json(res,503,{error:'Model catalog unavailable. Check the provider login, then Refresh models. No prompt was sent.'});}
      }
      if(provider==='grok'||provider==='gemini'||provider==='ollama-cloud'&&mode==='real'&&reasoningModel===null){
        if(mode==='mock')return json(res,200,{provider,models:[`mock-${provider}-a`,`mock-${provider}-b`],labels:{},total:2,truncated:false,omitted:0,source:'mock',availabilityVerified:false,inferencePerformed:false});
        if(provider!=='ollama-cloud'&&!personalAccountChecks||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress??'')||!['localhost:'+port,'127.0.0.1:'+port].includes(req.headers.host??'')||req.headers['sec-fetch-site']==='cross-site'||req.headers.origin&&!['http://localhost:'+port,'http://127.0.0.1:'+port].includes(req.headers.origin))return json(res,403,{error:'Local same-origin account model discovery required.'});
        if(req.headers['x-synqo-model-catalog']!=='1'||[...url.searchParams.keys()].some(key=>key!=='provider')||url.searchParams.getAll('provider').length!==1)return json(res,400,{error:'Use Load models to request provider metadata.'});
        if(stopping||[...engine.sessions.values()].some(session=>!TERMINAL.has(session.status)))return json(res,409,{error:'Wait for the current operation to finish before loading account models.'});
        const abort=new AbortController(),stop=()=>{if(!res.writableEnded)abort.abort();};res.once('close',stop);
        const loading=provider==='ollama-cloud'?cloudModels.run(provider,abort.signal):accountModels.run(provider,abort.signal),tracked=loading.then(()=>{},()=>{});active.add(tracked);
        try{const catalog=await loading;if(!res.destroyed)return json(res,200,catalog);}
        catch{if(!res.destroyed)return json(res,503,{error:'Account model catalog unavailable. Check your existing provider login and retry Load models. No discussion or prompt was started.'});}
        finally{active.delete(tracked);res.off('close',stop);}
        return;
      }
      if(!isOllama(provider))return json(res,400,{error:'Choose an enabled provider'});
      // Explicit metadata refresh only; mock mode must not touch a real daemon.
      if(mode==='mock')return json(res,200,{provider,models:provider==='ollama-local'?['demo-local:small','demo-local:large']:['demo-cloud:small','demo-cloud:large'],total:2,truncated:false,unsupported:0,source:'mock',inferencePerformed:false});
      try{return json(res,200,await ollamaModels(provider,options.ollamaFetch));}
      catch{return json(res,503,{error:'Ollama model list unavailable. Start Ollama and register models, then refresh. No inference was requested.'});}
    }
    if(req.method==='GET'&&url.pathname==='/api/health')return json(res,200,{status:'ok',mode,providerAuthChecks:{gemini:{available:personalAccountChecks,transport:'antigravity',enabledForDiscussions:enabledProviders().includes('gemini')}},reasoningLevels:REASONING_LEVELS,research:researchAvailability(),...(enabledProviders().includes('ollama-cloud')?{ollamaCloudSetup:ollamaCloudSetup()}:{}),providerAccountTypes:['personal','enterprise'],workspaceVerified:false,agents:providers,availableProviders:enabledProviders().map(id=>({id,label:PROVIDER_LABELS[id],defaultModel:configuredModels[id] || ''})),availableParticipants:PARTICIPANTS.filter(id=>enabledProviders().includes(providerFor(id))).map(id=>({id,provider:providerFor(id),modelDiscovery:true,group:isOllama(providerFor(id))?'ollama':undefined,requiresInstalledModel:providerFor(id)==='ollama-local',effortMode:isOllama(providerFor(id))?'model-default':'role',label:PROVIDER_LABELS[providerFor(id)]+(id===providerFor(id)?' · Participant 1':' · Participant 2'),defaultModel:defaults.models[id]||configuredModels[providerFor(id)]||''})),authentication:mode==='real'?'subscription':'mock',inferenceEnabled:mode==='mock'||process.env.KOINOUS_ENABLE_INFERENCE==='1',maxRounds:3,maxCalls:providers.length*3,readOnly:true});
    if(req.method==='GET'&&url.pathname==='/api/sessions'){
      const query=historyQuery(url.searchParams);
      const found=saved.list();
      const byId=new Map(found.sessions.map(s=>[s.id,s]));
      for(const s of engine.sessions.values())if(TERMINAL.has(s.status))byId.set(s.id,sessionSummary(s));
      return json(res,200,historyPage([...byId.values()],query,found.unavailable,found.truncated));
    }
    if(req.method==='POST'&&url.pathname==='/api/sessions'){
      if(accountModels.pending()||cloudModels.pending())return json(res,409,{error:'Account model discovery is running. Wait before starting a discussion.'});
      if(stopping)return json(res,503,{error:'Application is shutting down'});
      const d=await body(req,knowledgeBodyLimit);
      const {knowledgePreview:submittedPreview,...sessionBody}=d;
      if(JSON.stringify(sessionBody).length>16000)throw Error('Request body too large');
      if(stopping)return json(res,503,{error:'Application is shutting down'});
      const selection=resolveSelection(d.selection,defaults);
      assertProvidersEnabled(selection.providers);
      // Constructing adapters validates transport/configuration but starts no subprocesses.
      factory(mode,selection.providers,selection.models,undefined,undefined,false,selection.efforts);
      if(mode==='real'&&process.env.KOINOUS_ENABLE_INFERENCE!=='1')throw Error('Live inference is disabled; set KOINOUS_ENABLE_INFERENCE=1 only for an authorized run');
      if(d.knowledgePreview!==undefined&&(d.grounding!=='configured'||d.research))throw Error('Preview requires knowledge grounding without research');
      const preparedKnowledge=d.knowledgePreview===undefined?undefined:knowledge.consume(d.knowledgePreview);
      const s=engine.create(String(d.prompt || ''),boundedInt(d.maxRounds,3,1,3),selection,{preparedKnowledge,context:d.context,grounding:d.grounding,budget:d.budget,research:d.research,workflowMode:d.workflowMode,author:d.author,checks:d.checks});
      json(res,201,{id:s.id,status:s.status,selection:s.selection});const running=engine.run(s);active.add(running);void running.then(()=>active.delete(running),()=>active.delete(running));return;
    }
    const match=url.pathname.match(/^\/api\/sessions\/([a-f0-9-]+)(?:\/(events|interventions|cancel|report))?$/);
    if(!match)return json(res,404,{error:'Not found'});
    const activeSession=engine.sessions.get(match[1]);
    const s=activeSession??saved.load(match[1]);if(!s)return json(res,404,{error:'Saved session unavailable, incomplete, or invalid'});
    if(req.method!=='GET'&&(!activeSession||TERMINAL.has(s.status)))return json(res,409,{error:'Finished discussions are read-only; start a new discussion to continue'});
    const action=match[2];
    if(req.method==='GET'&&!action)return json(res,200,{id:s.id,status:s.status,readOnly:!activeSession||TERMINAL.has(s.status),maxRounds:s.maxRounds,prompt:s.prompt,context:s.context,grounding:s.grounding,research:s.research,outcome:s.outcome??null,workflowMode:s.workflowMode??'discussion',targeted:s.targeted??null,targetedConfig:s.targetedConfig,tokenAccounting:tokenAccounting(s.events),workflow:s.workflowMode==='targeted'?null:workflowAssessment(s),participants:s.participants,selection:s.selection,maxCalls:s.budget?.policy.maxCalls??(s.participants?s.participants.length*s.maxRounds:null),calls:s.calls,budget:s.budget??null,spendKnownUSD:s.spendKnownUSD,spendIncomplete:s.spendIncomplete,evidence:s.evidence?{id:s.evidence.snapshotId,hash:s.evidence.hash}:null,entries:s.entries.map(entry=>({...entry,validation:s.workflowMode==='targeted'?undefined:responseValidation(entry)})),knowledgeView:savedKnowledge(s),failures:s.events.filter(e=>['agent.error','budget.denied','discussion.stopped','session.error'].includes(e.type)),usage:usageSummary(s.events)});
    if(req.method==='GET'&&action==='report'){
      if(url.searchParams.get('format')==='json'){
        const data=boundedExport(JSON.stringify({id:s.id,status:s.status,prompt:s.prompt,context:s.context,workflowMode:s.workflowMode??'discussion',research:s.research,targetedConfig:s.targetedConfig,targeted:s.targeted,selection:s.selection,evidence:s.evidence,durationMs:s.events.at(-1)?.durationMs??null,calls:s.calls,budget:s.budget,tokenAccounting:tokenAccounting(s.events),entries:s.entries,knowledgeView:savedKnowledge(s),failures:s.events.filter(e=>['agent.error','discussion.stopped','session.error'].includes(e.type))},null,2),!!s.evidence?.knowledge&&s.evidence.knowledge.profile!=='spine-hybrid-v1');
        res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Disposition':`attachment; filename="review-${s.id}.json"`,'Cache-Control':'no-store'});return res.end(data);
      }
      const original=url.searchParams.get('format')==='original';
      const report=!TERMINAL.has(s.status)?'# Discussion still in progress\n':original?s.report:makeReport(s,{preserveRecordedOutcome:true})+(!activeSession&&s.report?'\n## Original saved report\n\nPreserved verbatim for historical evidence and audit details; the readable sections above are a presentation of recorded data.\n\n'+originalMarkdown(s.report)+'\n':'');
      if(url.searchParams.get('format')==='html'){const htmlReport=standaloneReport(s,report||'# Original report unavailable');res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Disposition':`attachment; filename="discussion-${s.id}.html"`,'Cache-Control':'no-store'});return res.end(htmlReport);}
      boundedExport(report||'',!!s.evidence?.knowledge&&s.evidence.knowledge.profile!=='spine-hybrid-v1');
      res.writeHead(200,{'Content-Type':'text/markdown; charset=utf-8','Content-Disposition':`attachment; filename="discussion-${s.id}${original?'-original':''}.md"`,'Cache-Control':'no-store'});
      return res.end(report||'# Original report unavailable\n');
    }
    if(req.method==='POST'&&action==='interventions'){const d=await body(req);engine.intervene(s,String(d.message||''));return json(res,200,{ok:true});}
    if(req.method==='POST'&&action==='cancel'){engine.cancel(s);return json(res,200,{ok:true});}
    if(req.method==='GET'&&action==='events'){
      res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});
      const last=Math.max(0,Number(req.headers['last-event-id']||url.searchParams.get('after')||0)||0);
      const send=(event:any)=>res.write(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
      for(const e of s.events.filter(x=>x.seq>last))send(e);
      if(['completed','partial','failed','cancelled'].includes(s.status)){return res.end();}
      const on=(e:any)=>{send(e);if(e.type==='session.finished'){engine.off(s.id,on);res.end();}};
      engine.on(s.id,on);req.on('close',()=>engine.off(s.id,on));return;
    }
    return json(res,405,{error:'Method not allowed'});
  }catch(e){return json(res,400,{error:String(e instanceof Error?e.message:e)});}
};
return {engine,handler,shutdown,port,host,mode};
}
if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const app=createApplication();
  const server=createServer(app.handler).listen(app.port,app.host,()=>console.log(`synqo (${app.mode}) at http://${app.host}:${app.port}`));
  let shuttingDown=false;
  const stop=()=>{if(shuttingDown)return;shuttingDown=true;server.close();void app.shutdown().finally(()=>server.closeAllConnections());};
  process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
