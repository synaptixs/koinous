import {WorkerEgress} from './worker-egress.ts';
import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {checkSubscriptions,runAuth,subscriptionReady,type AuthRunner} from './subscription-setup.ts';
import {personalGrokSetup} from './grok-setup.ts';
import {geminiInstallation,geminiPersonalPaths,GEMINI_CLI_PIN,cachedLogin,geminiSandbox} from './gemini.ts';
import {installAntigravity} from './antigravity-install.ts';
export type AccountProvider='codex'|'claude'|'grok'|'gemini';
export type SetupQuestion=(question:string)=>Promise<string>;
const accountChoices=[{id:'codex',label:'OpenAI (ChatGPT)'},{id:'claude',label:'Claude'},{id:'grok',label:'Grok'},{id:'gemini',label:'Google Gemini'}] as const;
export function accountSelection(value:string):AccountProvider[]{
 const input=value.trim().toLowerCase();
 const selected=input==='all'?accountChoices.map(c=>c.id):input.split(',').map(s=>{const token=s.trim();return accountChoices.find((c,i)=>token===String(i+1)||token===c.id||token===c.label.toLowerCase())?.id??(token==='openai'?'codex':token);});
 if(!selected.length||new Set(selected).size!==selected.length||selected.some(s=>!accountChoices.some(c=>c.id===s)))throw Error('Choose account numbers or names separated by commas (for example 1,3 or openai,grok), or all.');
 if(selected.length===1&&selected[0]==='grok')throw Error('Grok supplies one participant. Choose another provider too; an idea needs at least two participants.');
 return selected as AccountProvider[];
}
export async function connectGemini(signal:AbortSignal,options:{install?:typeof installAntigravity;installation?:typeof geminiInstallation;check?:(signal:AbortSignal,installation:typeof geminiInstallation)=>Promise<unknown>}={}){
 signal.throwIfAborted();const paths=geminiPersonalPaths(),installation=options.installation??geminiInstallation;
 let cli:string;
 try{cli=installation().cli;}catch{
  if(process.env.GEMINI_CLI_PATH)throw Error('Configured Google CLI is not the pinned Antigravity binary. Clear GEMINI_CLI_PATH for automatic setup.');
  await (options.install??installAntigravity)(paths.base,signal);cli=installation(paths.cli).cli;
 }
 // Reuse the existing account. No login command, consent-to-export prompt, or saved profile.
 await (options.check??checkGeminiAuthentication)(signal,()=>({cli,root:paths.base}));
 signal.throwIfAborted();process.env.GEMINI_CLI_PATH=cli;
}
export const GOOGLE_AUTH_HOSTS=['oauth2.googleapis.com'] as const;
export async function authenticateGoogle(cli:string,root:string,signal:AbortSignal,session:'unified'|'legacy'){
 signal.throwIfAborted();const broker=new WorkerEgress(GOOGLE_AUTH_HOSTS);
 try{const proxy=await broker.start();signal.throwIfAborted();
 await new Promise<void>((resolve,reject)=>{
  const child=spawn('/usr/bin/sandbox-exec',['-p',geminiSandbox(root,cli,proxy.port),cli,'login','--status'],{cwd:join(root,'workspace'),shell:false,detached:true,env:{HOME:join(root,'home'),PATH:'/usr/bin:/bin',LANG:'en_US.UTF-8',TMPDIR:join(root,'tmp'),AGY_CLI_DISABLE_AUTO_UPDATE:'1',AGY_CLI_FORCE_FILE_TOKEN_STORAGE:'1',AGY_UNIFIED_LOGIN:session==='unified'?'true':'false',NO_BROWSER:'true',CI:'true',KOINOUS_ENABLE_INFERENCE:'0',GROK_BUILD_ENABLE_INFERENCE:'0',HTTPS_PROXY:proxy.url,HTTP_PROXY:proxy.url,https_proxy:proxy.url,http_proxy:proxy.url,NO_PROXY:'',no_proxy:''},stdio:['ignore','pipe','pipe']});
  let failed=false,bytes=0,force:ReturnType<typeof setTimeout>|undefined;
  const kill=(kind:NodeJS.Signals)=>{try{if(child.pid)process.kill(-child.pid,kind);}catch{/* closed */}};
  const stop=()=>{failed=true;kill('SIGTERM');force??=setTimeout(()=>kill('SIGKILL'),500);};
  const timer=setTimeout(stop,30000);signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();child.once('error',stop);
  const collect=(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>65536)stop();};child.stdout.on('data',collect);child.stderr.on('data',collect);
  child.once('close',code=>{clearTimeout(timer);clearTimeout(force);signal.removeEventListener('abort',stop);kill('SIGKILL');if(failed||code!==0)reject(Error('Existing Antigravity authentication was not verified inside isolation. No new sign-in or model prompt was started.'));else resolve();});
 });
 }finally{await broker.close();}
}
export async function checkGeminiAuthentication(signal:AbortSignal,installation=geminiInstallation,options:{project?:typeof cachedLogin;authenticate?:typeof authenticateGoogle}={}){
 signal.throwIfAborted();const installed=installation(),root=realpathSync(mkdtempSync(join(tmpdir(),'synqo-google-check-')));
 try{
  for(const dir of ['home','workspace','tmp'])mkdirSync(join(root,dir),{mode:0o700});
  const auth=await (options.project??cachedLogin)(join(root,'home'),signal);signal.throwIfAborted();
  await (options.authenticate??authenticateGoogle)(installed.cli,root,signal,auth.session);signal.throwIfAborted();
  return {provider:'gemini',transport:'antigravity',version:GEMINI_CLI_PIN,authentication:'passed',profile:'existing-native',credentialSource:auth.credentialSource,credentialSession:auth.session,discussionConnection:'connected',isolation:'passed',browserLoginStarted:false,inferencePerformed:false,entitlement:'not-verified'};
 }finally{rmSync(root,{recursive:true,force:true});}
}
export async function connectAccounts(signal:AbortSignal,options:{ask?:SetupQuestion;auth?:AuthRunner;grok?:(signal:AbortSignal)=>Promise<unknown>;gemini?:(signal:AbortSignal)=>Promise<unknown>;log?:(message:string)=>void}={}):Promise<AccountProvider[]>{
 signal.throwIfAborted();process.env.KOINOUS_ENABLE_INFERENCE='0';process.env.GROK_BUILD_ENABLE_INFERENCE='0';
 const log=options.log??console.log,auth=options.auth??runAuth;
 if(!options.ask&&!process.stdin.isTTY)throw Error('First-time account setup requires an interactive terminal. Run npm run demo:live in Terminal.');
 let terminal:ReturnType<typeof createInterface>|undefined;
 // Release stdin/raw mode before a provider CLI takes over the terminal.
 const ask=options.ask??(async question=>{
  terminal=createInterface({input:process.stdin,output:process.stdout});
  try{return await terminal.question(question,{signal});}finally{terminal.close();terminal=undefined;}
 });
 try{
  log('Connect your own provider accounts. Credentials stay on this workstation. Setup sends no model prompts.');
  let selected:AccountProvider[];
  for(;;){
   signal.throwIfAborted();
   log('Available accounts — all four are selected by default:');
   for(const [index,choice] of accountChoices.entries())log('  '+(index+1)+'. '+choice.label);
   const value=await ask('Accounts to connect [1,2,3,4 — all four]. Enter keeps all; otherwise enter comma-separated numbers or names: ');
   try{selected=accountSelection(value.trim()||'all');}catch(error){log(error instanceof Error?error.message:'Choose valid accounts.');continue;}
   log('Selected: '+accountChoices.filter(c=>selected.includes(c.id)).map(c=>c.label).join(', '));
   log('Skipped: '+(accountChoices.filter(c=>!selected.includes(c.id)).map(c=>c.label).join(', ')||'none'));
   const confirmation=(await ask('Connect these accounts? [Y/n]: ')).trim().toLowerCase();
   if(['','y','yes'].includes(confirmation))break;
   if(!['n','no'].includes(confirmation))log('Please confirm with Y or choose accounts again with N.');
  }
  const native=selected.filter((p):p is 'codex'|'claude'=>p==='codex'||p==='claude'),ready=await checkSubscriptions(auth,native);
  for(const provider of selected){
   signal.throwIfAborted();
   if(provider==='codex'||provider==='claude'){
    if(ready[provider]&&(await ask(provider+': existing account confirmed. Reconnect with another account? [y/N]: ')).trim().toLowerCase()!=='y')continue;
    log('Opening '+provider+' browser login. Choose your own account.');
    const result=await auth(provider,'login',signal);signal.throwIfAborted();if(result.code!==0||!subscriptionReady(provider,await auth(provider,'status',signal)))throw Error(provider+' login was not confirmed. No discussion was started.');
   }else if(provider==='grok'){
    log('Preparing Grok automatically. First connection downloads about 1 GiB; Synqo manages its private isolated runtime.');
    if(options.grok)await options.grok(signal);else await personalGrokSetup('connect',signal,{log});
   }else{
    log('Reusing the existing Antigravity Google login and checking it inside isolation. No new sign-in or model prompt.');
    if(options.gemini)await options.gemini(signal);else await connectGemini(signal);
   }
  }
  signal.throwIfAborted();return selected;
 }finally{terminal?.close();}
}
