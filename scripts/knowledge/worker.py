"""Local read-only JSON-RPC adapter; no extraction or provider calls in this process."""
from __future__ import annotations

from copy import deepcopy
from pathlib import Path
import sys
import time

from contract import (KnowledgeError, MAX_RESPONSE, MAX_MANIFEST, PIN, canonical, identity, parse,
                      read_file, require, sha, validate)
from snapshot import Snapshot
import full_evidence

METHODS = {'knowledge.describe': 'DescribeRequest', 'knowledge.snapshot': 'SnapshotRequest',
           'knowledge.retrieve': 'RetrieveRequest', 'knowledge.resolve': 'ResolveRequest'}


class Adapter:
    def __init__(self, registry_path: Path, backend):
        self.backend = backend
        raw = read_file(registry_path.parent.resolve(), registry_path.name, 128 * 1024)
        registry = parse(raw)
        require(isinstance(registry, dict) and set(registry) == {'version', 'snapshots'}
                and type(registry['version']) is int and registry['version'] == 1 and isinstance(registry['snapshots'], list)
                and 1 <= len(registry['snapshots']) <= 8, 'SCOPE_DENIED')
        self.snapshots, self.packs = {}, {}
        for entry in registry['snapshots']:
            require(isinstance(entry, dict) and set(entry) == {'projectId', 'snapshotId', 'manifestSha256',
                                                             'scopeHash', 'directory', 'packs'}, 'SCOPE_DENIED')
            require(isinstance(entry['directory'], str) and Path(entry['directory']).is_absolute(), 'SCOPE_DENIED')
            validate({'contractVersion': '2.0.0', **{k: entry[k] for k in
                     ('projectId', 'snapshotId', 'manifestSha256', 'scopeHash')}}, 'Scope')
            require(entry['snapshotId'] not in self.snapshots, 'SCOPE_DENIED')
            snapshot = Snapshot(Path(entry['directory']), entry, backend)
            self.snapshots[entry['snapshotId']] = snapshot
            require(isinstance(entry['packs'], list) and len(entry['packs']) <= 32, 'SCOPE_DENIED')
            for artifact in entry['packs']:
                require(isinstance(artifact, dict) and set(artifact) == {'handle', 'sha256'}, 'SCOPE_DENIED')
                raw_pack = read_file(snapshot.directory, artifact['handle'], full_evidence.MAX_RESPONSE)
                require(sha(raw_pack) == artifact['sha256'], 'SNAPSHOT_MISMATCH')
                pack = parse(raw_pack)
                require(len(raw_pack) <= (full_evidence.MAX_RESPONSE if full_evidence.enabled(pack) else MAX_RESPONSE), 'LIMIT_EXCEEDED')
                if pack.get('contractVersion') in {'2.1.0', full_evidence.VERSION, full_evidence.ALL_VERSION, full_evidence.SEMANTIC_VERSION}:
                    from consumer import validate_pack
                    validate_pack(snapshot, pack)
                else:
                    snapshot.validate_pack(pack)
                key = (entry['snapshotId'], pack['packSha256'])
                require(key not in self.packs, 'SCOPE_DENIED')
                self.packs[key] = pack

    def describe(self):
        return {'contractVersion': '2.0.0', 'kind': 'capabilities', 'backend': dict(self.backend.identity),
                'adapter': {'name': 'synqo-spine-adapter', 'version': '0.1.0'}, 'readOnly': True,
                'modelPolicy': 'none', 'pythonVersion': self.backend.python_version,
                'capabilities': {'codeSearch': True, 'associatedDocuments': True,
                                 'independentDocuments': False, 'boundedTraversal': False,
                                 'scopedSnapshot': True, 'exactProvenance': True},
                'hardLimits': {'maxTopK': 20, 'maxHops': 2, 'maxVisited': 100,
                               'deadlineMs': 10000, 'maxPromptChars': 18000}}

    def dispatch(self, request):
        require(isinstance(request, dict))
        params = request.get('params', {})
        require(isinstance(params, dict))
        if params.get('contractVersion') in {'2.1.0', full_evidence.VERSION, full_evidence.ALL_VERSION, full_evidence.SEMANTIC_VERSION}:
            from consumer import dispatch
            return dispatch(self, request)
        require(params.get('contractVersion') == '2.0.0', 'UNSUPPORTED_CONTRACT')
        require(params.get('semantic', 'none') == 'none', 'UNSUPPORTED_CAPABILITY')
        method = request.get('method')
        require(method in METHODS)
        validate(request, METHODS[method])
        if method == 'knowledge.describe':
            return self.describe()
        snapshot = self.snapshots.get(params['snapshotId'])
        require(snapshot is not None, 'SCOPE_DENIED')
        snapshot.check_scope(params)
        if method == 'knowledge.snapshot':
            return snapshot.result()
        if method == 'knowledge.retrieve':
            require(set(params['sourceIds']) <= set(snapshot.sources), 'SCOPE_DENIED')
            # Native3.74.1 lacks required bounded traversal and independent doc hits.
            # No ranker invocation is permitted until the missing U2 guarantees exist.
            raise KnowledgeError('UNSUPPORTED_CAPABILITY')
        pack = self.packs.get((params['snapshotId'], params['packSha256']))
        require(pack is not None, 'SNAPSHOT_MISMATCH')
        require(pack.get('contractVersion') == '2.0.0', 'UNSUPPORTED_CONTRACT')
        items = {i['evidenceId']: i for i in pack['items']}
        require(set(params['evidenceIds']) <= set(items), 'SCOPE_DENIED')
        return {**snapshot.scope, 'kind': 'resolved', 'packSha256': params['packSha256'],
                'items': [deepcopy(items[e]) for e in params['evidenceIds']]}


def domain_error(request_id, code, version='2.0.0'):
    return {'jsonrpc': '2.0', 'id': request_id, 'error': {'code': -32000,
            'message': 'Knowledge request refused: ' + code,
            'data': {'contractVersion': version, 'code': code, 'retriable': False, 'modelsCalled': 0}}}


def handle(adapter, raw):
    request_id = None
    version = '2.0.0'
    try:
        request = parse(raw)
    except (KnowledgeError, RecursionError):
        return {'jsonrpc': '2.0', 'id': None, 'error': {'code': -32700, 'message': 'Invalid JSON'}}
    try:
        require(isinstance(request, dict) and request.get('jsonrpc') == '2.0')
        if isinstance(request.get('params'), dict) and request['params'].get('contractVersion') in {'2.1.0', full_evidence.VERSION, full_evidence.ALL_VERSION, full_evidence.SEMANTIC_VERSION}:
            version = request['params']['contractVersion']
        request_id = request.get('id')
        require(isinstance(request_id, str) and bool(request_id) and len(request_id) <= 80
                and all(c.isascii() and (c.isalnum() or c in '_-') for c in request_id))
        if request.get('method') not in METHODS:
            return {'jsonrpc': '2.0', 'id': request_id, 'error': {'code': -32601, 'message': 'Method not found'}}
        started = time.monotonic()
        result = adapter.dispatch(request)
        require(time.monotonic() - started <= 10, 'TIMEOUT')
        response = {'jsonrpc': '2.0', 'id': request_id, 'result': result}
        limit = MAX_MANIFEST + 4096 if request.get('method') == 'knowledge.snapshot' else full_evidence.MAX_RESPONSE if full_evidence.enabled(request.get('params', {})) else MAX_RESPONSE
        require(len(canonical(response)) <= limit, 'LIMIT_EXCEEDED')
        return response
    except KnowledgeError as exc:
        # Invalid IDs must not be reflected (may contain source text or secrets).
        safe_id = request_id if isinstance(request_id, str) and len(request_id) <= 80 and request_id.isascii() and all(c.isalnum() or c in '_-' for c in request_id) else None
        return domain_error(safe_id, exc.code, version)
    except Exception:
        return domain_error(None, 'INVALID_REQUEST', version)


def serve(adapter, input_stream=None, output_stream=None):
    source = input_stream if input_stream is not None else sys.stdin.buffer
    target = output_stream if output_stream is not None else sys.stdout.buffer
    while True:
        raw = source.readline(MAX_RESPONSE + 1)
        if not raw:
            return
        if len(raw) > MAX_RESPONSE:
            target.write(canonical(domain_error(None, 'LIMIT_EXCEEDED')) + b'\n')
            target.flush()
            return
        target.write(canonical(handle(adapter, raw)) + b'\n')
        target.flush()
