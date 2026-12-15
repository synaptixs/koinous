import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Engine} from '../src/engine.ts';
import {createAdapters} from '../src/adapters.ts';
import {resolveSelection} from '../src/selection.ts';
import {validateParticipants} from '../src/participants.ts';
import {SavedSessions} from '../src/saved-sessions.ts';
import {workflowAssessment,parsePeerResponses} from '../src/discussion-workflow.ts';
import {validClaimAssessment} from '../src/claims.ts';
import {budgetPolicy} from '../src/budgets.ts';
const providers=['codex','claude','grok','gemini','ollama-local'] as const;
const choice={providers,models:{codex:'a',claude:'b',grok:'c',gemini:'d','ollama-local':'e'}};
test('five participants complete independent analysis, four-peer review and revision, and reopen all 15 responses',async t=>{
 const root=mkdtempSync(join(tmpdir(),'synqo-five-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const engine=new Engine(session=>createAdapters('mock',session.selection!.providers,session.selection!.models),root);
 const s=engine.create('Compare a bounded pilot with deferral',3,choice,{grounding:'none'});await engine.run(s);
 assert.equal(s.status,'completed');assert.equal(s.calls,15);assert.equal(s.entries.length,15);assert.ok(s.entries.filter(e=>e.round===1).every(e=>e.text.includes('Mock')));
 const flow=workflowAssessment(s);assert.equal(flow.rows.length,5);assert.equal(flow.complete,true);assert.ok(flow.rows.every(r=>r.reviewed.length===4&&r.responded.length===4));
 const saved=new SavedSessions(root).load(s.id)!;assert.ok(saved);assert.deepEqual(saved.entries.map(e=>[e.agent,e.round,e.text]),s.entries.map(e=>[e.agent,e.round,e.text]));assert.deepEqual(saved.selection?.providers,providers);assert.equal(saved.calls,15);assert.ok(saved.report?.includes('gemini'));assert.ok(saved.report?.includes('reviewed 4/4'));
});
test('roster, peer, claim and budget bounds accept five and reject overflow',()=>{
 assert.deepEqual(validateParticipants([...providers]),providers);assert.throws(()=>validateParticipants([...providers,'claude-2']));assert.throws(()=>validateParticipants(['codex','codex']));
 assert.equal(parsePeerResponses(providers.slice(1).map(peer=>({peer,decision:'unresolved',reason:'Need evidence.'})))?.length,4);assert.equal(parsePeerResponses(providers.map(peer=>({peer,decision:'unresolved',reason:'Need evidence.'}))),null);
 assert.equal(validClaimAssessment({version:1,scope:'Fixture',declaredBy:[],unassessed:providers,checks:[]}),true);assert.equal(budgetPolicy().maxCalls,15);assert.throws(()=>budgetPolicy({maxCalls:16}));
 assert.deepEqual(resolveSelection(choice,choice).providers,providers);assert.throws(()=>resolveSelection({providers:['codex','gemini'],models:{codex:'a'}},{providers:['codex','gemini'],models:{}}),/explicit Gemini/);
});
