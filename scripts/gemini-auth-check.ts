import {checkGeminiAuthentication} from '../src/account-onboarding.ts';
const abort=new AbortController();const stop=()=>abort.abort();process.on('SIGINT',stop);process.on('SIGTERM',stop);
process.env.KOINOUS_ENABLE_INFERENCE='0';process.env.GROK_BUILD_ENABLE_INFERENCE='0';
try{console.log(JSON.stringify(await checkGeminiAuthentication(abort.signal),null,2));}
catch{
 console.error(JSON.stringify({provider:'gemini',authentication:'not-verified',browserLoginStarted:false,inferencePerformed:false,error:'Existing Antigravity authentication could not be verified inside isolation. Check agy login --status and keychain access, then retry. No new sign-in or model prompt was started.'},null,2));
 process.exitCode=1;
}finally{process.off('SIGINT',stop);process.off('SIGTERM',stop);}
