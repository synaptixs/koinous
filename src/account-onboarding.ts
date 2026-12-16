import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,lstatSync,existsSync} from 'node:fs';
import {tmpdir,homedir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {checkSubscriptions,runAuth,subscriptionReady,type AuthRunner} from './subscription-setup.ts';
import {personalGrokSetup} from './grok-setup.ts';
import {geminiInstallation,geminiPersonalPaths,GEMINI_CLI_PIN,ANTIGRAVITY_TOKEN} from './gemini.ts';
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
export async function connectGemini(signal:AbortSignal,options:{install?:typeof installAntigravity;authenticate?:typeof authenticateGoogle;installation?:typeof geminiInstallation;consent?:SetupQuestion}={}){
 signal.throwIfAborted();const paths=geminiPersonalPaths(),installation=options.installation??geminiInstallation;
 mkdirSync(paths.base,{recursive:true,mode:0o700});const base=lstatSync(paths.base);if(!base.isDirectory()||base.isSymbolicLink()||(base.mode&0o077)!==0)throw Error('Google setup requires a private Synqo cache directory.');
 let cli:string;
 try{cli=installation().cli;}catch{
  if(process.env.GEMINI_CLI_PATH)throw Error('Configured Google CLI is not the pinned Antigravity binary. Clear GEMINI_CLI_PATH for automatic setup.');
  await (options.install??installAntigravity)(paths.base,signal);cli=installation(paths.cli).cli;
 }
 // New Synqo-owned profile only. Never migrate the real home/keychain to files.
 mkdirSync(paths.home,{recursive:true,mode:0o700});const stat=lstatSync(paths.home);
 if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077)!==0||existsSync(join(paths.home,'.gemini/antigravity-unified-session'))&&!existsSync(join(paths.home,ANTIGRAVITY_TOKEN)))throw Error('Google setup requires a private Synqo profile, without an existing keychain session.');
 if(!existsSync(join(paths.home,ANTIGRAVITY_TOKEN))){
  if(!options.consent||(await options.consent('Google: create a separate Antigravity sign-in with a private credential file under '+paths.home+'? Existing keychain accounts stay unchanged. [y/N]: ')).trim().toLowerCase()!=='y')throw Error('Google connection cancelled. No credentials were migrated and no discussion started.');
  await (options.authenticate??authenticateGoogle)(cli,paths.home,signal,true);
 }
 await (options.authenticate??authenticateGoogle)(cli,paths.home,signal,false);
 const token=lstatSync(join(paths.home,ANTIGRAVITY_TOKEN));if(!token.isFile()||token.isSymbolicLink()||token.size===0||token.size>65536||(token.mode&0o077)!==0)throw Error('Antigravity did not save a private Synqo credential. No discussion started.');
 signal.throwIfAborted();process.env.GEMINI_CLI_PATH=cli;process.env.GEMINI_AUTH_HOME=paths.home;
}
export async function authenticateGoogle(cli:string,home:string,signal:AbortSignal,allowBrowser:boolean,fileProfile=true){
 signal.throwIfAborted();if(fileProfile&&existsSync(join(home,'.gemini/antigravity-unified-session'))&&!existsSync(join(home,ANTIGRAVITY_TOKEN)))throw Error('Synqo will not migrate an existing keychain profile to credential files.');const workspace=mkdtempSync(join(tmpdir(),'synqo-google-login-'));
 try{
  await new Promise<void>((resolve,reject)=>{
   const child=spawn(cli,['login',...(!allowBrowser?['--status']:[])],{cwd:workspace,shell:false,detached:true,env:{HOME:home,PATH:'/usr/bin:/bin',LANG:'en_US.UTF-8',TMPDIR:workspace,AGY_CLI_DISABLE_AUTO_UPDATE:'1',...(fileProfile?{AGY_CLI_FORCE_FILE_TOKEN_STORAGE:'1'}:{}),...(!allowBrowser?{NO_BROWSER:'true',CI:'true'}:{}),KOINOUS_ENABLE_INFERENCE:'0',GROK_BUILD_ENABLE_INFERENCE:'0'},stdio:allowBrowser?'inherit':['ignore','pipe','pipe']});
   let failed=false,bytes=0,force:ReturnType<typeof setTimeout>|undefined;
   const kill=(kind:NodeJS.Signals)=>{try{if(child.pid)process.kill(-child.pid,kind);}catch{/* closed */}};
   const stop=()=>{failed=true;kill('SIGTERM');force??=setTimeout(()=>kill('SIGKILL'),500);};
   const timer=setTimeout(stop,allowBrowser?300000:30000);signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();child.once('error',stop);
   const collect=(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>65536)stop();};child.stdout?.on('data',collect);child.stderr?.on('data',collect);
   child.once('close',code=>{clearTimeout(timer);clearTimeout(force);signal.removeEventListener('abort',stop);kill('SIGKILL');if(failed||code!==0)reject(Error('Antigravity Google authentication was not verified. Connect through npm run demo:live -- --connect. No model prompt was sent.'));else resolve();});
  });
 }finally{rmSync(workspace,{recursive:true,force:true});}
}
export async function checkGeminiAuthentication(signal:AbortSignal,installation=geminiInstallation){
 signal.throwIfAborted();const installed=installation(),privateHome=process.env.GEMINI_AUTH_HOME||geminiPersonalPaths().home;
 const fileProfile=existsSync(join(privateHome,ANTIGRAVITY_TOKEN));
 if(process.env.GEMINI_AUTH_HOME&&!fileProfile)throw Error('The configured Synqo Antigravity profile has no credential file. Reconnect Google.');
 const home=fileProfile?privateHome:process.env.HOME||homedir();
 await authenticateGoogle(installed.cli,home,signal,false,fileProfile);signal.throwIfAborted();
 return {provider:'gemini',transport:'antigravity',version:GEMINI_CLI_PIN,authentication:'passed',profile:fileProfile?'synqo-private':'existing-native',discussionConnection:fileProfile?'connected':'connect-through-wizard',browserLoginStarted:false,inferencePerformed:false,entitlement:'not-verified'};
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
    if(options.gemini)await options.gemini(signal);else await connectGemini(signal,{consent:ask});
   }
  }
  signal.throwIfAborted();return selected;
 }finally{terminal?.close();}
}
