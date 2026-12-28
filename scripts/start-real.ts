import {requireGrokSetup,personalGrokEnvironment} from '../src/grok-setup.ts';
import {modelDefaults} from '../src/selection.ts';
import {geminiInstallation} from '../src/gemini.ts';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {checkSubscriptions} from '../src/subscription-setup.ts';
import type {AuthRunner,LoginProvider} from '../src/subscription-setup.ts';
import {createApplication} from '../src/server.ts';
import {connectAccounts,type AccountProvider} from '../src/account-onboarding.ts';
import {validateParticipants} from '../src/participants.ts';
export async function preparePersonalDiscussion(args:string[],run?:AuthRunner,log:(message:string)=>void=console.log,options:{installation?:typeof geminiInstallation;signal?:AbortSignal;connect?:(signal:AbortSignal)=>Promise<AccountProvider[]>}={}){
 const signal=options.signal??new AbortController().signal;
 process.env.KOINOUS_ENABLE_INFERENCE='0';process.env.GROK_BUILD_ENABLE_INFERENCE='0';
 if(args.includes('--connect')&&(args.length!==2||args[0]!=='--enable-inference'))throw Error('Use --enable-inference --connect by itself for guided account setup.');
 const connected=args.includes('--connect')?await (options.connect??(signal=>connectAccounts(signal,{auth:run,log})))(signal):undefined;
 const withGrok=connected?.includes('grok')??args.includes('--with-grok'),withGemini=connected?.includes('gemini')??args.includes('--with-gemini');
 const openaiOnly=args.includes('--openai-only');
 const ollamaOnly=args.includes('--ollama-only');
 Object.assign(process.env,{MODE:'real',KOINOUS_PROVIDERS:ollamaOnly?'ollama-local,ollama-cloud':openaiOnly?'codex':'codex,claude',KOINOUS_DISABLED_PROVIDERS:ollamaOnly?'codex,claude,grok':openaiOnly?'claude,grok,ollama-local,ollama-cloud':'grok',KOINOUS_ENABLE_INFERENCE:'0',GROK_BUILD_ENABLE_INFERENCE:'0'});
 if(args[0]!=='--enable-inference'||new Set(args).size!==args.length||args.slice(1).some(arg=>!['--openai-only','--ollama-only','--with-grok','--with-gemini','--connect'].includes(arg))||(openaiOnly&&(ollamaOnly||withGrok||withGemini))||(ollamaOnly&&(withGrok||withGemini)))throw Error('Real discussions are disabled without --enable-inference. Optional: --connect, --openai-only, --ollama-only, or --with-grok and/or --with-gemini.');
 if(withGemini){(options.installation??geminiInstallation)();log(connected?'Google authentication completed during setup; model entitlement remains unverified. No prompt sent.':'Antigravity CLI pin confirmed. Existing Google login and explicit model required; account access remains unverified. No prompt sent.');}
 if(withGrok){Object.assign(process.env,personalGrokEnvironment());requireGrokSetup();log('Grok runtime paths and private login profile are configured; authentication remains unverified until the explicit --grok-check. No model prompt started at startup.');}
 const candidates:LoginProvider[]=connected?connected.filter((p):p is LoginProvider=>p==='codex'||p==='claude'):openaiOnly?['codex']:['codex','claude'];
 const ready=ollamaOnly?{codex:false,claude:false}:await checkSubscriptions(run,candidates);
 const available=candidates.filter(provider=>ready[provider]);
 const standalone=withGemini?validateParticipants(withGrok?['grok','gemini']:['gemini','gemini-2']):undefined;
 if(!ollamaOnly){
  for(const provider of candidates)log(ready[provider]?`${provider}: provider account login confirmed (personal or enterprise; workspace/entitlement not verified).`:`${provider}: skipped — account login not confirmed or CLI unavailable. To enable it, run npm run setup -- login ${provider}, then restart.`);
  if(!available.length&&!standalone&&!(connected&&(withGrok||withGemini)))throw Error((openaiOnly?'Codex account login is not confirmed. Sign in with npm run setup -- login codex.':'No OpenAI/Claude provider account login is confirmed. Sign in to at least one provider with npm run setup -- login codex or npm run setup -- login claude.')+' Then restart. For Ollama use npm run start:real -- --enable-inference --ollama-only; for an offline UI use npm run demo. No automatic login or API-key fallback.');
  process.env.KOINOUS_PROVIDERS=available.length?available.join(','):withGemini?(withGrok?'grok,gemini':'gemini'):'';
  process.env.KOINOUS_DISABLED_PROVIDERS=[...(['codex','claude'] as const).filter(provider=>!ready[provider]),'grok',...(openaiOnly?['ollama-local','ollama-cloud']:[])].join(',');
 }
 process.env.KOINOUS_DISABLED_PROVIDERS=[...(process.env.KOINOUS_DISABLED_PROVIDERS||'').split(',').filter(id=>id&&!(id==='grok'&&withGrok)),...(!withGemini?['gemini']:[])].join(',');
 if(connected){
  if(connected.some(p=>(p==='codex'||p==='claude')&&!ready[p]))throw Error('A selected account is no longer confirmed. Reconnect before starting; no provider was substituted.');
  process.env.KOINOUS_PROVIDERS=connected.join(',');process.env.KOINOUS_DISABLED_PROVIDERS=['codex','claude','grok','gemini'].filter(p=>!connected.includes(p as AccountProvider)).join(',');
 }
 const selected=connected?validateParticipants(connected.length===1?[connected[0],connected[0]+'-2']:connected.slice(0,2)):!available.length&&!ollamaOnly?standalone:undefined;
 signal.throwIfAborted();process.env.GROK_BUILD_ENABLE_INFERENCE=withGrok?'1':'0';
 const app=createApplication({mode:'real',defaults:{providers:selected??(ollamaOnly?['ollama-local','ollama-cloud']:ready.codex&&ready.claude?['codex','claude']:ready.codex?['codex','codex-2']:['claude','claude-2']),models:{codex:'',claude:'','codex-2':'','claude-2':'',...(withGemini?{gemini:modelDefaults({GEMINI_MODEL:process.env.GEMINI_MODEL}).gemini}:{}),...(withGrok?{grok:modelDefaults({GROK_BUILD_MODEL:process.env.GROK_BUILD_MODEL}).grok}:{})}}});
 process.env.KOINOUS_ENABLE_INFERENCE='1';return app;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const controller=new AbortController();let stopServer:(()=>void)|undefined;
 const stop=()=>{controller.abort();process.env.KOINOUS_ENABLE_INFERENCE='0';stopServer?.();};
 process.on('SIGINT',stop);process.on('SIGTERM',stop);
 try{
  const app=await preparePersonalDiscussion(process.argv.slice(2),undefined,console.log,{signal:controller.signal});controller.signal.throwIfAborted();const server=createServer(app.handler);
  server.on('error',error=>{process.env.KOINOUS_ENABLE_INFERENCE='0';console.error(`Startup failed: ${error.message}`);process.exitCode=1;});
  server.listen(app.port,app.host,()=>console.log(`Account discussions (personal or enterprise): http://${app.host}:${app.port}. Choose models from your enabled accounts in the UI. Grok ${process.env.GROK_BUILD_ENABLE_INFERENCE==='1'?'enabled (private managed runtime)':'off'}; Gemini ${(process.env.KOINOUS_DISABLED_PROVIDERS||'').split(',').includes('gemini')?'off':'enabled'}. Starting a discussion uses model resources/quota. Costs may be unknown. Stop with Ctrl+C.`));
  stopServer=()=>{server.close();void app.shutdown().finally(()=>server.closeAllConnections());};
 }catch(error){process.env.KOINOUS_ENABLE_INFERENCE='0';console.error(error instanceof Error?error.message:'Startup failed.');process.exitCode=1;}
}
