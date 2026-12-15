import {personalGrokSetup} from '../src/grok-setup.ts';
const abort=new AbortController();const stop=()=>abort.abort();process.on('SIGINT',stop);process.on('SIGTERM',stop);
// This entry point never enables inference, even with inherited flags or .env.
process.env.KOINOUS_ENABLE_INFERENCE='0';process.env.GROK_BUILD_ENABLE_INFERENCE='0';
try{console.log(JSON.stringify(await personalGrokSetup(process.argv[2]||'status',abort.signal,{log:console.log}),null,2));}
catch(error){console.error(error instanceof Error?error.message:'Grok setup failed. No model prompt was sent.');process.exitCode=1;}
finally{process.off('SIGINT',stop);process.off('SIGTERM',stop);}
