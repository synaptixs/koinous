import {checkGeminiAuthentication} from './account-onboarding.ts';
import {GEMINI_CLI_PIN} from './gemini.ts';
export type GeminiAuthChecker=(signal:AbortSignal)=>ReturnType<typeof checkGeminiAuthentication>;
export class ProviderAuthError extends Error{readonly status:number;constructor(status:number,message:string){super(message);this.status=status;}}
// Local workstation operation only. No Engine, adapter, session or durable storage.
export class GeminiConnectionCheck{
 private current?:{abort:AbortController;task:Promise<unknown>};private stopped=false;
 private readonly check:GeminiAuthChecker;
 constructor(check:GeminiAuthChecker=checkGeminiAuthentication){this.check=check;}
 async run(signal:AbortSignal){
  if(this.stopped)throw new ProviderAuthError(503,'The application is shutting down.');
  if(this.current)throw new ProviderAuthError(409,'A Gemini connection check is already running. Wait a moment, then retry.');
  signal.throwIfAborted();const abort=new AbortController(),bounded=AbortSignal.any([signal,abort.signal,AbortSignal.timeout(45000)]);
  const task=Promise.resolve().then(()=>this.check(bounded));this.current={abort,task};
  try{
   const result=await task;bounded.throwIfAborted();
   if(result.authentication!=='passed'||result.transport!=='antigravity'||result.version!==GEMINI_CLI_PIN||result.profile!=='existing-native'||result.discussionConnection!=='connected'||result.isolation!=='passed'||result.browserLoginStarted!==false||result.inferencePerformed!==false||!['keychain','file'].includes(result.credentialSource)||!['legacy','unified'].includes(result.credentialSession))throw Error('Unexpected authentication result');
   // Explicit projection: never serialize native diagnostics, identities or extra fields.
   return {provider:'gemini',transport:'antigravity',version:GEMINI_CLI_PIN,authentication:'passed',profile:'existing-native',credentialSource:result.credentialSource,credentialSession:result.credentialSession,discussionConnection:'connected',isolation:'passed',browserLoginStarted:false,inferencePerformed:false,entitlement:'not-verified',checkedAt:new Date().toISOString()};
  }catch{throw new ProviderAuthError(bounded.aborted?408:503,bounded.aborted?'Gemini connection check stopped. No discussion was started.':'Could not verify the existing Antigravity login. Check that Antigravity is installed and signed in, and that keychain access is allowed. No new sign-in or discussion was started.');}
  finally{this.current=undefined;}
 }
 async shutdown(){this.stopped=true;const current=this.current;current?.abort.abort();if(current)await current.task.catch(()=>{});}
}
