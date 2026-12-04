import {spawn} from 'node:child_process';
import {dirname,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';

export type KnowledgeOperation={action:'inspect';repositoryPath:string;commitSha:string}|{action:'build';repositoryPath:string;commitSha:string;projectId:string;repositoryId:string;documents:string[];codePaths?:string[];output:string}|{action:'import-spine';directory:string;output:string};
export async function knowledgeCommand(env:NodeJS.ProcessEnv,operation:KnowledgeOperation,signal:AbortSignal):Promise<any> {
 const python=env.SYNQO_KNOWLEDGE_PYTHON;
 if(!python||!isAbsolute(python)||process.platform==='win32')throw Error('Configure the pinned local knowledge runtime.');
 signal.throwIfAborted();
 const args=['-I','-B',fileURLToPath(new URL('../scripts/knowledge/main.py',import.meta.url)),operation.action];
 if(operation.action==='import-spine')args.push(`--directory=${operation.directory}`,`--output=${operation.output}`);
 else args.push(`--repo=${operation.repositoryPath}`,`--commit=${operation.commitSha}`);
 if(operation.action==='build')args.push(`--output=${operation.output}`,`--project=${operation.projectId}`,`--repository=${operation.repositoryId}`,...operation.documents.map(p=>`--doc=${p}`),...(operation.documents.length?[]:['--no-docs']),...(operation.codePaths??[]).map(p=>`--code=${p}`));
 const child=spawn(python,args,{detached:true,stdio:['ignore','pipe','pipe'],
  env:{PATH:`${dirname(process.execPath)}:/usr/bin:/bin`,SPINE_EMBED_MODEL:'none',KOINOUS_ENABLE_INFERENCE:'0',GROK_BUILD_ENABLE_INFERENCE:'0',...('output' in operation?{TMPDIR:dirname(operation.output)}:{})}});
 const kill=(signal:NodeJS.Signals)=>{try{if(child.pid)process.kill(-child.pid,signal);}catch{/* Process group already exited. */}};
 let stopped=false,bytes=0;const chunks:Buffer[]=[];let force:ReturnType<typeof setTimeout>|undefined;
 const stop=()=>{stopped=true;kill('SIGTERM');force??=setTimeout(()=>kill('SIGKILL'),2500);};
 signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();
 const deadline=setTimeout(stop,120000);
 const code=await new Promise<number|null>(resolve=>{
  child.once('error',stop);
  child.stdout.on('data',(data:Buffer)=>{bytes+=data.length;if(bytes>1024*1024)stop();else chunks.push(data);});
  child.stderr.on('data',(data:Buffer)=>{bytes+=data.length;if(bytes>1024*1024)stop();});
  child.once('close',resolve);
 });
 clearTimeout(deadline);clearTimeout(force);signal.removeEventListener('abort',stop);
 // No child in this command's process group may outlive the operation.
 kill('SIGKILL');
 if(stopped||signal.aborted||code!==0)throw Error('Repository inspection or snapshot build did not finish. Check the selected revision, source paths and pinned runtime.');
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
