"""Complete native ranking over a finite immutable snapshot, not MCP's top-N view.

Spine owns every rank, token match and graph score. Synqo expands the public native
candidate pool to the snapshot size, projects canonical doc/ownership facts, and
stores the complete ranked inventory for paging. Rendering pages never trims it.
"""
from collections import defaultdict
from pathlib import Path
import tempfile
import zipfile

from contract import MAX_GRAPH, canonical, identity, parse, read_file, require, sha
from full_evidence import exact_item

METHOD = 'spine.hybrid.all'


def rank(snapshot, query, *, embedding=None, vector_cache=None):
    from orchestrator.pkg import FactStore
    from orchestrator.pkg.facts import FactBatch, NodeKind, EdgeKind
    from orchestrator.pkg.hybrid import HybridConfig, HybridRetriever
    code = FactBatch()
    doc_ids = {n.id for n in snapshot.nodes.values() if n.kind == NodeKind.DOC}
    parents, mentions = defaultdict(set), defaultdict(set)
    for node in snapshot.nodes.values():
        if node.id not in doc_ids:
            code.add_node(node)
    for edge in snapshot.edges:
        if edge.src not in doc_ids and edge.dst not in doc_ids:
            code.add_edge(edge)
        if edge.kind == EdgeKind.CONTAINS:
            parents[edge.dst].add(edge.src)
        if edge.kind == EdgeKind.MENTIONS and edge.src in doc_ids:
            mentions[edge.dst].add(edge.src)
    store = FactStore(code)
    pool = max(1, len(store.nodes))
    config = HybridConfig(pool=pool)
    with tempfile.TemporaryDirectory(prefix='synqo-native-all-') as directory:
        root = Path(directory)
        for source_id, source in snapshot.sources.items():
            if source['kind'] != 'code':
                continue
            path = root / source['path']; path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(snapshot.source_text[source_id].encode('utf-8'))
        hits = HybridRetriever(store, root, config=config, embedder=embedding, vector_cache=vector_cache).search(query, limit=pool)
    by_path = {s['path']: s for s in snapshot.sources.values()}
    def view(nid):
        node = snapshot.nodes[nid]; prov = node.provenance
        require(prov is not None and not node.external and not node.test, 'INVALID_PROVENANCE')
        source = by_path[prov.file]
        return {'nativeEntityId': nid, 'name': node.name, 'kind': node.kind.value,
                'sourceId': source['sourceId'], 'path': source['path'], 'line': prov.line,
                'endLine': prov.end_line}
    rows, documents, refs = [], {}, {}
    for index, hit in enumerate(hits):
        nid = hit.node.id
        seen, frontier, owners = {nid}, [nid], {nid}
        while frontier:
            parent = frontier.pop()
            for owner_id in sorted(parents[parent]):
                if owner_id in seen:
                    continue
                seen.add(owner_id); frontier.append(owner_id)
                owner = snapshot.nodes.get(owner_id)
                if owner is not None and owner.kind in {NodeKind.TYPE, NodeKind.ENTITY, NodeKind.MODULE}:
                    owners.add(owner_id)
        associated = sorted({doc for owner in owners for doc in mentions[owner]})
        for doc in associated:
            documents.setdefault(doc, view(doc))
            refs.setdefault(doc, nid)
        rows.append({**view(nid), 'rank': index + 1, 'legs': hit.legs, 'foundBy': hit.found_by,
                     'weak': hit.weak, 'documents': associated})
    return {'version': 1, 'method': METHOD, 'scope': dict(snapshot.scope), 'query': query,
            'config': {'pool': pool, 'returnLimit': pool, 'seeds': config.seeds, 'iterations': config.iterations,
                       'recipe': config.recipe.value, 'restart': str(config.restart), 'rrfK': config.rrf_k,
                       'nameWeight': str(config.name_weight), 'semantic': embedding.model_id if embedding else 'none',
                       **({'embedding': __import__('semantic_search').PIN} if embedding else {})},
            'complete': True, 'total': len(rows), 'hits': rows, 'documents': documents,
            'documentTargets': refs, 'documentTotal': len(documents)}


def load_collection(directory, expected, snapshot):
    data = parse(read_file(directory, 'ranking.json', MAX_GRAPH))
    require(identity(data) == expected and data.get('complete') is True, 'SNAPSHOT_MISMATCH')
    require(data.get('scope') == snapshot.scope and data.get('method') == METHOD, 'SCOPE_DENIED')
    if data['config']['semantic'] != 'none':
        from semantic_search import PIN
        require(data['config']['semantic'] == PIN['modelId'] and data['config'].get('embedding') == PIN, 'BUILD_MISMATCH')
    require(data['total'] == len(data['hits']) and data['documentTotal'] == len(data['documents']), 'INVALID_PROVENANCE')
    return data


def create(snapshot, query, directory, *, embedding=None, vector_cache=None):
    data = rank(snapshot, query, embedding=embedding, vector_cache=vector_cache)
    raw = canonical(data); require(len(raw) <= MAX_GRAPH, 'LIMIT_EXCEEDED')
    with (directory / 'ranking.json').open('xb') as stream:
        stream.write(raw)
    from collection_presentation import create as create_presentation
    presentation_sha = create_presentation(snapshot, data, directory)
    return {'presentationSha256': presentation_sha, 'collectionId': identity(data), 'total': data['total'], 'documentTotal': data['documentTotal'],
            'config': data['config'], 'complete': True,
            'execution': {'embeddingCalls': embedding.calls if embedding else 0,
                          'embeddedTexts': embedding.texts if embedding else 0, 'generationCalls': 0}}


def item(snapshot, data, native_id):
    require(native_id in data['documents'] or any(h['nativeEntityId'] == native_id for h in data['hits']), 'SCOPE_DENIED')
    result = exact_item(snapshot, native_id)
    return {'nativeEntityId': native_id, 'available': result is not None, 'item': result,
            'reason': None if result is not None else 'No exact nonempty excerpt is available from native provenance.'}


def pack(snapshot, data, purpose, limits=None):
    import consumer
    from full_evidence import ALL_VERSION, ALL_PROFILE, SEMANTIC_VERSION, SEMANTIC_PROFILE, MAX_CHARS
    semantic = data['config']['semantic'] != 'none'
    params = {**snapshot.scope, 'contractVersion': SEMANTIC_VERSION if semantic else ALL_VERSION, 'profile': SEMANTIC_PROFILE if semantic else ALL_PROFILE,
              'sourceIds': sorted(snapshot.sources), 'query': data['query'], 'purpose': purpose,
              'semantic': data['config']['semantic'], 'context': [],
              'limits': {'topK': max(1, data['total']), 'maxItems': max(1, data['total'] + data['documentTotal']),
                         'maxPromptChars': MAX_CHARS, 'deadlineMs': 10000}}
    if limits is not None:
        params['limits'] = dict(limits)
    require(params['limits']['topK'] >= data['total'], 'LIMIT_EXCEEDED')
    native = {'guard': {'pinVerified': True, 'blockedAttempts': [], 'modelCallsAllowed': False},
              'calls': [{'tool': METHOD, 'args': {'query': data['query'], 'pool': data['config']['pool']},
                         'result': {'model': data['config']['semantic'] if semantic else None,
                                    'embedding': data['config'].get('embedding'),
                                    'legs_used': ['name', 'content', 'meaning', 'graph'] if semantic else ['name', 'content', 'graph'],
                                    'symbols': [{'id': h['nativeEntityId']} for h in data['hits']],
                                    'docs': [{'doc': doc.removeprefix('doc:'), 'for': target}
                                             for doc, target in sorted(data['documentTargets'].items())],
                                    'doc_count': data['documentTotal'], 'truncated': False}}]}
    return {'params': params, 'result': consumer.search(snapshot, params, runner=lambda *_args: native)}


def export(snapshot, data, directory):
    path = directory / 'complete-knowledge.zip'
    manifest = snapshot.result()['manifest']
    with zipfile.ZipFile(path, 'x', compression=zipfile.ZIP_DEFLATED) as archive:
        def write(name, raw):
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100600 << 16
            archive.writestr(info, raw)
        write('ranking.json', canonical(data))
        write('manifest.json', canonical(manifest))
        write(manifest['graph']['artifact']['handle'], snapshot.native_raw)
        from snapshot import MAX_EXCERPTS
        write(manifest['excerpts']['handle'], snapshot.artifact(manifest['excerpts'], MAX_EXCERPTS))
        for source_id, source in snapshot.sources.items():
            write('sources/repo/' + source['path'], snapshot.source_text[source_id].encode('utf-8'))
    require(path.stat().st_size <= 512 * 1024 * 1024, 'LIMIT_EXCEEDED')
    import hashlib
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return {'bytes': path.stat().st_size, 'sha256': digest.hexdigest()}
