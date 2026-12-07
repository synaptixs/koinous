import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';

test('display facts use structural owners and exact source docstrings/headings; ambiguity and missing text stay explicit',()=>{
 const result=execFileSync('python3',['-B','-c',String.raw`
import sys,json,tempfile
from pathlib import Path
from types import SimpleNamespace as S
sys.path.insert(0,sys.argv[1])
from collection_presentation import create
from contract import identity
source='class Store:\n    """Persist source records.\n\n    More exact details.\n    """\n    async def put(self):\n        """Write one entry."""\n        pass\n\ndef bare():\n    pass\n'
def node(id,name,kind,line):return S(id=id,name=name,kind=S(value=kind),provenance=S(file='odd/name.py',line=line))
nodes={n.id:n for n in [node('unrelated-id','Store','Type',1),node('not-a-path','put','Function',6),node('bare','bare','Function',10),node('ambiguous','ambiguous','Function',10),node('other','Other','Type',1)]}
nodes['doc']=S(id='doc',name='raw-id-title',kind=S(value='Doc'),provenance=S(file='GUIDE.md',line=1))
def edge(src,dst):return S(kind=S(value='CONTAINS'),src=src,dst=dst)
snapshot=S(nodes=nodes,edges=[edge('unrelated-id','not-a-path'),edge('unrelated-id','ambiguous'),edge('other','ambiguous')],sources={'code':{'sourceId':'code','path':'odd/name.py','language':'python'},'doc':{'sourceId':'doc','path':'GUIDE.md','language':'markdown'}},source_text={'code':source,'doc':'## Actual section title\nExact prose.\n'})
ranking={'scope':{'snapshotId':'frozen'},'hits':[{'nativeEntityId':x} for x in nodes if x!='doc'],'documents':{'doc':{}}}
with tempfile.TemporaryDirectory() as directory:
 sha=create(snapshot,ranking,Path(directory));data=json.loads((Path(directory)/'presentation.json').read_text());assert sha==identity(data);assert data['collectionId']==identity(ranking)
 items=data['items'];assert items['not-a-path']['displayName']=='Store.put';assert items['not-a-path']['displayKind']=='Method';assert items['not-a-path']['description']=='Write one entry.';assert items['unrelated-id']['description']=='Persist source records.';assert items['unrelated-id']['descriptionSource']['endLine']==5
 assert items['bare']['description'] is None;assert items['ambiguous']['ownerAmbiguous'] is True;assert items['ambiguous']['displayName']=='ambiguous';assert items['doc']['displayName']=='Actual section title'
 assert ranking['hits'][0]['nativeEntityId']=='unrelated-id';assert len(list(Path(directory).iterdir()))==1
 # Oversized descriptions have explicit bounds, full source stays unchanged.
 snapshot.source_text['code']='class Store:\n    """'+'📚'*2100+'"""\n'
with tempfile.TemporaryDirectory() as directory:
 create(snapshot,ranking,Path(directory));item=json.loads((Path(directory)/'presentation.json').read_text())['items']['unrelated-id'];assert len(item['description'])==2000;assert item['descriptionSource']['totalChars']==2100;assert item['descriptionSource']['truncated'] is True
 # Invalid Python remains inspectable without a guessed summary.
 snapshot.source_text['code']='class Store:\n invalid !'
with tempfile.TemporaryDirectory() as directory:
 create(snapshot,ranking,Path(directory));assert json.loads((Path(directory)/'presentation.json').read_text())['items']['unrelated-id']['description'] is None
print('source facts verified')
`,resolve('scripts/knowledge')],{encoding:'utf8'});
 assert.match(result,/source facts verified/);
});
