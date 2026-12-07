/* Knowledge presentation reads recorded facts; it never infers source ownership. */
(() => {
  const $=id=>document.getElementById(id);
  const node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  let snapshots=[],preview=null,collection=null,requestAbort=null,generation=0,loading=false,busy=false,view=null,returnFocus=null;
  const enabled=()=>$('knowledgeMode').value==='on';
  const selected=()=>snapshots.find(s=>s.snapshotId===$('knowledgeSnapshot').value);
  const notify=()=>globalThis.synqoKnowledge?.onchange?.();
  async function discard(handle){if(handle)try{await fetch('/api/knowledge/discard',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({handle})});}catch{/* Bounded server retention also expires abandoned handles. */}}
  function invalidate(message='Preview the selected scope before starting.',keepCollection=false){
    generation++;requestAbort?.abort();requestAbort=null;loading=false;
    const old=preview;preview=null;void discard(old?.handle);
    if(!keepCollection){const oldCollection=collection;collection=null;void discard(oldCollection?.handle);$('knowledgeCollection').replaceChildren();}
    $('knowledgePreview').replaceChildren();$('knowledgeStatus').textContent=enabled()?message:'Knowledge is off. The idea and optional context are sufficient.';
  }
  function currentRequest(){const s=selected(),mode=$('knowledgeDetail').value;return {version:1,snapshotId:s?.snapshotId,sourceIds:s?.sources.map(s=>s.sourceId)||[],query:$('knowledgeQuery').value,purpose:$('knowledgePurpose').value,topK:mode==='all'?Math.max(1,collection?.total||0):Number($('knowledgeTopK').value),evidenceMode:mode==='all'?'all':mode==='full'?'full':'compact'};}
  function error(){
    if(!enabled())return '';
    if($('researchMode').value!=='none')return 'Choose Knowledge or public research for this discussion.';
    if(loading)return 'Wait for the knowledge preview to finish.';
    if($('knowledgeDetail').value==='all'&&!preview)return collection?'All ranked results are available. Prepare all results for discussion before starting.':'Search all ranked results before starting.';
    if(!preview||preview.expiresAt<=Date.now()||JSON.stringify(preview.request)!==JSON.stringify(currentRequest()))return 'Preview the selected knowledge scope before starting.';
    return '';
  }
  function scope(){
    const s=selected(),root=$('knowledgeScope');root.replaceChildren();
    if(!s)return;
    root.append(node('p',s.projectId+' · '+s.repository.repositoryId+' · recorded commit '+s.repository.commitSha),node('p','Snapshot '+s.snapshotId+' · selected inputs verified at snapshot load. Retrieval coverage remains partial/unknown.'));
    const details=node('details'),summary=node('summary',s.sources.length+' frozen sources');details.append(summary);
    for(const source of s.sources)details.append(node('p',source.kind+' · '+source.path+' · '+source.sourceId+' · '+source.language+' / '+source.format+' · revision '+source.revision.id+' · content SHA-256 '+source.contentSha256));
    root.append(details,node('p','This profile searches the complete registered source set. To narrow sources, build and register a separate snapshot using Add repository graph. Associated documents are supported; independent prose-only search and strict internal traversal bounds are unsupported.'));
  }
  function coverage(pack,root){
    root.append(node('p',pack.counts.returned+' excerpts; '+(pack.coverage.rankingComplete?'complete native ranking: '+pack.counts.total+' code hits.':'total matches unknown.')+' Native returned '+pack.counts.nativeReturned+'. Internal visited count unknown. Limit reached: '+pack.counts.limitReached+'; pack limited: '+pack.counts.packLimited+'.'),node('p','Retrieval legs: '+pack.legsUsed.join(', ')+'; semantic: '+pack.semantic+'. Associated documents only. Independent prose-only retrieval and strict internal traversal bounds are unsupported. References establish availability, not truth or recommendation quality.'));
    root.append(node('p','Query: '+pack.query+' · purpose: '+pack.purpose+' · pack '+pack.packSha256));
    if(pack.counts.nativeDocuments){const d=pack.counts.nativeDocuments;root.append(node('p','Associated documents: '+d.returned+' returned of '+(d.total===null?'unknown total':d.total)+'. Native document limit reached: '+d.truncated+'.'));}
    const limits=node('details');limits.append(node('summary','Limits, omissions and relationships'),node('pre',JSON.stringify({limits:pack.limits,coverage:pack.coverage,counts:pack.counts,omitted:pack.omitted,origin:pack.origin,relationships:pack.relationships,relationshipCounts:pack.relationshipCounts},null,2)));root.append(limits);
  }
  function catalogue(items,selection=''){
    snapshots=items;$('knowledgeSnapshot').replaceChildren(node('option','Choose a registered snapshot'));
    for(const s of snapshots){const option=node('option',s.projectId+' / '+s.repository.repositoryId+' · '+s.repository.commitSha.slice(0,12)+' · '+s.snapshotId.slice(0,16));option.value=s.snapshotId;$('knowledgeSnapshot').append(option);}
    $('knowledgeSnapshot').value=selection;scope();
  }
  const lines=id=>$(id).value.split('\n').map(s=>s.trim()).filter(Boolean);
  async function manage(action){
    if(busy||loading)return;invalidate();loading=true;requestAbort=new AbortController();const version=generation;
    const repositoryPath=$('knowledgeRepositoryPath').value.trim(),commitSha=$('knowledgeCommit').value.trim()||'HEAD';
    const request=action==='register'?{version:1,directory:$('knowledgeDirectory').value.trim()}:action==='inspect'?{version:1,repositoryPath,commitSha}:{version:1,repositoryPath,commitSha,projectId:$('knowledgeProjectId').value.trim(),repositoryId:$('knowledgeRepositoryId').value.trim(),codePaths:lines('knowledgeCodePaths'),documents:lines('knowledgeDocuments')};
    $('knowledgeStatus').textContent=action==='inspect'?'Inspecting committed source choices; no repository code is run.':action==='build'?'Building and validating a new snapshot; no model calls. This may take up to two minutes.':'Validating existing knowledge. Spine folders are imported and indexed at their stamped commit; no model calls. This may take up to two minutes.';notify();
    try{
      const response=await fetch('/api/knowledge/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request),signal:requestAbort.signal}),data=await response.json();if(!response.ok)throw Error(data.error);
      if(version!==generation)return;
      if(action==='inspect'){
        $('knowledgeCommit').value=data.commitSha;$('knowledgeCodePaths').value=data.defaultCodePaths.join('\n');$('knowledgeDocuments').value=data.defaultDocumentPaths.join('\n');
        const inventory=$('knowledgeInventory');inventory.replaceChildren(node('p',data.codeTotal+' supported code file'+(data.codeTotal===1?'':'s')+' and '+data.documentTotal+' document'+(data.documentTotal===1?'':'s')+' at '+data.commitSha+'. All available paths are listed below.'));
        const details=node('details');details.append(node('summary','Available committed paths'),node('pre','Code:\n'+data.codePaths.join('\n')+'\n\nDocuments:\n'+data.documentPaths.join('\n')));inventory.append(details);
        $('knowledgeStatus').textContent='Revision inspected. Confirm identifiers and selected paths, then build. For other repository layouts, choose code paths from the list.';
      }else{
        catalogue(data.snapshots,data.snapshotId);$('knowledgeStatus').textContent=(data.added?'Graph registered. Inspect its scope, then preview evidence before starting.':'This exact snapshot is already registered. Preview evidence before starting.')+(data.import?' Imported '+data.import.documents+' existing Spine pages, generated by Spine '+data.import.generatedBySpine+' at '+data.import.sourceCommit+'.'+(data.import.staleAgainstHead?' This generation predates the current repository HEAD; search uses its recorded commit.':''): '');
      }
    }catch(error){if(version===generation)$('knowledgeStatus').textContent=error.name==='AbortError'?'Operation cancelled. Reload registered snapshots to check whether registration had already finished.':error.message||'Knowledge operation failed.';}
    finally{if(version===generation){loading=false;requestAbort=null;notify();}}
  }
  async function load(){
    if(busy||loading)return;invalidate();loading=true;requestAbort=new AbortController();const version=generation;
    $('knowledgeStatus').textContent='Loading registered snapshots; no inference is requested.';notify();
    try{const r=await fetch('/api/knowledge',{signal:requestAbort.signal}),data=await r.json();if(!r.ok)throw Error(data.error);
      if(version!==generation)return;catalogue(data.snapshots);
      $('knowledgeStatus').textContent=snapshots.length?'Choose a snapshot, inspect its frozen sources, then preview evidence.':'No graphs are registered yet. Use Add repository graph to register or build one.';
    }catch(e){if(version===generation)$('knowledgeStatus').textContent=e.name==='AbortError'?'Knowledge request cancelled.':e.message||'Knowledge unavailable. Check operator setup or turn Knowledge off.';}
    finally{if(version===generation){loading=false;notify();}}
  }
  async function retrieve(){
    if($('knowledgeDetail').value==='all')return searchAll();
    if(busy||loading)return;invalidate();const request=currentRequest();
    if(!selected()||!request.query.trim()||request.query.length>6000){$('knowledgeStatus').textContent='Choose a snapshot and enter a retrieval query.';return;}
    loading=true;requestAbort=new AbortController();const version=generation;notify();$('knowledgeStatus').textContent='Retrieving a preview; no collaborator calls.';
    try{const response=await fetch('/api/knowledge/preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request),signal:requestAbort.signal}),data=await response.json();if(!response.ok)throw Error(data.error);
      if(version!==generation){void discard(data.handle);return;}preview=data;
      const root=$('knowledgePreview');coverage(data.evidence.knowledge,root);
      for(const i of data.evidence.knowledge.items){const details=node('details');details.append(node('summary',i.evidenceId+' · '+i.sourceId+' · lines '+i.locator.startLine+'–'+i.locator.endLine),node('pre',i.text));root.append(details);}
      $('knowledgeStatus').textContent='Preview ready for five minutes. '+(data.evidence.knowledge.profile==='spine-hybrid-full-v1'?'Full evidence retained without budget omissions. ':'')+'Start uses this exact pack; changing scope or query requires another preview.';
    }catch(e){if(version===generation)$('knowledgeStatus').textContent=e.name==='AbortError'?'Preview cancelled. Preview again before starting.':e.message||'Preview unavailable. Turn Knowledge off or preview again.';}
    finally{if(version===generation){loading=false;notify();}}
  }
  async function requestJSON(url,body,signal){const response=await fetch(url,{...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),signal});const data=await response.json();if(!response.ok)throw Error(data.error||'Complete search request failed.');return data;}
  function collectionView(){
    const root=$('knowledgeCollection');root.replaceChildren();if(!collection)return;
    const c=collection,start=c.total?c.offset+1:0,end=Math.min(c.offset+c.items.length,c.total);
    root.append(node('h4','Complete native ranking'),node('p','Showing '+start+'–'+end+' of '+c.total+' ranked code hits. Every ranked hit is retained. '+c.documentTotal+' associated document sections are available.'),node('p','Spine native hybrid ranking; semantic model: '+c.config.semantic+'. Candidate pool '+c.config.pool+' covers this snapshot. This is the complete result of that ranking method, not proof of exhaustive relevance or complete source extraction.'));
    if(c.execution)root.append(node('p','Local embedding requests: '+c.execution.embeddingCalls+'; embedded inputs: '+c.execution.embeddedTexts+'; discussion calls: '+c.execution.generationCalls+'.'));
    const download=node('a','Download complete KG and ranking');download.href='/api/knowledge/collections/'+encodeURIComponent(c.handle)+'/export';download.download='complete-knowledge.zip';root.append(download);
    const navigation=node('div'),previous=node('button','Previous page'),next=node('button','Next page'),rank=node('input'),go=node('button','Go to rank');
    previous.type=next.type=go.type='button';previous.disabled=c.previousOffset===null;next.disabled=c.nextOffset===null;previous.onclick=()=>pageCollection(c.previousOffset);next.onclick=()=>pageCollection(c.nextOffset);
    rank.type='number';rank.min='1';rank.max=String(Math.max(1,c.total));rank.value=String(Math.max(1,start));rank.setAttribute('aria-label','Jump to result rank');go.onclick=()=>{const value=Number(rank.value);if(Number.isSafeInteger(value)&&value>=1&&value<=c.total)void pageCollection(Math.floor((value-1)/c.pageSize)*c.pageSize);};navigation.append(previous,next,rank,go);root.append(navigation);
    function excerpt(parent,entry){const button=node('button','Open full excerpt');button.type='button';button.onclick=async()=>{
      if(busy||loading)return;const version=generation;loading=true;requestAbort=new AbortController();button.disabled=true;notify();
      try{const data=await requestJSON('/api/knowledge/collections/'+encodeURIComponent(c.handle)+'/item',{version:1,nativeEntityId:entry.nativeEntityId},requestAbort.signal);if(version===generation){parent.append(node(data.available?'pre':'p',data.available?data.item.text:data.reason));button.hidden=true;}}
      catch(error){if(version===generation)parent.append(node('p',error.message));}
      finally{if(version===generation){loading=false;requestAbort=null;button.disabled=false;notify();}}
    };parent.append(button);}
    for(const item of c.items){const detail=node('details');detail.append(node('summary',item.rank+'. '+item.name+' — '+item.path+':'+item.line),node('p',item.kind+' · '+item.nativeEntityId+' · '+item.foundBy));excerpt(detail,item);
      for(const doc of item.documents){const related=node('details');related.append(node('summary','Document: '+doc.path+':'+doc.line));excerpt(related,doc);detail.append(related);}root.append(detail);}
  }
  async function searchAll(){
    if(busy||loading)return;invalidate();const s=selected();if(!s||!$('knowledgeQuery').value.trim()){$('knowledgeStatus').textContent='Choose a snapshot and enter a query.';return;}
    loading=true;requestAbort=new AbortController();const version=generation;notify();$('knowledgeStatus').textContent='Ranking the complete snapshot with Spine. Configured semantic embeddings run locally; no discussion calls. The first search may take several minutes.';
    try{const data=await requestJSON('/api/knowledge/collections',{version:1,snapshotId:s.snapshotId,query:$('knowledgeQuery').value,purpose:$('knowledgePurpose').value},requestAbort.signal);if(version!==generation){void discard(data.handle);return;}collection=data;collectionView();$('knowledgeStatus').textContent='Complete ranking ready: '+data.total+' code hits and '+data.documentTotal+' associated document sections. Semantic: '+data.config.semantic+'. Page size affects display only. No discussion was started.';}
    catch(error){if(version===generation)$('knowledgeStatus').textContent=error.message;}
    finally{if(version===generation){loading=false;requestAbort=null;notify();}}
  }
  async function pageCollection(offset){
    if(busy||loading||offset===null||!collection)return;const c=collection,version=generation;loading=true;requestAbort=new AbortController();notify();
    try{const data=await requestJSON('/api/knowledge/collections/'+encodeURIComponent(c.handle)+'?offset='+offset+'&size='+c.pageSize,undefined,requestAbort.signal);if(version===generation){collection=data;collectionView();}}
    catch(error){if(version===generation)$('knowledgeStatus').textContent=error.message;}
    finally{if(version===generation){loading=false;requestAbort=null;notify();}}
  }
  async function prepareCollection(){
    if(busy||loading||!collection)return;const c=collection;invalidate('Preparing every result for discussion; no model calls.',true);const version=generation;loading=true;requestAbort=new AbortController();notify();
    try{const data=await requestJSON('/api/knowledge/collections/'+encodeURIComponent(c.handle)+'/prepare',{version:1},requestAbort.signal);if(version!==generation){void discard(data.handle);return;}preview=data;const root=$('knowledgePreview');root.replaceChildren();coverage(data.evidence.knowledge,root);$('knowledgeStatus').textContent='Every available result is pinned for discussion. Start uses this entire pack. No discussion has been started.';}
    catch(error){if(version===generation)$('knowledgeStatus').textContent=error.message;}
    finally{if(version===generation){loading=false;requestAbort=null;notify();}}
  }
  function showEvidence(next){
    view=next;const root=$('knowledgeEvidence');root.replaceChildren();root.hidden=!view;
    if(!view)return;
    root.append(node('h3','Saved knowledge scope'),node('p',view.evidence.snapshotId));coverage(view.evidence.knowledge,root);
    root.append(node('p',view.presentation?'Repository '+view.presentation.snapshot.repository.repositoryId+' · recorded commit '+view.presentation.snapshot.repository.commitSha:'Source paths and revisions were not recorded in this historical session.'));
    const list=node('div');for(const i of view.evidence.knowledge.items)list.append(citation(i.evidenceId,view.evidence.snapshotId,view.evidence.hash));root.append(list);
  }
  function citation(id,snapshotId,packSha256){
    const item=view?.evidence.knowledge.items.find(i=>i.evidenceId===id);
    const valid=item&&view.evidence.snapshotId===snapshotId&&(!packSha256||view.evidence.hash===packSha256);
    if(!valid)return node('span',id+' (saved excerpt unavailable) ');
    const button=node('button',id);button.type='button';button.className='secondary citation-button';button.setAttribute('aria-label','Open exact saved excerpt '+id);
    button.onclick=()=>{
      const source=view.presentation?.snapshot.sources.find(s=>s.sourceId===item.sourceId),body=$('citationBody');body.replaceChildren();
      $('citationTitle').textContent='Saved excerpt '+id;
      body.append(node('p',(source?.path||'Source path not recorded')+' · '+item.sourceId+' · revision '+(source?.revision.id||'not recorded')),node('p','Lines '+item.locator.startLine+'–'+item.locator.endLine+' '+item.locator.anchor),node('pre',item.text),node('p','Snapshot '+snapshotId+' · pack '+view.evidence.hash+' · excerpt SHA-256 '+item.textSha256+' · source SHA-256 '+item.sourceContentSha256),node('p','This reference makes the saved excerpt available. It does not establish truth, entailment or recommendation quality.'));
      returnFocus=button;$('citationDialog').showModal();
    };return button;
  }
  function assessment(root,a){
    const section=node('section');section.append(node('h3','Recorded knowledge citations'));
    let groups=[];
    if(a.version===2){
      for(const stage of ['draft','final'])for(const c of a[stage]?.claims||[])groups.push({label:stage+' · '+c.id+' · '+c.kind+' · '+(a.grounding?.[stage]?.find(row=>row.claim.id===c.id)?.status||'assessment not recorded'),text:c.text,ids:c.evidenceIds||[],identity:a[stage].knowledge});
      for(const f of a.review?.findings||[])groups.push({label:'review finding '+f.id+' · '+(a.grounding?.findings?.find(row=>row.findingId===f.id)?.status||'assessment not recorded'),text:f.failureScenario,ids:f.evidenceIds||[],identity:a.review.knowledge});
      for(const q of a.grounding?.evidenceRequests||[])section.append(node('p','Missing evidence requested: '+q));
    }else if(a.claimAssessment&&view){for(const c of a.claimAssessment.checks)groups.push({label:c.agent+'/'+c.claim.id+' · '+c.status,text:c.claim.text,ids:c.claim.evidenceIds,identity:{snapshotId:c.claim.snapshotId}});}
    else return;
    for(const c of groups){const row=node('div');row.append(node('h4',c.label),node('p',c.text));if(!c.ids.length)row.append(node('p','No references recorded; factual claims remain unsupported and findings unreferenced.'));for(const id of c.ids)row.append(citation(id,c.identity?.snapshotId,c.identity?.packSha256));section.append(row);}
    section.append(node('p','Citations establish availability, not truth. Missing-evidence requests do not cause another search or model call.'));root.append(section);
  }
  const api=globalThis.synqoKnowledge={onchange:null,error,showEvidence,assessment,
    setBusy(value){busy=value;for(const id of ['knowledgeMode','knowledgeSnapshot','knowledgeDetail','knowledgePurpose','knowledgeQuery','knowledgeTopK','loadKnowledge','previewKnowledge','prepareAllKnowledge','knowledgeAction','knowledgeDirectory','knowledgeRepositoryPath','knowledgeCommit','knowledgeProjectId','knowledgeRepositoryId','knowledgeCodePaths','knowledgeDocuments','registerKnowledge','inspectKnowledge','buildKnowledge'])$(id).disabled=busy||loading;$('cancelKnowledge').disabled=busy||!loading;$('knowledgeTopKControls').hidden=$('knowledgeDetail').value==='all';$('prepareAllKnowledge').hidden=!collection||$('knowledgeDetail').value!=='all';$('prepareAllKnowledge').disabled=busy||loading||!collection?.total;$('previewKnowledge').textContent=$('knowledgeDetail').value==='all'?'Search all ranked results':'Preview evidence';},
    selection(){if(error())throw Error(error());return enabled()?{version:1,handle:preview.handle,request:preview.request}:null;},
    capture(){return {mode:$('knowledgeMode').value,snapshotId:$('knowledgeSnapshot').value,query:$('knowledgeQuery').value,purpose:$('knowledgePurpose').value,topK:$('knowledgeTopK').value,evidenceMode:$('knowledgeDetail').value};},
    restore(saved){invalidate();$('knowledgeMode').value=saved?.mode||'off';$('knowledgeSnapshot').value=saved?.snapshotId||'';$('knowledgeQuery').value=saved?.query||'';$('knowledgeDetail').value=saved?.evidenceMode||'all';$('knowledgePurpose').value=saved?.purpose||'idea';$('knowledgeTopK').value=saved?.topK||'50';$('knowledgeControls').hidden=!enabled();$('knowledgeStatus').textContent=enabled()?'Setup restored. Preview the selected scope before starting.':'Knowledge is off. The idea and optional context are sufficient.';scope();},
    summary(){return enabled()?'knowledge '+(selected()?.projectId||'not selected'):'knowledge off';},
    failedStart(handle){return discard(handle);},
    started(){preview=null;$('knowledgePreview').replaceChildren();$('knowledgeStatus').textContent='Preview submitted. Results retain the pinned pack; preview again for another discussion.';showEvidence(null);},
  };
  $('knowledgeDetail').onchange=()=>{if($('knowledgeDetail').value==='compact'&&Number($('knowledgeTopK').value)>20)$('knowledgeTopK').value='20';invalidate();notify();};
  $('prepareAllKnowledge').onclick=prepareCollection;
  $('knowledgeMode').onchange=()=>{invalidate();$('knowledgeControls').hidden=!enabled();if(enabled()&&!$('knowledgeQuery').value)$('knowledgeQuery').value=$('question').value;notify();};
  for(const id of ['knowledgeSnapshot','knowledgePurpose','knowledgeQuery','knowledgeTopK'])$(id)[id==='knowledgeQuery'?'oninput':'onchange']=()=>{invalidate();scope();notify();};
  $('knowledgeRepositoryPath').oninput=()=>{$('knowledgeCommit').value='HEAD';$('knowledgeCodePaths').value='';$('knowledgeDocuments').value='';$('knowledgeInventory').replaceChildren();};
  $('knowledgeCommit').oninput=()=>{$('knowledgeInventory').replaceChildren();};
  $('knowledgeAction').onchange=()=>{$('knowledgeExisting').hidden=$('knowledgeAction').value!=='register';$('knowledgeBuild').hidden=$('knowledgeAction').value!=='build';};
  $('registerKnowledge').onclick=()=>manage('register');$('inspectKnowledge').onclick=()=>manage('inspect');$('buildKnowledge').onclick=()=>manage('build');
  $('loadKnowledge').onclick=load;$('previewKnowledge').onclick=retrieve;$('cancelKnowledge').onclick=()=>{invalidate('Operation cancelled. Reload registered snapshots to check whether registration had already finished.');notify();};
  $('closeCitation').onclick=()=>$('citationDialog').close();$('citationDialog').onclose=()=>returnFocus?.focus();
})();
