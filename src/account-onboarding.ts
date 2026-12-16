import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync,rmSync,lstatSync,openSync,closeSync,fstatSync,constants} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {checkSubscriptions,runAuth,subscriptionReady,type AuthRunner} from './subscription-setup.ts';
import {personalGrokSetup} from './grok-setup.ts';
import {geminiInstallation,geminiPersonalPaths,cachedLogin,GEMINI_CLI_PIN,GEMINI_SETTINGS} from './gemini.ts';
import {subscriptionEnvironment} from './provider-config.ts';
import {buildProtocol} from './grok-build.ts';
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
export async function connectGemini(signal:AbortSignal,options:{install?:(cliHome:string,signal:AbortSignal)=>Promise<void>;authenticate?:(cli:string,home:string,signal:AbortSignal)=>Promise<void>}={}){
 signal.throwIfAborted();const paths=geminiPersonalPaths();
 const privateDirectory=(path:string)=>{mkdirSync(path,{recursive:true,mode:0o700});const stat=lstatSync(path);if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077)!==0)throw Error('Gemini account setup requires a private Synqo profile directory.');};
 privateDirectory(paths.base);
 let cli:string;
 try{cli=geminiInstallation().cli;}catch{
  if(process.env.GEMINI_CLI_PATH)throw Error('Configured Gemini CLI does not match the required pin. Clear the override to use automatic setup.');
  if(options.install)await options.install(paths.base,signal);else{
   const npm=process.env.SYNQO_SETUP_NPM_CLI;if(!npm)throw Error('Start account setup with npm run demo:live.');
   await setupChild(process.execPath,[npm,'install','--prefix',join(paths.base,'cli'),'--ignore-scripts','--no-audit','--no-fund','--save-exact','@google/gemini-cli@'+GEMINI_CLI_PIN],subscriptionEnvironment(),signal);
  }
  cli=geminiInstallation(paths.cli).cli;
 }
 privateDirectory(paths.home);privateDirectory(join(paths.home,'.gemini'));
 if(options.authenticate)await options.authenticate(cli,paths.home,signal);else await authenticateGoogle(cli,paths.home,signal,true);
 let fd:number|undefined;try{fd=openSync(join(paths.home,'.gemini/oauth_creds.json'),constants.O_RDONLY|constants.O_NOFOLLOW);const stat=fstatSync(fd);if(!stat.isFile()||stat.size===0||stat.size>65536)throw Error();}
 catch{throw Error('Google login did not save the credential required by the Gemini runtime. No discussion was started.');}finally{if(fd!==undefined)closeSync(fd);}
 signal.throwIfAborted();process.env.GEMINI_CLI_PATH=cli;process.env.GEMINI_AUTH_HOME=paths.home;
}
async function authenticateGoogle(cli:string,home:string,signal:AbortSignal,allowBrowser:boolean){
 signal.throwIfAborted();
  const workspace=mkdtempSync(join(tmpdir(),'synqo-google-login-'));
  try{
   const settings=join(workspace,'settings.json');writeFileSync(settings,JSON.stringify(GEMINI_SETTINGS),{mode:0o600});
   const child=spawn(process.execPath,[cli,'--acp','--extensions','none'],{cwd:workspace,shell:false,env:{HOME:home,PATH:process.env.PATH,TMPDIR:process.env.TMPDIR,LANG:'en_US.UTF-8',GEMINI_CLI_NO_RELAUNCH:'1',GEMINI_CLI_SYSTEM_SETTINGS_PATH:settings,...(!allowBrowser?{NO_BROWSER:'true',CI:'true'}:{}),KOINOUS_ENABLE_INFERENCE:'0',GROK_BUILD_ENABLE_INFERENCE:'0'},stdio:['pipe','pipe','pipe']});
   const closed=new Promise<void>(resolve=>child.once('close',()=>resolve()));
   const bounded=AbortSignal.any([signal,AbortSignal.timeout(allowBrowser?300000:30000)]);
   // Public ACP authentication only: no session/new or session/prompt.
   try{await buildProtocol(child,workspace,bounded,undefined,false,'oauth-personal');}
   catch{throw Error(allowBrowser?'Google browser login did not complete. No model prompt was sent.':'Google cached authentication was not verified. Reconnect through npm run demo:live -- --connect, then retry. No model prompt was sent.');}
   finally{child.kill('SIGKILL');await closed;}
  }finally{rmSync(workspace,{recursive:true,force:true});}
}
export async function checkGeminiAuthentication(signal:AbortSignal){
 signal.throwIfAborted();const installed=geminiInstallation();
 const root=mkdtempSync(join(tmpdir(),'synqo-google-check-')),home=join(root,'home');
 try{
  mkdirSync(join(home,'.gemini'),{recursive:true,mode:0o700});
  // Same source and credential allowlist as inference, without copying user settings.
  // Refreshes, if needed, are confined to this disposable profile.
  cachedLogin(join(home,'.gemini'));
  await authenticateGoogle(installed.cli,home,signal,false);signal.throwIfAborted();
  return {provider:'gemini',version:GEMINI_CLI_PIN,authentication:'passed',browserLoginStarted:false,inferencePerformed:false,entitlement:'not-verified'};
 }finally{rmSync(root,{recursive:true,force:true});}
}
// Fixed commands only, no shell or model text. Wait for owned children on cancellation.
async function setupChild(file:string,args:string[],env:NodeJS.ProcessEnv,signal:AbortSignal){
 signal.throwIfAborted();await new Promise<void>((resolve,reject)=>{
  const child=spawn(file,args,{shell:false,env:{...env,KOINOUS_ENABLE_INFERENCE:'0',GROK_BUILD_ENABLE_INFERENCE:'0'},stdio:'inherit'});
  let failed=false,force:ReturnType<typeof setTimeout>|undefined;
  const stop=()=>{failed=true;child.kill('SIGTERM');force??=setTimeout(()=>child.kill('SIGKILL'),1000);};
  const timer=setTimeout(stop,600000);signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();child.once('error',stop);
  child.once('close',code=>{clearTimeout(timer);clearTimeout(force);signal.removeEventListener('abort',stop);if(failed||code!==0)reject(Error('Account tool installation failed or was cancelled.'));else resolve();});
 });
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
    log('Opening Google account authentication for Gemini. No idea or model prompt is sent.');
    await (options.gemini??connectGemini)(signal);
   }
  }
  signal.throwIfAborted();return selected;
 }finally{terminal?.close();}
}
