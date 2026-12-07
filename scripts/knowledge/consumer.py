"""Synqo's opt-in Spine hybrid consumer: transport, exact evidence, budgets; no ranker.

Native search is code + associated docs. Outer request limits do not limit internal
Spine graph traversal. Frozen2.0 behavior and source identities remain unchanged.
"""
from __future__ import annotations

from copy import deepcopy
import importlib.util
import json
import os
from pathlib import Path
import selectors
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import full_evidence

from contract import (KnowledgeError, MAX_RESPONSE, PIN, SCHEMA, canonical, check_backend,
                      identity, require, sha, validate)

VERSION = '2.1.0'
PROFILE = 'spine-hybrid-v1'
HERE = Path(__file__).resolve().parent
SPEC = json.loads((HERE.parents[1] / 'knowledge/consumer-contract.schema.json').read_text())
CONSUMER_SCHEMA = {'$defs': {**SCHEMA['$defs'], **SPEC['$defs']}}
DEFAULT_LIMITS = {'topK': 8, 'deadlineMs': 10000, 'maxPromptChars': 18000, 'maxItems': 20}
TOOLS = ('docs_for', 'explain_symbol', 'blast_radius', 'regression_gaps', 'map_repo', 'file_insights', 'read_memory_bank')


def scope(snapshot, full=False, all_results=False, semantic=False):
    return {**snapshot.scope, 'contractVersion': full_evidence.SEMANTIC_VERSION if semantic else full_evidence.ALL_VERSION if all_results else full_evidence.VERSION if full else VERSION,
            'profile': full_evidence.SEMANTIC_PROFILE if semantic else full_evidence.ALL_PROFILE if all_results else full_evidence.PROFILE if full else PROFILE}


def describe():
    node = shutil.which('node')
    mcp = importlib.util.find_spec('mcp') is not None
    sdk = HERE.parents[1] / 'node_modules/@modelcontextprotocol/sdk/package.json'
    supported_platform = os.name == 'posix'
    try:
        sdk_ready = json.loads(sdk.read_text())['version'] == '1.32.2'
    except (OSError, ValueError, KeyError):
        sdk_ready = False
    return {'contractVersion': VERSION, 'profile': PROFILE, 'kind': 'capabilities',
            'backend': dict(PIN['backend']), 'modelPolicy': 'none', 'readOnly': True,
            'available': bool(node and mcp and sdk_ready and supported_platform),
            'capabilities': {'codeSearch': True, 'associatedDocuments': True,
                             'independentDocuments': False, 'internalTraversalBounded': False,
                             'semantic': False, 'scopedSnapshot': True, 'exactProvenance': True},
            'limits': dict(DEFAULT_LIMITS), 'contextTools': list(TOOLS), 'maxToolCalls': 4,
            'missing': [n for n, ok in [('node', node), ('mcp', mcp), ('mcp-client-sdk', sdk_ready),
                                      ('posix-process-groups', supported_platform)] if not ok]}


def projection(pack):
    result = {k: pack[k] for k in ('snapshotId', 'packSha256', 'profile', 'items', 'origin',
                                 'coverage', 'counts', 'scopeHash', 'contextTools', 'relationships', 'relationshipCounts')}
    if full_evidence.semantic(pack):
        result.update(semantic=pack['semantic'], embedding=pack['embedding'])
    return result


def prompt_size(pack):
    return len(canonical(projection(pack)).decode().encode('utf-16-le')) // 2


def association(snapshot, doc_id, target):
    require(target in snapshot.nodes and doc_id in snapshot.nodes, 'INVALID_PROVENANCE')
    require(snapshot.nodes[doc_id].kind.value == 'Doc', 'INVALID_PROVENANCE')
    owners = {target}
    while True:
        parents = {e.src for e in snapshot.edges if e.kind.value == 'CONTAINS' and e.dst in owners}
        if parents <= owners:
            break
        owners.update(parents)
    require(any(e.src == doc_id and e.dst in owners and e.kind.value == 'MENTIONS'
                for e in snapshot.edges), 'INVALID_PROVENANCE')


def relationships(snapshot, items, full=False):
    """Project native facts between admitted excerpt entities; no traversal/reranking."""
    ids = {i['nativeEntityId'] for i in items}
    by_path = {s['path']: k for k, s in snapshot.sources.items()}
    located, unresolved = {}, 0
    for edge in snapshot.edges:
        if edge.src not in ids or edge.dst not in ids:
            continue
        prov = edge.provenance
        source_id = by_path.get(prov.file) if prov else None
        if not source_id:
            unresolved += 1
            continue
        lines = snapshot.source_text[source_id].splitlines()
        end = prov.end_line
        if not (1 <= prov.line <= len(lines) and (end is None or prov.line <= end <= len(lines))):
            unresolved += 1
            continue
        row = {'from': edge.src, 'to': edge.dst, 'kind': edge.kind.value,
               'sourceId': source_id, 'line': prov.line, 'endLine': end}
        located[canonical(row)] = row
    rows = [located[k] for k in sorted(located)]
    return rows if full else rows[:100], {'totalLocated': len(rows), 'unresolved': unresolved, 'truncated': False if full else len(rows)>100}


def validate_pack(snapshot, pack):
    full = full_evidence.enabled(pack)
    validate(pack, 'ConsumerPack', schema=full_evidence.schema(pack) if full else CONSUMER_SCHEMA)
    snapshot.check_scope(pack)
    check_backend(pack['backend'])
    require(pack['selectedSourceIds'] == sorted(snapshot.sources), 'SCOPE_DENIED')
    require(identity({k: v for k, v in pack.items() if k != 'packSha256'}) == pack['packSha256'], 'INVALID_PROVENANCE')
    ids = set()
    for item in pack['items']:
        expected = full_evidence.exact_item(snapshot, item['nativeEntityId']) if full else snapshot.items.get(item['evidenceId'])
        require(item == expected, 'INVALID_PROVENANCE')
        require(item['evidenceId'] not in ids, 'INVALID_PROVENANCE')
        ids.add(item['evidenceId'])
    require([v['evidenceId'] for v in pack['origin']] == [i['evidenceId'] for i in pack['items']], 'INVALID_PROVENANCE')
    primary = 'spine.hybrid.all' if full_evidence.all_results(pack) else 'search_graph'
    for item, origin in zip(pack['items'], pack['origin']):
        require(origin['tool'] in {primary, *pack['contextTools']}, 'INVALID_PROVENANCE')
        if origin['role'] in {'search', 'associated-document'}:
            require(origin['tool'] == primary, 'INVALID_PROVENANCE')
            require(item['entityKind'] == ('code' if origin['role'] == 'search' else 'document'), 'INVALID_PROVENANCE')
        if origin['role'] == 'associated-document':
            association(snapshot, item['nativeEntityId'], origin['relatedToNativeEntityId'])
        else:
            require(origin['relatedToNativeEntityId'] is None, 'INVALID_PROVENANCE')
    retained = {item['nativeEntityId'] for item in pack['items']}
    available = {item['nativeEntityId'] for item in snapshot.items.values()}
    omitted = set()
    for omission in pack['omitted']:
        nid = omission['nativeEntityId']
        require(nid in snapshot.nodes and nid not in retained and nid not in omitted, 'INVALID_PROVENANCE')
        node = snapshot.nodes[nid]
        require(node.provenance is not None and not node.external and not node.test, 'INVALID_PROVENANCE')
        exists = full_evidence.exact_item(snapshot, nid) is not None if full else nid in available
        require((omission['reason'] == 'unavailable-excerpt') == (not exists), 'INVALID_PROVENANCE')
        require(not full or omission['reason'] != 'pack-budget', 'INVALID_PROVENANCE')
        omitted.add(nid)
    require(pack['counts']['returned'] == len(ids) <= pack['limits']['maxItems'], 'LIMIT_EXCEEDED')
    if full:
        docs = pack['counts']['nativeDocuments']
        total = docs['total']
        require(total is None or total >= docs['returned'], 'INVALID_PROVENANCE')
        require(docs['truncated'] == (None if total is None else total > docs['returned']), 'INVALID_PROVENANCE')
    require(pack['counts']['nativeReturned'] <= pack['limits']['topK'], 'LIMIT_EXCEEDED')
    if full_evidence.all_results(pack):
        require(pack['counts']['total'] == pack['counts']['nativeReturned'] and pack['counts']['truncated'] is False and pack['counts']['limitReached'] is False, 'INVALID_PROVENANCE')
    require((pack['relationships'], pack['relationshipCounts']) == relationships(snapshot, pack['items'], full), 'INVALID_PROVENANCE')
    require(pack['eligibleAsContext'] == bool(ids), 'INVALID_PROVENANCE')
    require(pack['counts']['packLimited'] == any(x['reason'] == 'pack-budget' for x in pack['omitted']), 'INVALID_PROVENANCE')
    require(prompt_size(pack) <= pack['limits']['maxPromptChars'], 'LIMIT_EXCEEDED')


def run_spine(snapshot, params, deadline):
    """Private source view, actual Node MCP client, bounded output and owned process group."""
    require(describe()['available'], 'UNSUPPORTED_CAPABILITY')
    with tempfile.TemporaryDirectory(prefix='synqo-spine-consumer-') as directory:
        private = Path(directory)
        private.chmod(0o700)
        root = private / 'sources'
        root.mkdir(mode=0o700)
        (private / 'native-facts.json').write_bytes(snapshot.native_raw)
        for source_id, source in snapshot.sources.items():
            dest = root / source['path']
            dest.parent.mkdir(parents=True, exist_ok=True)
            # Source paths already confined by Snapshot. Only its validated buffers enter.
            dest.write_bytes(snapshot.source_text[source_id].encode('utf-8'))
            dest.chmod(0o400)
        payload = {'python': sys.executable, 'root': str(root), 'query': params['query'],
                   'nativeFactsSha256': sha(snapshot.native_raw),
                   'topK': params['limits']['topK'], 'context': params['context'],
                   'paths': [s['path'] for s in snapshot.sources.values()]}
        input_file = private / 'request.json'
        input_file.write_bytes(canonical(payload))
        require(time.monotonic() < deadline, 'TIMEOUT')
        process = subprocess.Popen([shutil.which('node'), '--experimental-strip-types',
                                    str(HERE / 'spine-client.ts'), str(input_file)],
                                   cwd=private, env={'PATH': os.environ.get('PATH', '/usr/bin:/bin')},
                                   stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                   stderr=subprocess.DEVNULL, start_new_session=True)
        raw = bytearray()
        try:
            with selectors.DefaultSelector() as select:
                select.register(process.stdout, selectors.EVENT_READ)
                while True:
                    remaining = deadline - time.monotonic()
                    require(remaining > 0, 'TIMEOUT')
                    events = select.select(remaining)
                    require(bool(events), 'TIMEOUT')
                    chunk = os.read(process.stdout.fileno(), 16384)
                    if not chunk:
                        break
                    raw.extend(chunk)
                    require(len(raw) <= MAX_RESPONSE, 'LIMIT_EXCEEDED')
            require(time.monotonic() < deadline, 'TIMEOUT')
            try:
                result = json.loads(raw)
            except (ValueError, UnicodeError) as exc:
                raise KnowledgeError('BACKEND_FAILURE') from exc
            require(isinstance(result, dict), 'BACKEND_FAILURE')
            if 'error' in result:
                code = result['error']
                raise KnowledgeError(code if code in {'TIMEOUT', 'LIMIT_EXCEEDED', 'UNSUPPORTED_CAPABILITY'} else 'BACKEND_FAILURE')
            require(process.wait(timeout=max(0.001, deadline - time.monotonic())) == 0, 'BACKEND_FAILURE')
            try:
                guard = json.loads((private / 'guard.json').read_text())
            except (OSError, ValueError) as exc:
                raise KnowledgeError('BACKEND_FAILURE') from exc
            require(guard == {'blockedAttempts': [], 'pinVerified': True, 'modelCallsAllowed': False}, 'UNSUPPORTED_CAPABILITY')
            result['guard'] = guard
            return result
        except subprocess.TimeoutExpired as exc:
            raise KnowledgeError('TIMEOUT') from exc
        finally:
            # This group belongs to this request, never the user's global MCP server.
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait()
            process.stdout.close()


def search(snapshot, params, *, runner=None):
    started = time.monotonic()
    full = full_evidence.enabled(params)
    all_results = full_evidence.all_results(params)
    semantic = full_evidence.semantic(params)
    primary = 'spine.hybrid.all' if all_results else 'search_graph'
    require(params['sourceIds'] == sorted(snapshot.sources), 'SCOPE_DENIED')
    deadline = started + params['limits']['deadlineMs'] / 1000
    native = (runner or run_spine)(snapshot, params, deadline)
    require(time.monotonic() < deadline, 'TIMEOUT')
    require(native.get('guard') == {'blockedAttempts': [], 'pinVerified': True, 'modelCallsAllowed': False}, 'UNSUPPORTED_CAPABILITY')
    calls = native.get('calls')
    require(isinstance(calls, list) and 1 <= len(calls) <= 4, 'BACKEND_FAILURE')
    require(all(isinstance(c, dict) and isinstance(c.get('result'), dict) for c in calls), 'BACKEND_FAILURE')
    require(calls[0].get('tool') == primary, 'BACKEND_FAILURE')
    result = calls[0].get('result', {})
    if semantic:
        from semantic_search import PIN as EMBEDDING
        require(result.get('model') == EMBEDDING['modelId'] and result.get('embedding') == EMBEDDING
                and result.get('legs_used') == ['name', 'content', 'meaning', 'graph'], 'UNSUPPORTED_CAPABILITY')
    else:
        require(result.get('model') is None and result.get('legs_used') == ['name', 'content', 'graph'], 'UNSUPPORTED_CAPABILITY')
    symbols, docs = result.get('symbols'), result.get('docs')
    require(isinstance(symbols, list) and len(symbols) <= params['limits']['topK'] and isinstance(docs, list)
            and (all_results or len(docs) <= 50) and type(result.get('truncated')) is bool, 'BACKEND_FAILURE')
    expected = [primary, *[name for name in params['context']
                                 if symbols or name in {'map_repo', 'read_memory_bank'}]]
    require([c.get('tool') for c in calls] == expected, 'BACKEND_FAILURE')
    by_native = {item['nativeEntityId']: item for item in snapshot.items.values()}
    candidates, seen = [], set()
    def admit(nid, tool, role, related=None):
        require(isinstance(nid, str) and nid in snapshot.nodes, 'INVALID_PROVENANCE')
        node = snapshot.nodes[nid]
        require(node.provenance is not None and not node.external and not node.test, 'SCOPE_DENIED')
        if nid not in seen:
            candidates.append((nid, tool, role, related))
            seen.add(nid)
    for hit in symbols:
        admit(hit.get('id'), primary, 'search')
        require(snapshot.nodes[hit['id']].kind.value != 'Doc', 'INVALID_PROVENANCE')
    # Native public refs omit the 'doc:' prefix; restoration is exact ID lookup.
    for ref in docs:
        nid = 'doc:' + ref.get('doc', '')
        require(nid in snapshot.nodes and snapshot.nodes[nid].kind.value == 'Doc', 'INVALID_PROVENANCE')
        target = ref.get('for')
        require(target in {h['id'] for h in symbols}, 'INVALID_PROVENANCE')
        association(snapshot, nid, target)
        admit(nid, primary, 'associated-document', target)
    def referenced(value):
        if isinstance(value, dict):
            nid = value.get('id')
            if isinstance(nid, str) and nid in snapshot.nodes:
                n = snapshot.nodes[nid]
                if n.provenance is not None and not n.external and not n.test:
                    admit(nid, current_tool, 'context')
            for child in value.values():
                referenced(child)
        elif isinstance(value, list):
            for child in value:
                referenced(child)
    for call in calls[1:]:
        current_tool = call['tool']
        referenced(call.get('result', {}))
    pack = {**scope(snapshot, full, all_results, semantic), 'sourceContractVersion': '2.0.0', 'backend': dict(PIN['backend']),
            'selectedSourceIds': sorted(snapshot.sources), 'query': params['query'], 'purpose': params['purpose'],
            'semantic': result['model'] if semantic else 'none', 'legsUsed': result['legs_used'],
            **({'embedding': result['embedding']} if semantic else {}), 'items': [], 'origin': [], 'omitted': [],
            'counts': {'returned': 0, 'nativeReturned': len(symbols), 'total': None, 'truncated': None,
                       'limitReached': result['truncated'], 'packLimited': False, 'internalVisited': None},
            'coverage': {'independentDocuments': False, 'internalTraversalBounded': False,
                         'retrievalExhaustive': None, 'selectedSourcesVerified': True},
            'limits': dict(params['limits']), 'contextTools': list(params['context']),
            'eligibleAsContext': False, 'packSha256': '0' * 64, 'relationships': [],
            'relationshipCounts': {'totalLocated': 0, 'unresolved': 0, 'truncated': False}}
    if all_results:
        pack['counts'].update(total=len(symbols), truncated=False)
        pack['coverage']['rankingComplete'] = True
    if full:
        total = result.get('doc_count')
        require(total is None or type(total) is int and total >= len(docs), 'BACKEND_FAILURE')
        pack['counts']['nativeDocuments'] = {'returned': len(docs), 'total': total,
                                            'truncated': None if total is None else total > len(docs)}
    retained_units = 0
    for nid, tool, role, related in candidates:
        item = full_evidence.exact_item(snapshot, nid) if full else by_native.get(nid)
        reason = None
        if item is None:
            reason = 'unavailable-excerpt'
        else:
            pack['items'].append(deepcopy(item))
            pack['origin'].append({'evidenceId': item['evidenceId'], 'tool': tool, 'role': role, 'relatedToNativeEntityId': related})
            pack['counts']['returned'] = len(pack['items'])
            if all_results:
                retained_units += len(canonical(item).decode().encode('utf-16-le')) // 2
                require(len(pack['items']) <= params['limits']['maxItems'] and retained_units <= params['limits']['maxPromptChars'], 'LIMIT_EXCEEDED')
            else:
                pack['relationships'], pack['relationshipCounts'] = relationships(snapshot, pack['items'], full)
            if not all_results and (len(pack['items']) > params['limits']['maxItems'] or prompt_size(pack) > params['limits']['maxPromptChars']):
                require(not full, 'LIMIT_EXCEEDED')
                pack['items'].pop(); pack['origin'].pop()
                pack['counts']['returned'] = len(pack['items'])
                pack['relationships'], pack['relationshipCounts'] = relationships(snapshot, pack['items'])
                reason = 'pack-budget'
        if reason:
            pack['omitted'].append({'nativeEntityId': nid, 'reason': reason})
    if all_results:
        pack['relationships'], pack['relationshipCounts'] = relationships(snapshot, pack['items'], True)
    pack['counts'].update(returned=len(pack['items']), packLimited=any(v['reason'] == 'pack-budget' for v in pack['omitted']))
    pack['eligibleAsContext'] = bool(pack['items'])
    pack['packSha256'] = identity({k: v for k, v in pack.items() if k != 'packSha256'})
    validate_pack(snapshot, pack)
    require(time.monotonic() < deadline, 'TIMEOUT')
    # Diagnostics are native JSON text, outside deterministic pack identity (paths/time may vary).
    return {**scope(snapshot, full, all_results, semantic), 'kind': 'evidence', 'pack': pack,
            'diagnostics': {'nativeResultsJson': json.dumps(calls, ensure_ascii=False, allow_nan=False),
                            'toolCalls': len(calls), 'guard': native['guard'], 'sessionPolicy': 'one pinned native library query' if all_results else 'one controlled MCP session per request'},
            'latencyMs': int((time.monotonic() - started) * 1000), 'modelsCalled': 0}


def dispatch(adapter, request):
    method = request.get('method')
    definition = {'knowledge.describe': 'ConsumerDescribe', 'knowledge.retrieve': 'ConsumerSearch',
                  'knowledge.resolve': 'ConsumerResolve'}.get(method)
    require(definition is not None, 'UNSUPPORTED_CAPABILITY')
    full = full_evidence.enabled(request.get('params', {}))
    all_results = full_evidence.all_results(request.get('params', {}))
    semantic = full_evidence.semantic(request.get('params', {}))
    validate(request, definition, schema=full_evidence.schema(request.get('params', {})) if full else CONSUMER_SCHEMA)
    if method == 'knowledge.describe':
        result = describe()
        if full:
            result.update(contractVersion=full_evidence.VERSION, profile=full_evidence.PROFILE,
                          limits={'topK': 50, 'deadlineMs': 10000, 'maxPromptChars': full_evidence.MAX_CHARS, 'maxItems': 10000})
        if all_results:
            result.update(contractVersion=full_evidence.ALL_VERSION, profile=full_evidence.ALL_PROFILE, contextTools=[], maxToolCalls=0)
            result['limits'].update(topK=None, maxItems=None)
            result['capabilities']['completeNativeRanking'] = True
        if semantic:
            result.update(contractVersion=full_evidence.SEMANTIC_VERSION, profile=full_evidence.SEMANTIC_PROFILE)
            result['capabilities']['semanticReplay'] = True
            result['retrievalInterface'] = 'local-collections-only'
        return result
    params = request['params']
    snapshot = adapter.snapshots.get(params['snapshotId'])
    require(snapshot is not None, 'SCOPE_DENIED')
    snapshot.check_scope(params)
    if method == 'knowledge.resolve':
        pack = adapter.packs.get((params['snapshotId'], params['packSha256']))
        require(pack is not None and pack.get('contractVersion') == (full_evidence.SEMANTIC_VERSION if semantic else full_evidence.ALL_VERSION if all_results else full_evidence.VERSION if full else VERSION), 'SNAPSHOT_MISMATCH')
        validate_pack(snapshot, pack)
        items = {i['evidenceId']: i for i in pack['items']}
        require(set(params['evidenceIds']) <= set(items), 'SCOPE_DENIED')
        return {**scope(snapshot, full, all_results, semantic), 'kind': 'resolved', 'packSha256': pack['packSha256'],
                'items': [deepcopy(items[e]) for e in params['evidenceIds']]}
    require(not semantic, 'UNSUPPORTED_CAPABILITY')  # Semantic execution is explicit in collection_cli, never legacy stdio.
    require(sum(1 for key in adapter.packs if key[0] == params['snapshotId']) < 32, 'LIMIT_EXCEEDED')
    if all_results:
        from complete_ranking import rank, pack as complete_pack
        require(params['sourceIds'] == sorted(snapshot.sources), 'SCOPE_DENIED')
        result = complete_pack(snapshot, rank(snapshot, params['query']), params['purpose'], params['limits'])['result']
    else:
        result = search(snapshot, params)
    require(len(canonical(result)) <= (full_evidence.MAX_RESPONSE if full else MAX_RESPONSE) - 128, 'LIMIT_EXCEEDED')
    pack = result['pack']
    adapter.packs[(params['snapshotId'], pack['packSha256'])] = deepcopy(pack)
    return result
