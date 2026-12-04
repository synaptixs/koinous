"""Offline U1 acceptance. Stdlib suite; actual pinned Spine cases are explicit opt-in."""
from copy import deepcopy
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / 'scripts/knowledge'))
from contract import KnowledgeError, MAX_RESPONSE, PIN, canonical, identity, parse, read_file, sha, validate
from snapshot import Snapshot
from worker import Adapter, handle, serve
from build import source_selection
from backend import SpineBackend

FIXTURE = REPO / 'tests/fixtures/ukg'


class FixtureBackend:
    identity = PIN['backend']
    python_version = '3.12.7'
    extractor_fingerprint = json.loads((FIXTURE / 'manifest.json').read_text())['indexes']['extractorFingerprint']

    @staticmethod
    def decode_facts(raw):
        def provenance(value):
            return SimpleNamespace(**value) if value else None
        nodes = [SimpleNamespace(**{**n, 'kind': SimpleNamespace(value=n['kind']), 'provenance': provenance(n['provenance'])}) for n in raw['nodes']]
        edges = [SimpleNamespace(**{**e, 'kind': SimpleNamespace(value=e['kind']), 'provenance': provenance(e['provenance'])}) for e in raw['edges']]
        return SimpleNamespace(nodes=nodes, edges=edges)


class SnapshotCases(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='synqo-ukg-test-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.bundle = self.root / 'snapshot'
        shutil.copytree(FIXTURE / 'source', self.bundle / 'sources/repo')
        shutil.copytree(FIXTURE / 'artifacts', self.bundle / 'artifacts')
        self.manifest = json.loads((FIXTURE / 'manifest.json').read_text())
        # Preserve frozen U0 messages; adapt only this active-runtime test copy.
        self.manifest['backend'] = deepcopy(PIN['backend'])
        for source in self.manifest['sources']:
            source['rootId'] = 'repo'
        self.manifest['indexes']['sourceSetSha256'] = identity(self.manifest['sources'])
        self.pack = json.loads((FIXTURE / 'messages/retrieve-response.json').read_text())['result']['pack']
        self.pack['backend'] = deepcopy(PIN['backend'])
        self.reseal_manifest()
        self.reseal_pack()
        self.registry = self.root / 'registry.json'
        self.register()

    def reseal_manifest(self):
        self.hash = identity(self.manifest)
        self.scope = {'contractVersion': '2.0.0', 'projectId': self.manifest['projectId'],
                      'snapshotId': 'ukg:' + self.hash, 'manifestSha256': self.hash,
                      'scopeHash': self.manifest['scopeHash']}
        (self.bundle / 'manifest.json').write_bytes(canonical(self.manifest))

    def reseal_pack(self):
        self.pack.update(self.scope)
        self.pack['packSha256'] = identity({k: v for k, v in self.pack.items() if k != 'packSha256'})
        (self.bundle / 'pack.json').write_bytes(canonical(self.pack))

    def register(self):
        self.entry = {k: v for k, v in self.scope.items() if k != 'contractVersion'}
        self.entry.update(directory=str(self.bundle), packs=[{'handle': 'pack.json', 'sha256': sha((self.bundle / 'pack.json').read_bytes())}])
        self.registry.write_bytes(canonical({'version': 1, 'snapshots': [self.entry]}))

    def snapshot(self):
        return Snapshot(self.bundle, self.scope, FixtureBackend())

    def request(self, method, **extra):
        params = {'contractVersion': '2.0.0'} if method == 'describe' else dict(self.scope)
        params.update(extra)
        return {'jsonrpc': '2.0', 'id': 'request_1', 'method': 'knowledge.' + method, 'params': params}

    def rejected(self, code, call):
        with self.assertRaises(KnowledgeError) as result:
            call()
        self.assertEqual(result.exception.code, code)

    def test_frozen_messages_validate_against_schema(self):
        definitions = {'describe-request': 'DescribeRequest', 'describe-response-target-fixture': 'DescribeResponse',
                       'snapshot-request': 'SnapshotRequest', 'snapshot-response': 'SnapshotResponse',
                       'retrieve-request': 'RetrieveRequest', 'retrieve-response': 'RetrieveResponse',
                       'resolve-request': 'ResolveRequest', 'resolve-response': 'ResolveResponse', 'error-response': 'ErrorResponse'}
        for name, definition in definitions.items():
            with self.subTest(name=name):
                validate(json.loads((FIXTURE / ('messages/' + name + '.json')).read_text()), definition)

    def test_snapshot_retains_native_tests_and_independent_docs(self):
        snapshot = self.snapshot()
        self.assertTrue(any(n.test for n in snapshot.nodes.values()))
        self.assertTrue(any(n.kind.value == 'Doc' for n in snapshot.nodes.values()))
        snapshot.validate_pack(self.pack)
        self.assertEqual(snapshot.result()['manifestSha256'], self.hash)

    def test_excerpts_cannot_claim_a_different_section_or_unknown_symbol_span(self):
        snapshot = self.snapshot()
        guide = snapshot.sources['src_guide']
        lines = snapshot.source_text['src_guide'].splitlines(keepends=True)
        writing = next(n for n in snapshot.nodes.values() if n.id == 'doc:GUIDE.md#writing-records')
        recovery = next(n for n in snapshot.nodes.values() if n.id == 'doc:GUIDE.md#recovery')
        start, end = writing.provenance.line, recovery.provenance.line - 1
        item = {'evidenceId': 'guide_writing', 'nativeEntityId': writing.id, 'sourceId': 'src_guide',
                'entityKind': 'document', 'locator': {'kind': 'section', 'startLine': start,
                'endLine': end, 'anchor': 'writing-records'}, 'text': ''.join(lines[start - 1:end]),
                'textSha256': sha(''.join(lines[start - 1:end]).encode()), 'sourceContentSha256': guide['contentSha256']}
        snapshot.validate_item(item)
        # Exact source text/hash is insufficient when it belongs to another section.
        item['locator'].update(startLine=recovery.provenance.line, endLine=len(lines))
        item['text'] = ''.join(lines[recovery.provenance.line - 1:])
        item['textSha256'] = sha(item['text'].encode())
        self.rejected('INVALID_PROVENANCE', lambda: snapshot.validate_item(item))
        code = deepcopy(self.pack['items'][0])
        node = snapshot.nodes[code['nativeEntityId']]
        snapshot.nodes[node.id] = SimpleNamespace(**{**vars(node), 'provenance': SimpleNamespace(file='billing.py', line=1, end_line=None)})
        self.rejected('INVALID_PROVENANCE', lambda: snapshot.validate_item(code))
        code['text'] = code['text'].splitlines(keepends=True)[0]
        code['locator']['endLine'] = 1
        code['textSha256'] = sha(code['text'].encode())
        snapshot.validate_item(code)

    def test_malformed_registry_and_native_root_fail_with_typed_errors(self):
        for value in [[], {}, True]:
            entry = {**self.entry, 'snapshotId': value}
            self.registry.write_bytes(canonical({'version': 1, 'snapshots': [entry]}))
            self.rejected('INVALID_REQUEST', lambda: Adapter(self.registry, FixtureBackend()))
        self.registry.write_bytes(canonical({'version': True, 'snapshots': [self.entry]}))
        self.rejected('SCOPE_DENIED', lambda: Adapter(self.registry, FixtureBackend()))
        raw = canonical([])
        (self.bundle / 'artifacts/native-facts.json').write_bytes(raw)
        self.manifest['graph']['artifact'].update(bytes=len(raw), sha256=sha(raw))
        self.manifest['indexes']['graphSha256'] = sha(raw)
        self.reseal_manifest()
        self.rejected('INVALID_PROVENANCE', self.snapshot)

    def test_detached_results_and_memory_replay_ignore_live_mutation(self):
        adapter = Adapter(self.registry, FixtureBackend())
        first = adapter.dispatch(self.request('snapshot'))
        first['manifest']['repository']['commitSha'] = '0' * 40
        self.assertNotEqual(first, adapter.dispatch(self.request('snapshot')))
        (self.bundle / 'sources/repo/billing.py').write_text('changed working bytes')
        response = adapter.dispatch(self.request('resolve', packSha256=self.pack['packSha256'], evidenceIds=['ev_persist']))
        self.assertEqual(response['items'], self.pack['items'])
        response['items'][0]['text'] = 'caller mutation'
        self.assertEqual(adapter.dispatch(self.request('resolve', packSha256=self.pack['packSha256'], evidenceIds=['ev_persist']))['items'], self.pack['items'])
        self.rejected('STALE_SOURCE', lambda: Adapter(self.registry, FixtureBackend()))

    def test_actual_capability_handshake_does_not_promise_u2(self):
        adapter = Adapter(self.registry, FixtureBackend())
        response = handle(adapter, canonical(self.request('describe')))
        validate(response, 'DescribeResponse')
        self.assertFalse(response['result']['capabilities']['independentDocuments'])
        self.assertFalse(response['result']['capabilities']['boundedTraversal'])
        self.assertTrue(response['result']['capabilities']['scopedSnapshot'])
        self.assertEqual(response['result']['modelPolicy'], 'none')

    def test_both_code_only_and_document_scope_refuse_without_native_search(self):
        adapter = Adapter(self.registry, FixtureBackend())
        for ids in [['src_billing'], ['src_billing', 'src_guide']]:
            request = self.request('retrieve', sourceIds=ids, query='ledger', purpose='enhancement', semantic='none', limits=PIN['defaultLimits'])
            response = handle(adapter, canonical(request))
            self.assertEqual(response['error']['data']['code'], 'UNSUPPORTED_CAPABILITY')
            self.assertEqual(response['error']['data']['modelsCalled'], 0)
            validate(response, 'ErrorResponse')

    def test_unregistered_project_snapshot_source_and_pack_refused(self):
        adapter = Adapter(self.registry, FixtureBackend())
        mutations = [('projectId', 'another', 'SCOPE_DENIED'), ('snapshotId', 'ukg:' + '0' * 64, 'SCOPE_DENIED'),
                     ('scopeHash', '0' * 64, 'SCOPE_DENIED'), ('manifestSha256', '0' * 64, 'SNAPSHOT_MISMATCH')]
        for field, value, code in mutations:
            request = self.request('snapshot'); request['params'][field] = value
            self.assertEqual(handle(adapter, canonical(request))['error']['data']['code'], code)
        for pack, ids, code in [('0' * 64, ['ev_persist'], 'SNAPSHOT_MISMATCH'), (self.pack['packSha256'], ['unknown'], 'SCOPE_DENIED')]:
            response = handle(adapter, canonical(self.request('resolve', packSha256=pack, evidenceIds=ids)))
            self.assertEqual(response['error']['data']['code'], code)

    def test_source_path_escape_and_symlink_refused(self):
        source = self.manifest['sources'][0]
        for path in ['../outside', '/etc/passwd', 'C:/secret', 'foo\\bar', 'a//b']:
            with self.subTest(path=path):
                changed = deepcopy(self.manifest); changed['sources'][0]['path'] = path
                (self.bundle / 'manifest.json').write_bytes(canonical(changed))
                self.rejected('INVALID_REQUEST' if path not in ['C:/secret'] else 'SCOPE_DENIED', lambda: Snapshot(self.bundle, {**self.scope, 'manifestSha256': identity(changed), 'snapshotId': 'ukg:' + identity(changed)}, FixtureBackend()))
        self.reseal_manifest()
        path = self.bundle / 'sources/repo' / source['path']
        path.unlink(); path.symlink_to(self.root / 'outside')
        self.rejected('SCOPE_DENIED', self.snapshot)

    def test_changed_source_graph_excerpts_and_manifest_are_rejected(self):
        source = self.bundle / 'sources/repo/billing.py'
        original = source.read_bytes(); source.write_bytes(original + b'# changed\n')
        self.rejected('STALE_SOURCE', self.snapshot); source.write_bytes(original)
        for path in [self.bundle / 'artifacts/native-facts.json', self.bundle / 'artifacts/excerpts.json']:
            original = path.read_bytes(); path.write_bytes(original + b' ')
            self.rejected('SNAPSHOT_MISMATCH', self.snapshot); path.write_bytes(original)
        self.manifest['scopeHash'] = '0' * 64
        (self.bundle / 'manifest.json').write_bytes(canonical(self.manifest))
        self.rejected('SNAPSHOT_MISMATCH', self.snapshot)

    def test_duplicate_sources_wrong_revisions_roots_and_backend_refused(self):
        for name, change, code in [
            ('duplicate', lambda m: m['sources'].append(m['sources'][0]), 'SCOPE_DENIED'),
            ('revision', lambda m: m['sources'][0]['revision'].update(id='0' * 40), 'STALE_SOURCE'),
            ('root', lambda m: m['sources'][0].update(rootId='private'), 'SCOPE_DENIED'),
            ('version', lambda m: m['backend'].update(version='3.74.2'), 'VERSION_MISMATCH'),
            ('fingerprint', lambda m: m['backend'].update(knowledgeFingerprint='0' * 64), 'BUILD_MISMATCH')]:
            with self.subTest(name=name):
                original = deepcopy(self.manifest); change(self.manifest); self.reseal_manifest()
                self.rejected(code, self.snapshot); self.manifest = original; self.reseal_manifest()

    def test_pack_tampering_fabricated_paths_unknown_totals_and_coverage_refused(self):
        snapshot = self.snapshot()
        cases = [('text', lambda p: p['items'][0].update(text='invented'), 'INVALID_PROVENANCE'),
                 ('edge', lambda p: p['paths'][0]['hops'][0].update(edgeKind='CAUSES'), 'INVALID_PROVENANCE'),
                 ('disconnected', lambda p: p['paths'][0].update(startEntityId='other'), 'INVALID_PROVENANCE'),
                 ('total', lambda p: p['counts'].update(totalKnown=False), 'INVALID_PROVENANCE'),
                 ('coverage', lambda p: p['coverage'].update(sourcesComplete=False), 'INVALID_PROVENANCE'),
                 ('budget', lambda p: p['limits'].update(maxPromptChars=1), 'LIMIT_EXCEEDED')]
        for name, change, code in cases:
            with self.subTest(name=name):
                pack = deepcopy(self.pack); change(pack)
                pack['packSha256'] = identity({k: v for k, v in pack.items() if k != 'packSha256'})
                self.rejected(code, lambda: snapshot.validate_pack(pack))
        pack = deepcopy(self.pack); pack['counts'].update(totalKnown=False, total=None, truncated=None)
        pack['coverage']['expansionComplete'] = False; pack['readyForDiscussion'] = False
        pack['packSha256'] = identity({k: v for k, v in pack.items() if k != 'packSha256'})
        snapshot.validate_pack(pack)

    def test_malformed_protocol_unknown_methods_oversize_and_error_redaction(self):
        adapter = Adapter(self.registry, FixtureBackend())
        self.assertEqual(handle(adapter, b'{')['error']['code'], -32700)
        request = self.request('execute'); request['params']['path'] = '/private/secret'
        response = handle(adapter, canonical(request))
        self.assertEqual(response['error']['code'], -32601)
        self.assertNotIn('secret', canonical(response).decode())
        for version in ['1.0.0', '3.0.0']:
            response = handle(adapter, canonical(self.request('describe', contractVersion=version)))
            self.assertEqual(response['error']['data']['code'], 'UNSUPPORTED_CONTRACT')
        response = handle(adapter, canonical(self.request('describe', apiKey='sensitive')))
        self.assertNotIn('sensitive', canonical(response).decode())
        output = io.BytesIO(); serve(adapter, io.BytesIO(b'x' * (MAX_RESPONSE + 1)), output)
        self.assertEqual(parse(output.getvalue())['error']['data']['code'], 'LIMIT_EXCEEDED')

    def test_stdio_multiple_correlated_requests_do_not_write_snapshot(self):
        adapter = Adapter(self.registry, FixtureBackend())
        before = {str(p): p.read_bytes() for p in self.bundle.rglob('*') if p.is_file()}
        requests = [self.request('describe'), self.request('snapshot'), self.request('resolve', packSha256=self.pack['packSha256'], evidenceIds=['ev_persist'])]
        output = io.BytesIO(); serve(adapter, io.BytesIO(b'\n'.join(canonical(r) for r in requests) + b'\n'), output)
        self.assertEqual(len(output.getvalue().splitlines()), 3)
        self.assertTrue(all(parse(raw)['id'] == 'request_1' for raw in output.getvalue().splitlines()))
        self.assertEqual(before, {str(p): p.read_bytes() for p in self.bundle.rglob('*') if p.is_file()})

    def test_duplicate_json_and_noncanonical_numbers_refused(self):
        for raw in [b'{"x":1,"x":2}', b'{"x":NaN}', b'{"x":1.1}', b'{"x":"\\ud800"}']:
            self.rejected('INVALID_REQUEST', lambda: parse(raw))
        self.rejected('INVALID_REQUEST', lambda: canonical({'x': 9007199254740992}))

    def test_profile_pins_the_namespace_fix_and_refuses_old_live_backend(self):
        self.assertEqual(PIN['backend']['version'], '3.76.0')
        self.assertTrue({'pkg/extractor.py', 'pkg/python_reexport.py', 'pkg/python_receivers.py'} <= set(PIN['knowledgeModulesSha256']))
        from contract import check_backend
        old = json.loads((FIXTURE / 'manifest.json').read_text())['backend']
        self.rejected('VERSION_MISMATCH', lambda: check_backend(old))

    def test_runtime_version_and_module_pin_refuse_before_spine_import(self):
        with patch('importlib.metadata.version', return_value='3.30.0'):
            self.rejected('VERSION_MISMATCH', SpineBackend)
        with patch('importlib.metadata.version', return_value=PIN['backend']['version']), patch('importlib.util.find_spec', return_value=SimpleNamespace(origin=str(self.root / '__init__.py'))):
            self.rejected('BUILD_MISMATCH', SpineBackend)


class GitSourceCases(unittest.TestCase):
    def test_reads_only_approved_commit_and_rejects_symlink_and_non_docs(self):
        with tempfile.TemporaryDirectory(prefix='synqo-git-') as directory:
            repo = Path(directory); (repo / 'src').mkdir()
            (repo / 'src/main.py').write_text('def current():\n    return 1\n')
            (repo / 'GUIDE.md').write_text('# Guide\nCommitted documentation\n')
            (repo / 'src/Upper.PY').write_text('def unsupported_case():\n    return 1\n')
            (repo / 'escape.md').symlink_to('/etc/passwd')
            env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
            env.update(GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL='/dev/null')
            cmd = ['/usr/bin/git', '-C', directory, '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid']
            for args in [('init', '-q'), ('add', '.'), ('commit', '-qm', 'fixture')]:
                subprocess.run([*cmd, *args], env=env, check=True, capture_output=True)
            commit = subprocess.check_output([*cmd, 'rev-parse', 'HEAD'], env=env).decode().strip()
            (repo / 'src/main.py').write_text('dirty change')
            (repo / 'src/untracked.py').write_text('untracked secret')
            (repo / 'README.md').write_text('not selected')
            rows = source_selection(repo, commit, ['GUIDE.md'], None)
            self.assertEqual({r[0] for r in rows}, {'src/main.py', 'GUIDE.md'})
            self.assertIn(b'return 1', rows[1][2])
            with self.assertRaises(KnowledgeError) as uppercase:
                source_selection(repo, commit, ['GUIDE.md'], ['src/Upper.PY'])
            self.assertEqual(uppercase.exception.code, 'UNSUPPORTED_CAPABILITY')
            for docs, code in [(['escape.md'], 'SCOPE_DENIED'), (['missing.md'], 'STALE_SOURCE'), (['GUIDE.pdf'], 'STALE_SOURCE')]:
                with self.assertRaises(KnowledgeError) as caught:
                    source_selection(repo, commit, docs, None)
                self.assertEqual(caught.exception.code, code)

    def test_inspection_freezes_git_choices_and_code_only_scope_is_explicit(self):
        from build import inspect_repository
        with tempfile.TemporaryDirectory(prefix='synqo-inspect-') as directory:
            repo = Path(directory)
            for path, text in {'domain/policy.py': 'def quote_limit():\n    return 11\n',
                               'README.md': '# Policy\n', 'fixtures/hidden.py': 'fixture = 1\n',
                               '.hidden/private.py': 'private = 1\n'}.items():
                target = repo / path; target.parent.mkdir(parents=True, exist_ok=True); target.write_text(text)
            (repo / 'linked.py').symlink_to('domain/policy.py')
            env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
            env.update(GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL='/dev/null')
            cmd = ['/usr/bin/git', '-C', directory, '-c', 'core.hooksPath=/dev/null',
                   '-c', 'commit.gpgsign=false', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid']
            for args in [('init', '-q'), ('add', '.'), ('commit', '-qm', 'fixture')]:
                subprocess.run([*cmd, *args], env=env, check=True, capture_output=True)
            commit = subprocess.check_output([*cmd, 'rev-parse', 'HEAD'], env=env).decode().strip()
            (repo / 'untracked.py').write_text('not selected')
            (repo / 'domain/policy.py').write_text('dirty = 1')
            result = inspect_repository(repo)
            self.assertEqual(result['commitSha'], commit)
            self.assertEqual(result['codePaths'], ['domain/policy.py'])
            self.assertEqual(result['defaultCodePaths'], [])
            self.assertEqual(result['defaultDocumentPaths'], ['README.md'])
            self.assertFalse(result['truncated'])
            self.assertEqual(inspect_repository(repo, commit), result)
            rows = source_selection(repo, commit, [], ['domain/policy.py'])
            self.assertEqual(len(rows), 1)
            self.assertIn(b'return 11', rows[0][2])
            with self.assertRaises(KnowledgeError):
                inspect_repository(repo, '--anything')


class SpineKnowledgeImportCases(unittest.TestCase):
    def test_existing_pages_require_a_local_stamped_revision_and_do_not_follow_links(self):
        from spine_import import read_knowledge, import_knowledge
        from unittest.mock import patch
        with tempfile.TemporaryDirectory(prefix='synqo-bank-') as directory:
            repo = Path(directory) / 'repo'; repo.mkdir()
            (repo / 'src').mkdir(); (repo / 'src/main.py').write_text('def policy():\n    return 1\n')
            cmd = ['/usr/bin/git', '-C', str(repo), '-c', 'core.hooksPath=/dev/null',
                   '-c', 'commit.gpgsign=false', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid']
            env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
            env.update(GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL='/dev/null')
            for args in [('init', '-q'), ('add', '.'), ('commit', '-qm', 'source')]:
                subprocess.run([*cmd, *args], env=env, check=True, capture_output=True)
            commit = subprocess.check_output([*cmd, 'rev-parse', 'HEAD'], env=env).decode().strip()
            folder = repo / 'episteme'; folder.mkdir()
            marker = '<!-- generated by `orchestrator understand`; the PKG is source of truth -->\n'
            readme = marker + f'Generated from commit `{commit}` by **Spine 3.75.0**.\n`policy` is documented.\n'
            page = folder / 'README.md'; page.write_text(readme)
            imported = read_knowledge(folder)
            self.assertEqual(imported[1], commit)
            self.assertEqual(imported[4], {'spine-knowledge/README.md': readme.encode()})
            self.assertFalse(imported[5]['staleAgainstHead'])
            for bad in ['ordinary docs', marker, marker + 'Generated from commit `' + '0'*40 + '` by **Spine 3.75.0**.']:
                page.write_text(bad)
                with self.assertRaises(KnowledgeError):
                    read_knowledge(folder)
            page.write_text(readme)
            (folder / 'linked.md').symlink_to(repo / 'src/main.py')
            with self.assertRaises(KnowledgeError):
                read_knowledge(folder)
            (folder / 'linked.md').unlink()
            def changed(*_args, **_kwargs):
                (Path(directory) / 'output').mkdir()
                page.write_text(readme + 'changed during import\n')
                return {}
            with patch('spine_import.build_snapshot', side_effect=changed):
                with self.assertRaises(KnowledgeError) as caught:
                    import_knowledge(folder, Path(directory) / 'output', None)
            self.assertEqual(caught.exception.code, 'STALE_SOURCE')
            self.assertFalse((Path(directory) / 'output').exists())


@unittest.skipUnless(os.environ.get('SYNQO_KNOWLEDGE_INTEGRATION') == '1', 'Explicit installed-Spine integration only')
class RealSpineCases(unittest.TestCase):
    def test_real_pinned_spine_build_load_replay_and_reproducibility(self):
        from build import build_snapshot
        backend = SpineBackend()
        commit = '4efe3fd65dd574df5be8261e404c2f690f33a277'
        with tempfile.TemporaryDirectory(prefix='synqo-real-ukg-') as directory:
            root = Path(directory)
            one = build_snapshot(REPO, commit, root / 'one', 'synqo', 'synqo', backend)
            two = build_snapshot(REPO, commit, root / 'two', 'synqo', 'synqo', backend)
            self.assertEqual((root / 'one').stat().st_mode & 0o777, 0o700)
            self.assertEqual(one['manifestSha256'], two['manifestSha256'])
            self.assertEqual(one['report'], two['report'])
            self.assertEqual(one['report']['documentSources'], 5)
            snapshot = Snapshot(root / 'one', one, backend)
            self.assertTrue(any(n.kind.value == 'Doc' and n.id.startswith('doc:README.md') for n in snapshot.nodes.values()))
            self.assertTrue(any(n.kind.value == 'Function' for n in snapshot.nodes.values()))
            self.assertFalse(any('tests/fixtures' in n.provenance.file for n in snapshot.nodes.values() if n.provenance))
            self.assertTrue(all(s['revision']['id'] == commit for s in snapshot.sources.values() if s['kind'] == 'code'))
            with self.assertRaises(KnowledgeError):
                build_snapshot(REPO, commit, root / 'one', 'synqo', 'synqo', backend)
            # Independent existing TypeScript hash must agree on the actual snapshot.
            manifest = snapshot.result()['manifest']
            hashed = subprocess.run(['node', '--experimental-strip-types', '--input-type=module', '-e',
                "import {canonicalJSON,sha256} from './src/published-pkg.ts';let raw='';for await(const c of process.stdin)raw+=c;process.stdout.write(sha256(canonicalJSON(JSON.parse(raw))));"],
                cwd=REPO, input=canonical(manifest), capture_output=True, timeout=10)
            self.assertEqual(hashed.returncode, 0)
            self.assertEqual(hashed.stdout.decode(), one['manifestSha256'])
            # A manually constructed partial replay fixture is NOT a search result.
            item = next(i for i in snapshot.items.values() if i['entityKind'] == 'document' and len(i['text']) < 1000)
            scope = snapshot.scope
            pack = {**scope, 'selectedSourceIds': [item['sourceId']], 'query': 'offline replay fixture; not retrieval',
                    'purpose': 'enhancement', 'backend': backend.identity,
                    'ranking': {'legsUsed': ['content'], 'semantic': 'none', 'config': manifest['indexes']['rankingConfig']},
                    'items': [item], 'paths': [], 'coverage': {'sourcesComplete': True, 'expansionComplete': False,
                    'missingSourceIds': [], 'unsupportedLanguages': [], 'unresolvedCalls': None, 'unresolvedNote': 'not tracked'},
                    'limits': PIN['defaultLimits'], 'counts': {'visited': 1, 'returned': 1, 'totalKnown': False,
                    'total': None, 'truncated': None, 'limitReached': False}, 'readyForDiscussion': False}
            pack['packSha256'] = identity(pack)
            pack_raw = canonical(pack); (root / 'one/replay-fixture.json').write_bytes(pack_raw)
            registry = root / 'registry.json'
            entry = {k: v for k, v in one.items() if k != 'report'}
            entry['packs'] = [{'handle': 'replay-fixture.json', 'sha256': sha(pack_raw)}]
            registry.write_bytes(canonical({'version': 1, 'snapshots': [entry]}))
            requests = [
                {'jsonrpc': '2.0', 'id': 'd1', 'method': 'knowledge.describe', 'params': {'contractVersion': '2.0.0'}},
                {'jsonrpc': '2.0', 'id': 's1', 'method': 'knowledge.snapshot', 'params': scope},
                {'jsonrpc': '2.0', 'id': 'r1', 'method': 'knowledge.resolve', 'params': {**scope, 'packSha256': pack['packSha256'], 'evidenceIds': [item['evidenceId']]}},
                {'jsonrpc': '2.0', 'id': 'q1', 'method': 'knowledge.retrieve', 'params': {**scope, 'sourceIds': [item['sourceId']], 'query': 'help', 'purpose': 'enhancement', 'semantic': 'none', 'limits': PIN['defaultLimits']}}]
            process = subprocess.run([sys.executable, '-I', '-B', str(REPO / 'scripts/knowledge/main.py'), 'serve', '--registry', str(registry)], input=b'\n'.join(canonical(r) for r in requests) + b'\n', capture_output=True, timeout=20)
            self.assertEqual(process.returncode, 0, process.stderr.decode())
            replies = [parse(line) for line in process.stdout.splitlines()]
            self.assertEqual(len(replies), 4)
            for reply, definition in zip(replies, ['DescribeResponse', 'SnapshotResponse', 'ResolveResponse', 'ErrorResponse']):
                validate(reply, definition)
            self.assertEqual(replies[2]['result']['items'], [item])
            self.assertEqual(replies[3]['error']['data']['code'], 'UNSUPPORTED_CAPABILITY')
            # The reader already accepts case-insensitive Markdown suffixes.
            import build as builder
            rows = [('billing.py', 'code', (FIXTURE / 'source/billing.py').read_bytes()),
                    ('GUIDE.MD', 'document', (FIXTURE / 'source/GUIDE.md').read_bytes())]
            with patch.object(builder, 'source_selection', return_value=rows):
                mixed = build_snapshot(REPO, commit, root / 'mixed', 'synqo', 'synqo', backend)
            loaded = Snapshot(root / 'mixed', mixed, backend)
            self.assertEqual(next(s for s in loaded.sources.values() if s['path'] == 'GUIDE.MD')['format'], 'markdown')
            self.assertTrue(any(i['locator']['kind'] == 'section' for i in loaded.items.values() if i['sourceId'] == next(s['sourceId'] for s in loaded.sources.values() if s['path'] == 'GUIDE.MD')))



if __name__ == '__main__':
    unittest.main()
