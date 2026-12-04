"""Offline consumer acceptance; actual pinned MCP transport is explicitly opt-in."""
from copy import deepcopy
import importlib.util
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
from types import SimpleNamespace

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / 'scripts/knowledge'))
import consumer
from contract import KnowledgeError, canonical, identity, parse, sha
from worker import Adapter, handle
from backend import SpineBackend

spec = importlib.util.spec_from_file_location('knowledge_fixtures', REPO / 'tests/knowledge.test.py')
fixtures = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixtures)


def native(context=()):
    primary = {'model': None, 'legs_used': ['name', 'content', 'graph'],
               'symbols': [{'id': 'py:billing.persist'}, {'id': 'py:billing.audit_record'}],
               'docs': [{'doc': 'GUIDE.md#writing-records', 'for': 'py:billing.persist'}],
               'truncated': False}
    return {'guard': {'blockedAttempts': [], 'pinVerified': True, 'modelCallsAllowed': False}, 'calls': [{'tool': 'search_graph', 'args': {'query': 'accounting ledger', 'limit': 8}, 'result': primary},
                      *[{'tool': name, 'args': {'symbol': 'py:billing.persist'},
                         'result': {'matches': [{'id': 'py:billing.audit_record'}], 'unresolved_calls': {'count': 2}}}
                        for name in context]]}


class ConsumerCases(unittest.TestCase):
    def setUp(self):
        self.h = fixtures.SnapshotCases()
        self.h.setUp()
        self.addCleanup(self.h.doCleanups)
        # U1's curated artifact contains only persist. Add two explicitly located
        # fixture excerpts so associated-doc and whole-item budget tests exercise
        # actual saved evidence, not a names-only fallback.
        snapshot = self.h.snapshot()
        excerpt_path = self.h.bundle / self.h.manifest['excerpts']['handle']
        excerpts = json.loads(excerpt_path.read_text())
        for nid, eid in [('py:billing.audit_record', 'consumer_audit'),
                         ('doc:GUIDE.md#writing-records', 'consumer_guide')]:
            node = snapshot.nodes[nid]
            source_id = next(k for k,v in snapshot.sources.items() if v['path'] == node.provenance.file)
            source = snapshot.sources[source_id]
            lines = snapshot.source_text[source_id].splitlines(keepends=True)
            start = node.provenance.line
            if node.kind.value == 'Doc':
                end = min(n.provenance.line for n in snapshot.nodes.values()
                          if n.kind.value == 'Doc' and n.provenance.file == node.provenance.file
                          and n.provenance.line > start) - 1
            else:
                end = node.provenance.end_line
            text = ''.join(lines[start-1:end])
            item = {'evidenceId': eid, 'nativeEntityId': nid, 'sourceId': source_id,
                    'entityKind': source['kind'], 'locator': {'kind': 'section' if source['kind']=='document' else 'lines',
                    'startLine': start, 'endLine': end, 'anchor': nid.partition('#')[2] if source['kind']=='document' else ''},
                    'text': text, 'textSha256': sha(text.encode()), 'sourceContentSha256': source['contentSha256']}
            snapshot.validate_item(item)
            excerpts['items'].append(item)
        raw = canonical(excerpts); excerpt_path.write_bytes(raw)
        self.h.manifest['excerpts'].update(sha256=sha(raw), bytes=len(raw))
        self.h.reseal_manifest(); self.h.reseal_pack(); self.h.register()
        self.adapter = Adapter(self.h.registry, fixtures.FixtureBackend())
        self.snapshot = next(iter(self.adapter.snapshots.values()))

    def request(self, method='retrieve', **changes):
        params = {'contractVersion': consumer.VERSION, 'profile': consumer.PROFILE}
        if method != 'describe':
            params.update(consumer.scope(self.snapshot))
        if method == 'retrieve':
            params.update(query='accounting ledger', purpose='enhancement', semantic='none',
                          sourceIds=sorted(self.snapshot.sources), limits=dict(consumer.DEFAULT_LIMITS), context=[])
        params.update(changes)
        return {'jsonrpc': '2.0', 'id': 'c1', 'method': 'knowledge.' + method, 'params': params}

    def search(self, request=None, response=None):
        with patch('consumer.run_spine', return_value=response or native()) as runner:
            result = self.adapter.dispatch(request or self.request())
        return result, runner

    def test_explicit_profile_negotiation_and_legacy_refusal_are_separate(self):
        caps = self.adapter.dispatch(self.request('describe'))
        self.assertEqual(caps['profile'], 'spine-hybrid-v1')
        self.assertFalse(caps['capabilities']['independentDocuments'])
        self.assertFalse(caps['capabilities']['internalTraversalBounded'])
        self.assertEqual(caps['modelPolicy'], 'none')
        old = self.h.request('retrieve', query='ledger', purpose='idea', semantic='none',
                             sourceIds=sorted(self.snapshot.sources), limits=fixtures.PIN['defaultLimits'])
        with patch('consumer.run_spine') as runner:
            self.assertEqual(handle(self.adapter, canonical(old))['error']['data']['code'], 'UNSUPPORTED_CAPABILITY')
            runner.assert_not_called()
        bad = self.request('describe'); bad['params'].pop('profile')
        self.assertIn('error', handle(self.adapter, canonical(bad)))

    def test_native_order_exact_excerpts_and_partial_coverage_are_preserved(self):
        one, _ = self.search()
        two, _ = self.search()
        pack = one['pack']
        self.assertEqual(pack, two['pack'])
        self.assertEqual([i['nativeEntityId'] for i in pack['items']][:2], ['py:billing.persist', 'py:billing.audit_record'])
        self.assertIn('doc:GUIDE.md#writing-records', [i['nativeEntityId'] for i in pack['items']])
        for item in pack['items']:
            self.assertEqual(item, self.snapshot.items[item['evidenceId']])
        self.assertTrue(pack['eligibleAsContext'])
        self.assertTrue(any(e['kind']=='CALLS' and e['from']=='py:billing.persist' and e['to']=='py:billing.audit_record' for e in pack['relationships']))
        self.assertIsNone(pack['counts']['total'])
        self.assertIsNone(pack['counts']['internalVisited'])
        self.assertFalse(pack['coverage']['internalTraversalBounded'])
        self.assertEqual(one['modelsCalled'], 0)

    def test_scope_semantic_and_unknown_arguments_refuse_before_search(self):
        cases = [dict(sourceIds=[sorted(self.snapshot.sources)[0]]), dict(semantic='local'),
                 dict(repo_path='/etc'), dict(context=['sdlc_build']), dict(query=''), dict(query=' \n\t ')]
        for change in cases:
            with self.subTest(change=change), patch('consumer.run_spine') as runner:
                response = handle(self.adapter, canonical(self.request(**change)))
                self.assertIn('error', response)
                self.assertEqual(response['error']['data']['contractVersion'], '2.1.0')
                runner.assert_not_called()

    def test_item_and_prompt_limits_omit_whole_items_honestly(self):
        request = self.request(limits={**consumer.DEFAULT_LIMITS, 'maxItems': 1})
        result, _ = self.search(request)
        pack = result['pack']
        self.assertEqual(len(pack['items']), 1)
        self.assertTrue(pack['counts']['packLimited'])
        self.assertEqual(pack['items'][0], self.snapshot.items[pack['items'][0]['evidenceId']])
        self.assertEqual({o['reason'] for o in pack['omitted']}, {'pack-budget'})
        tiny = self.request(limits={**consumer.DEFAULT_LIMITS, 'maxPromptChars': 1})
        with patch('consumer.run_spine', return_value=native()):
            self.assertEqual(handle(self.adapter, canonical(tiny))['error']['data']['code'], 'LIMIT_EXCEEDED')

    def test_prompt_budget_at_two_digit_returned_count_keeps_a_usable_pack(self):
        # A valid in-memory resolver fixture with twelve independently located
        # excerpts isolates packing from retrieval. Full Snapshot integrity has
        # its own tests; no native ranking helper supplies this expected result.
        items, nodes, sources, texts = {}, {}, {}, {}
        for i in range(12):
            nid, eid, sid, path = f'py:m.f{i:02}', f'ev_{i:02}', f'src_{i:02}', f'm{i:02}.py'
            text = f'def ledger_{i:02}(): return {i}\n'
            sources[sid] = {'path':path, 'kind':'code'}; texts[sid] = text
            nodes[nid] = SimpleNamespace(kind=SimpleNamespace(value='Function'), external=False, test=False,
                                        provenance=SimpleNamespace(file=path,line=1,end_line=1))
            items[eid] = {'evidenceId':eid,'nativeEntityId':nid,'sourceId':sid,'entityKind':'code',
                          'locator':{'kind':'lines','startLine':1,'endLine':1,'anchor':''},
                          'text':text,'textSha256':sha(text.encode()),'sourceContentSha256':sha(text.encode())}
        snapshot = SimpleNamespace(scope=self.snapshot.scope, sources=sources, source_text=texts,
                                   nodes=nodes, items=items, edges=[], check_scope=self.snapshot.check_scope)
        response = native(); response['calls'][0]['result'].update(symbols=[{'id':n} for n in nodes],docs=[])
        params = self.request(limits={**consumer.DEFAULT_LIMITS,'topK':12})['params']
        params['sourceIds'] = sorted(sources)
        full = consumer.search(snapshot,params,runner=lambda *_:deepcopy(response))['pack']
        self.assertEqual(full['counts']['returned'],12)
        budget = consumer.prompt_size(full)-1
        params['limits']['maxPromptChars'] = budget
        bounded = consumer.search(snapshot,params,runner=lambda *_:deepcopy(response))['pack']
        self.assertEqual(bounded['counts']['returned'],11)
        self.assertTrue(bounded['counts']['packLimited'])
        self.assertLessEqual(consumer.prompt_size(bounded),budget)

    def test_resealed_omission_ids_and_reasons_are_verified(self):
        result, _ = self.search(self.request(limits={**consumer.DEFAULT_LIMITS,'maxItems':1}))
        original = result['pack']
        for change in [lambda p:p['omitted'][0].update(nativeEntityId='invented'),
                       lambda p:p['omitted'][0].update(reason='unavailable-excerpt'),
                       lambda p:p['omitted'][0].update(nativeEntityId=p['items'][0]['nativeEntityId'])]:
            pack = deepcopy(original); change(pack)
            pack['packSha256'] = identity({k:v for k,v in pack.items() if k!='packSha256'})
            with self.assertRaises(KnowledgeError):
                consumer.validate_pack(self.snapshot,pack)

    def test_unknown_hit_fabricated_doc_link_or_semantic_model_refused(self):
        bad = []
        r = native(); r['calls'][0]['result']['symbols'][0]['id'] = 'unknown'; bad.append(r)
        r = native(); r['calls'][0]['result']['docs'][0]['doc'] = 'GUIDE.md#recovery'; bad.append(r)
        r = native(); r['calls'][0]['result']['model'] = 'embedding'; bad.append(r)
        for response in bad:
            with self.subTest(response=response), patch('consumer.run_spine', return_value=response):
                self.assertIn('error', handle(self.adapter, canonical(self.request())))

    def test_bounded_followups_keep_native_diagnostics_without_inventing_paths(self):
        tools = ['docs_for', 'explain_symbol', 'blast_radius']
        result, _ = self.search(self.request(context=tools), native(tools))
        self.assertEqual(result['pack']['contextTools'], tools)
        self.assertEqual(result['diagnostics']['toolCalls'], 4)
        self.assertNotIn('paths', result['pack'])
        self.assertEqual(json.loads(result['diagnostics']['nativeResultsJson'])[1]['result']['unresolved_calls']['count'], 2)

    def test_saved_consumer_pack_replays_offline_and_stays_separate_from_v2(self):
        result, _ = self.search()
        pack = result['pack']
        path = self.h.bundle / 'hybrid.json'; path.write_bytes(canonical(pack))
        self.h.entry['packs'].append({'handle': 'hybrid.json', 'sha256': sha(path.read_bytes())})
        self.h.registry.write_bytes(canonical({'version': 1, 'snapshots': [self.h.entry]}))
        fresh = Adapter(self.h.registry, fixtures.FixtureBackend())
        ids = [i['evidenceId'] for i in pack['items']]
        with patch('consumer.run_spine', side_effect=AssertionError('Replay must not query Spine')):
            replay = fresh.dispatch(self.request('resolve', packSha256=pack['packSha256'], evidenceIds=ids))
        self.assertEqual(replay['items'], pack['items'])
        replay['items'][0]['text'] = 'caller changed'
        self.assertNotEqual(replay, fresh.dispatch(self.request('resolve', packSha256=pack['packSha256'], evidenceIds=ids)))
        old = self.h.request('resolve', packSha256=pack['packSha256'], evidenceIds=ids)
        self.assertEqual(handle(fresh, canonical(old))['error']['data']['code'], 'UNSUPPORTED_CONTRACT')

    def test_resealed_item_role_count_and_pack_tampering_refused(self):
        pack = self.search()[0]['pack']
        for change in [lambda p:p['items'][0].update(text='invented'),
                       lambda p:p['origin'][0].update(role='associated-document'),
                       lambda p:p['counts'].update(returned=0),
                       lambda p:p['relationships'][0].update(kind='CAUSES'),
                       lambda p:p.update(packSha256='0'*64)]:
            changed = deepcopy(pack); change(changed)
            if changed['packSha256'] != '0'*64:
                changed['packSha256'] = identity({k:v for k,v in changed.items() if k!='packSha256'})
            with self.assertRaises(KnowledgeError): consumer.validate_pack(self.snapshot, changed)

    def test_timeout_no_partial_cache_or_retry(self):
        request = self.request(limits={**consumer.DEFAULT_LIMITS, 'deadlineMs': 1})
        def slow(*_args): time.sleep(.005); return native()
        before = set(self.adapter.packs)
        with patch('consumer.run_spine', side_effect=slow) as runner:
            result = handle(self.adapter, canonical(request))
        self.assertEqual(result['error']['data']['code'], 'TIMEOUT')
        self.assertEqual(runner.call_count, 1)
        self.assertEqual(set(self.adapter.packs), before)

    def test_empty_native_search_is_not_a_verified_document_absence(self):
        empty = native(); empty['calls'][0]['result'].update(symbols=[], docs=[], truncated=False)
        result, _ = self.search(response=empty)
        self.assertEqual(result['pack']['items'], [])
        self.assertFalse(result['pack']['eligibleAsContext'])
        self.assertIsNone(result['pack']['coverage']['retrievalExhaustive'])

    def test_no_hits_skip_symbol_reads_but_keep_requested_project_context(self):
        empty = native(); empty['calls'][0]['result'].update(symbols=[], docs=[], truncated=False)
        empty['calls'].append({'tool':'map_repo','args':{},'result':{'components':[]}})
        result, _ = self.search(self.request(context=['docs_for','map_repo']), empty)
        self.assertEqual(result['diagnostics']['toolCalls'], 2)
        self.assertEqual(result['pack']['items'], [])

    def test_real_process_output_cap_and_timeout_cleanup(self):
        for mode, expected in [('overflow','LIMIT_EXCEEDED'),('hang','TIMEOUT')]:
            with self.subTest(mode=mode):
                fake = self.h.root / ('node-'+mode)
                fake.write_text('#!'+sys.executable+'\nimport os,time\n'+
                                ('os.write(1,b"x"*1000000)\n' if mode=='overflow' else 'time.sleep(60)\n'))
                fake.chmod(0o700)
                request = self.request(limits={**consumer.DEFAULT_LIMITS, 'deadlineMs': 1000})['params']
                deadline = time.monotonic()+1
                with patch('consumer.describe', return_value={'available':True}), patch('consumer.shutil.which', return_value=str(fake)):
                    with self.assertRaises(KnowledgeError) as caught:
                        consumer.run_spine(self.snapshot, request, deadline)
                self.assertEqual(caught.exception.code, expected)
                self.assertLess(time.monotonic()-deadline, 1)


@unittest.skipUnless(os.environ.get('SYNQO_KNOWLEDGE_INTEGRATION')=='1', 'Explicit installed-Spine MCP integration only')
class InstalledCases(ConsumerCases):
    # Use only dedicated integration methods; inherited unit cases also keep compatibility honest.
    def test_frozen_native_search_reuses_verified_facts_without_reextracting(self):
        from contextlib import ExitStack
        from snapshot_runtime import bind_snapshot
        from orchestrator import pkg
        from orchestrator.pkg import persistence, doc_link
        from orchestrator.plugin.server import search_graph
        with tempfile.TemporaryDirectory(prefix='synqo-native-view-') as directory:
            private = Path(directory); root = private / 'sources'; root.mkdir()
            for source_id, source in self.snapshot.sources.items():
                target = root / source['path']; target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(self.snapshot.source_text[source_id])
            (private / 'native-facts.json').write_bytes(self.snapshot.native_raw)
            with ExitStack() as stack:
                for owner, name in [(pkg, 'load_or_extract'), (persistence, 'load_or_extract'),
                                    (pkg, 'link_docs'), (doc_link, 'link_docs')]:
                    stack.enter_context(patch.object(owner, name))
                stack.enter_context(patch.object(pkg.RepoCodeExtractor, 'extract', side_effect=AssertionError('must use frozen graph')))
                stack.enter_context(patch.dict(os.environ, SYNQO_SPINE_SNAPSHOT_ROOT=str(root),
                                              SYNQO_SPINE_SNAPSHOT_SHA256=sha(self.snapshot.native_raw)))
                bind_snapshot(SpineBackend())
                found = search_graph(str(root), 'persist', limit=4)
                self.assertIsNone(found['model'])
                self.assertIn('py:billing.persist', [n['id'] for n in found['symbols']])
                self.assertTrue(found['docs'])
                with self.assertRaises(KnowledgeError):
                    pkg.load_or_extract(private / 'different-root')
                os.environ['SYNQO_SPINE_SNAPSHOT_SHA256'] = '0' * 64
                with self.assertRaises(KnowledgeError) as caught:
                    bind_snapshot(SpineBackend())
                self.assertEqual(caught.exception.code, 'SNAPSHOT_MISMATCH')

    def test_actual_mcp_search_docs_context_and_replay(self):
        adapter = Adapter(self.h.registry, SpineBackend())
        request = self.request(context=['docs_for','explain_symbol','blast_radius'])
        first = adapter.dispatch(request)
        second = adapter.dispatch(request)
        self.assertEqual(first['pack'], second['pack'])
        ids = [i['nativeEntityId'] for i in first['pack']['items']]
        self.assertIn('py:billing.persist', ids)
        self.assertLessEqual(ids.index('py:billing.persist'), 7)
        self.assertIn('doc:GUIDE.md#writing-records', ids)
        self.assertEqual(first['diagnostics']['toolCalls'], 4)
        self.assertEqual(first['modelsCalled'], 0)
        native_search = json.loads(first['diagnostics']['nativeResultsJson'])[0]['result']['symbols']
        self.assertEqual([i for i in ids if i in {h['id'] for h in native_search}],
                         [h['id'] for h in native_search if h['id'] in ids])
        if os.environ.get('SYNQO_KNOWLEDGE_ARTIFACT_DIR'):
            out=Path(os.environ['SYNQO_KNOWLEDGE_ARTIFACT_DIR']);out.mkdir(parents=True,exist_ok=True)
            (out/'fixture-mcp-retrieval.json').write_bytes(canonical(first))

    def test_actual_unbound_document_query_reports_limited_profile(self):
        adapter = Adapter(self.h.registry, SpineBackend())
        result = adapter.dispatch(self.request(query='zephyr handoff'))
        self.assertFalse(result['pack']['eligibleAsContext'])
        self.assertFalse(result['pack']['coverage']['independentDocuments'])
        self.assertIsNone(result['pack']['counts']['total'])

    def test_actual_remaining_read_only_context_tools(self):
        adapter = Adapter(self.h.registry, SpineBackend())
        for tools in [['regression_gaps', 'map_repo', 'file_insights'], ['read_memory_bank']]:
            result = adapter.dispatch(self.request(context=tools))
            self.assertEqual(result['diagnostics']['toolCalls'], 1+len(tools))
            self.assertEqual(result['diagnostics']['guard']['blockedAttempts'], [])

    def test_sigterm_cancels_owned_transport_and_its_child(self):
        bin_dir = self.h.root / 'bin'; bin_dir.mkdir()
        beat = self.h.root / 'heartbeat'; pid = self.h.root / 'transport-pid'
        fake = bin_dir / 'node'
        fake.write_text('#!'+sys.executable+'\nimport os,time\nfrom pathlib import Path\n'
                        +f'Path({str(pid)!r}).write_text(str(os.getpid()))\n'
                        +'if os.fork()==0:\n'
                        +f' while True:\n  Path({str(beat)!r}).write_text(str(time.monotonic_ns()))\n  time.sleep(.02)\n'
                        +'time.sleep(60)\n')
        fake.chmod(0o700)
        env = {**os.environ, 'PATH':str(bin_dir)+os.pathsep+os.environ.get('PATH','')}
        process = subprocess.Popen([sys.executable,'-I','-B',str(REPO/'scripts/knowledge/main.py'),
                                    'serve','--registry',str(self.h.registry)], env=env,
                                   stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                                   start_new_session=True)
        try:
            process.stdin.write(canonical(self.request())+b'\n'); process.stdin.flush()
            deadline=time.monotonic()+5
            while not beat.exists() and time.monotonic()<deadline:
                time.sleep(.02)
            self.assertTrue(beat.exists(), 'Synthetic transport did not start')
            process.send_signal(signal.SIGTERM)
            self.assertEqual(process.wait(timeout=2),130)
            before=beat.read_bytes(); time.sleep(.1)
            self.assertEqual(before,beat.read_bytes(), 'Transport descendant kept running after cancellation')
        finally:
            for group in [process.pid, int(pid.read_text()) if pid.exists() else None]:
                if group:
                    try: os.killpg(group,signal.SIGKILL)
                    except ProcessLookupError: pass
            process.communicate(timeout=2)


if __name__=='__main__': unittest.main()
