/* Knowledge presentation reads recorded facts; it never infers source ownership. */
(() => {
  const $=id=>document.getElementById(id);
  const node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  let snapshots=[],preview=null,collection=null,requestAbort=null,generation=0,loading=false,busy=false,view=null,returnFocus=null;
  let explorerSelected=null,explorerDoc=null,explorerTab='code',collectionControls=[];
  const collectionExcerpts=new Map();
  const enabled=()=>$('knowledgeMode').value==='on';
  const selected=()=>snapshots.find(s=>s.snapshotId===$('knowledgeSnapshot').value);
  const notify=()=>globalThis.synqoKnowledge?.onchange?.();
  async function discard(handle){if(handle)try{await fetch('/api/knowledge/discard',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({handle})});}catch{/* Bounded server retention also expires abandoned handles. */}}
  function invalidate(message='Preview the selected scope before starting.',keepCollection=false){
    generation++;requestAbort?.abort();requestAbort=null;loading=false;
    const old=preview;preview=null;void discard(old?.handle);
    if(!keepCollection){explorerSelected=null;explorerDoc=null;explorerTab='code';collectionControls=[];collectionExcerpts.clear();const oldCollection=collection;collection=null;void discard(oldCollection?.handle);$('knowledgeCollection').replaceChildren();}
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
    const root=$('knowledgeCollection');root.replaceChildren();collectionControls=[];if(!collection)return;
    const c=collection,start=c.total?c.offset+1:0,end=Math.min(c.offset+c.items.length,c.total);
    if(!c.items.some(item=>item.nativeEntityId===explorerSelected))explorerSelected=c.items[0]?.nativeEntityId||null;
    const styled=(tag,klass,text)=>{const n=node(tag,text);n.className=klass;return n;};
    const control=(button,disabled=false)=>{collectionControls.push({button,disabled});button.disabled=busy||loading||disabled;return button;};
    const heading=styled('div','kg-results-heading');heading.append(node('h4','Search results'),styled('span','kg-search-mode',c.config.semantic&&c.config.semantic!=='none'?'Local semantic hybrid':'Keyword + graph'));
    root.append(heading,styled('p','kg-results-count','Showing '+start+'–'+end+' of '+c.total+' ranked code hits · '+c.documentTotal+' linked document sections.'));
    const tools=styled('div','kg-results-tools'),navigation=styled('nav','kg-pager');navigation.setAttribute('aria-label','Knowledge result pages');
    const previous=node('button','Previous page'),next=node('button','Next page'),rank=node('input'),go=node('button','Go to rank');
    previous.type=next.type=go.type='button';control(previous,c.previousOffset===null);control(next,c.nextOffset===null);control(go,c.total===0);
    previous.onclick=()=>pageCollection(c.previousOffset);next.onclick=()=>pageCollection(c.nextOffset);
    rank.type='number';rank.min='1';rank.max=String(Math.max(1,c.total));rank.value=String(Math.max(1,start));rank.setAttribute('aria-label','Jump to result rank');
    go.onclick=()=>{const value=Number(rank.value);if(Number.isSafeInteger(value)&&value>=1&&value<=c.total)void pageCollection(Math.floor((value-1)/c.pageSize)*c.pageSize);};navigation.append(previous,next,rank,go);
    const download=node('a','Download complete KG and ranking');download.href='/api/knowledge/collections/'+encodeURIComponent(c.handle)+'/export';download.download='complete-knowledge.zip';tools.append(navigation,download);root.append(tools);
    if(!c.items.length){root.append(node('p','No ranked code matches. The complete registered KG remains available in the download.'));return;}
    const workspace=styled('div','kg-explorer'),list=styled('div','kg-result-list'),detail=styled('section','kg-result-detail');
    list.setAttribute('role','listbox');list.setAttribute('aria-label','Ranked code results');detail.setAttribute('aria-label','Selected knowledge result');
    workspace.append(list,detail);root.append(workspace);
    const rowButtons=[];
    c.items.forEach((item,index)=>{
      const p=item.presentation,button=styled('button','kg-result-row');button.type='button';button.setAttribute('role','option');button.setAttribute('aria-label','Result '+item.rank+' '+(p?.displayName||item.name));button.setAttribute('aria-posinset',String(item.rank));button.setAttribute('aria-setsize',String(c.total));control(button);
      const title=styled('span','kg-result-title');title.append(styled('span','kg-result-rank',String(item.rank)),styled('span','kg-result-name',p?.displayName||item.name));
      const description=p?.description;button.append(title,styled('span','kg-result-kind',p?.displayKind||item.kind),styled('span','kg-result-description',description?(Array.from(description).length>150?Array.from(description).slice(0,150).join('')+'…':description):'Source description unavailable.'),styled('span','kg-result-path',item.path+':'+item.line));
      button.onclick=()=>choose(index);button.onkeydown=event=>{let at=index;if(event.key==='ArrowDown')at=Math.min(index+1,c.items.length-1);else if(event.key==='ArrowUp')at=Math.max(0,index-1);else if(event.key==='Home')at=0;else if(event.key==='End')at=c.items.length-1;else return;event.preventDefault();choose(at,true);};
      rowButtons.push(button);list.append(button);
    });
    const baseControls=collectionControls.slice();
    function choose(index,focus=false){if(busy||loading)return;explorerSelected=c.items[index].nativeEntityId;explorerDoc=null;drawDetail();if(focus)rowButtons[index].focus();}
    function drawDetail(){
      collectionControls=baseControls.slice();detail.replaceChildren();const item=c.items.find(i=>i.nativeEntityId===explorerSelected)||c.items[0],p=item.presentation;
      rowButtons.forEach((button,i)=>{const active=c.items[i].nativeEntityId===item.nativeEntityId;button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;});
      const selectedName=styled('h4','kg-detail-title',p?.displayName||item.name);selectedName.setAttribute('aria-live','polite');
      detail.append(styled('p','kg-detail-kind','Result #'+item.rank+' · '+(p?.displayKind||item.kind)),selectedName,styled('p','kg-result-path',item.path+':'+item.line));
      const tabs=styled('div','kg-detail-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Knowledge result detail');
      const tabNames=[['code','Code'],['docs','Linked docs ('+item.documents.length+')'],['matches','Match details']];
      for(const [key,label] of tabNames){const b=node('button',label);b.type='button';b.id='kg-explorer-'+key+'-tab';b.setAttribute('role','tab');b.setAttribute('aria-controls','kg-explorer-'+key);b.setAttribute('aria-selected',String(explorerTab===key));b.tabIndex=explorerTab===key?0:-1;
        b.onclick=()=>{explorerTab=key;drawDetail();detailTabFocus(tabNames.findIndex(t=>t[0]===key));};b.onkeydown=event=>{let at=tabNames.findIndex(t=>t[0]===key);if(event.key==='ArrowRight')at=(at+1)%tabNames.length;else if(event.key==='ArrowLeft')at=(at+tabNames.length-1)%tabNames.length;else if(event.key==='Home')at=0;else if(event.key==='End')at=tabNames.length-1;else return;event.preventDefault();explorerTab=tabNames[at][0];drawDetail();detailTabFocus(at);};tabs.append(b);}
      function detailTabFocus(at){const id='kg-explorer-'+tabNames[at][0]+'-tab';$(id)?.focus();}
      detail.append(tabs);
      const panel=styled('div','kg-detail-panel');panel.id='kg-explorer-'+explorerTab;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',panel.id+'-tab');detail.append(panel);
      if(explorerTab==='code'){
        const origin=p?.descriptionSource;panel.append(styled('p','kg-detail-label',origin?'Source docstring · first paragraph · lines '+origin.startLine+'–'+origin.endLine:'Source description'),node('p',p?.description||'Source description unavailable. Open the exact source excerpt to inspect this result.'));
        if(origin?.truncated)panel.append(styled('p','kg-detail-label','Showing '+Array.from(p.description).length+' of '+origin.totalChars+' description characters. The full source excerpt remains available.'));
        fullSource(panel,item);
      }else if(explorerTab==='docs'){
        panel.append(styled('p','kg-detail-label',item.documents.length+' associated sections. These references are linked to this code; they are not independently ranked prose results.'));
        if(!item.documents.length)panel.append(node('p','No associated document sections were recorded for this result.'));
        const groups=new Map();for(const doc of item.documents){if(!groups.has(doc.sourceId))groups.set(doc.sourceId,[]);groups.get(doc.sourceId).push(doc);}
        for(const docs of groups.values()){
          const group=styled('details','kg-doc-group');group.open=true;group.append(node('summary',docs[0].path+' · '+docs.length+' section'+(docs.length===1?'':'s')));
          for(const doc of docs){const b=styled('button','kg-doc-section',(doc.presentation?.displayName||doc.name)+' · line '+doc.line);b.type='button';b.setAttribute('aria-pressed',String(explorerDoc===doc.nativeEntityId));control(b);b.onclick=()=>{if(busy||loading)return;explorerDoc=doc.nativeEntityId;drawDetail();};group.append(b);}panel.append(group);
        }
        const doc=item.documents.find(d=>d.nativeEntityId===explorerDoc);if(doc){panel.append(node('h5',doc.presentation?.displayName||doc.name),styled('p','kg-result-path',doc.path+':'+doc.line));fullSource(panel,doc);}
      }else{
        panel.append(node('p','Positions within each retrieval method; lower is better. These are not confidence scores.'));
        const table=styled('table','kg-match-table'),head=node('thead'),header=node('tr');header.append(node('th','Match method'),node('th','Rank'));head.append(header);table.append(head);const body=node('tbody');
        for(const [leg,label] of [['name','Name match'],['content','Source text'],['meaning','Semantic similarity'],['graph','Graph relationships']]){if(item.legs?.[leg]===undefined)continue;const row=node('tr');row.append(node('td',label),node('td','#'+item.legs[leg]));body.append(row);}table.append(body);panel.append(table);
        const provenance=node('details');provenance.append(node('summary','Technical provenance'),node('pre',JSON.stringify({nativeEntityId:item.nativeEntityId,kind:item.kind,ownerIds:p?.ownerIds,ownerAmbiguous:p?.ownerAmbiguous,sourceId:item.sourceId,snapshotId:c.snapshotId,collectionId:c.collectionId,foundBy:item.foundBy,weak:item.weak,descriptionSource:p?.descriptionSource,config:c.config},null,2)));panel.append(provenance);
      }
    }
    function fullSource(parent,entry){
      const cached=collectionExcerpts.get(entry.nativeEntityId);
      if(cached?.available){parent.append(styled('p','kg-detail-label','Exact full excerpt · lines '+cached.item.locator.startLine+'–'+cached.item.locator.endLine),node('pre',cached.item.text));return;}
      if(cached&&!cached.error){parent.append(node('p',cached.reason));return;}
      if(cached?.error)parent.append(node('p',cached.reason));
      const button=node('button',cached?.error?'Retry full excerpt':'Open full excerpt');button.type='button';control(button);button.onclick=async()=>{
        if(busy||loading)return;const version=generation;loading=true;requestAbort=new AbortController();notify();
        try{const data=await requestJSON('/api/knowledge/collections/'+encodeURIComponent(c.handle)+'/item',{version:1,nativeEntityId:entry.nativeEntityId},requestAbort.signal);if(version===generation&&collection?.handle===c.handle){collectionExcerpts.set(entry.nativeEntityId,data);while(collectionExcerpts.size>8)collectionExcerpts.delete(collectionExcerpts.keys().next().value);drawDetail();}}
        catch(error){if(version===generation&&collection?.handle===c.handle){collectionExcerpts.set(entry.nativeEntityId,{error:true,reason:error.message||'Source excerpt unavailable.'});drawDetail();}}
        finally{if(version===generation){loading=false;requestAbort=null;notify();}}
      };parent.append(button);
    }
    drawDetail();
    const diagnostics=styled('details','kg-search-details');diagnostics.append(node('summary','Search details and coverage'),node('p','The full ranking is retained. Ranking completeness does not certify relevance or complete extraction. Sources are frozen at the registered revision.'),node('pre',JSON.stringify({query:c.query,snapshotId:c.snapshotId,collectionId:c.collectionId,config:c.config,execution:c.execution},null,2)));root.append(diagnostics);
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
    try{const data=await requestJSON('/api/knowledge/collections/'+encodeURIComponent(c.handle)+'?offset='+offset+'&size='+c.pageSize,undefined,requestAbort.signal);if(version===generation){collection=data;explorerDoc=null;collectionView();}}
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
    setBusy(value){busy=value;for(const id of ['knowledgeMode','knowledgeSnapshot','knowledgeDetail','knowledgePurpose','knowledgeQuery','knowledgeTopK','loadKnowledge','previewKnowledge','prepareAllKnowledge','knowledgeAction','knowledgeDirectory','knowledgeRepositoryPath','knowledgeCommit','knowledgeProjectId','knowledgeRepositoryId','knowledgeCodePaths','knowledgeDocuments','registerKnowledge','inspectKnowledge','buildKnowledge'])$(id).disabled=busy||loading;for(const {button,disabled} of collectionControls)button.disabled=busy||loading||disabled;$('cancelKnowledge').disabled=busy||!loading;$('knowledgeTopKControls').hidden=$('knowledgeDetail').value==='all';$('prepareAllKnowledge').hidden=!collection||$('knowledgeDetail').value!=='all';$('prepareAllKnowledge').disabled=busy||loading||!collection?.total;$('previewKnowledge').textContent=$('knowledgeDetail').value==='all'?'Search all ranked results':'Preview evidence';},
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
