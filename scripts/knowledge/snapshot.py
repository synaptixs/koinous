"""Validate registered, content-pinned snapshots without consulting a live checkout."""
from __future__ import annotations

from copy import deepcopy
from pathlib import Path
from types import MappingProxyType

from contract import (KnowledgeError, MAX_GRAPH, MAX_MANIFEST, PIN, canonical,
                      check_backend, identity, parse, read_file, require, sha, validate)

MAX_SOURCE = 1024 * 1024
MAX_SOURCE_TOTAL = 64 * 1024 * 1024
MAX_EXCERPTS = 64 * 1024 * 1024
CODE_KINDS = {'Module', 'Type', 'Function', 'Field', 'Endpoint', 'Entity'}


class Snapshot:
    def __init__(self, directory: Path, expected: dict, backend):
        self.directory = directory.resolve()
        require(directory.is_dir() and not directory.is_symlink(), 'SCOPE_DENIED')
        manifest_raw = read_file(self.directory, 'manifest.json', MAX_MANIFEST)
        manifest = parse(manifest_raw)
        require(isinstance(manifest, dict) and isinstance(manifest.get('backend'), dict))
        check_backend(manifest['backend'])
        validate(manifest, 'Manifest')
        digest = identity(manifest)
        self.scope = {'contractVersion': '2.0.0', 'projectId': manifest['projectId'],
                      'snapshotId': 'ukg:' + digest, 'manifestSha256': digest,
                      'scopeHash': manifest['scopeHash']}
        for key in ('projectId', 'snapshotId', 'manifestSha256', 'scopeHash'):
            require(expected.get(key) == self.scope[key], 'SNAPSHOT_MISMATCH')
        sources = manifest['sources']
        ids = [s['sourceId'] for s in sources]
        require(ids == sorted(set(ids)), 'SCOPE_DENIED')
        require(len({(s['rootId'], s['path']) for s in sources}) == len(sources), 'SCOPE_DENIED')
        self.sources = {s['sourceId']: s for s in sources}
        self.source_text = {}
        total = 0
        for source in sources:
            # The local profile has one registered repo root, stored inside the bundle.
            require(source['rootId'] == 'repo', 'SCOPE_DENIED')
            raw = read_file(self.directory, 'sources/repo/' + source['path'], MAX_SOURCE)
            total += len(raw)
            require(total <= MAX_SOURCE_TOTAL, 'LIMIT_EXCEEDED')
            require(sha(raw) == source['contentSha256'], 'STALE_SOURCE')
            try:
                self.source_text[source['sourceId']] = raw.decode('utf-8')
            except UnicodeError as exc:
                raise KnowledgeError('STALE_SOURCE') from exc
            kind = 'git' if source['kind'] == 'code' else 'content'
            revision = manifest['repository']['commitSha'] if kind == 'git' else sha(raw)
            require(source['revision'] == {'kind': kind, 'id': revision}, 'STALE_SOURCE')
            require((source['kind'] == 'code') == (source['format'] == 'code'), 'INVALID_PROVENANCE')
        require(manifest['indexes']['sourceSetSha256'] == identity(sources), 'SNAPSHOT_MISMATCH')
        graph = manifest['graph']['artifact']
        require(graph['sha256'] == manifest['indexes']['graphSha256'], 'SNAPSHOT_MISMATCH')
        raw = self.artifact(graph, MAX_GRAPH)
        self.native_raw = raw
        native = parse(raw)
        require(isinstance(native, dict) and native.get('version') == 5 and isinstance(native.get('nodes'), list)
                and isinstance(native.get('edges'), list), 'INVALID_PROVENANCE')
        node_ids = set()
        for node in native['nodes']:
            require(isinstance(node, dict) and isinstance(node.get('id'), str), 'INVALID_PROVENANCE')
            require(type(node.get('test')) is bool and type(node.get('external')) is bool, 'INVALID_PROVENANCE')
            require(node['id'] not in node_ids, 'INVALID_PROVENANCE')
            node_ids.add(node['id'])
        try:
            # Decode the already-hashed bytes: never reopen a replaceable graph path.
            batch = backend.decode_facts(native)
        except Exception as exc:
            raise KnowledgeError('INVALID_PROVENANCE') from exc
        self.nodes = {n.id: n for n in batch.nodes}
        self.edges = batch.edges
        by_path = {s['path']: s for s in sources}
        for node in batch.nodes:
            if node.provenance is not None and not node.external:
                source = by_path.get(node.provenance.file)
                require(source is not None, 'SCOPE_DENIED')
                require((node.kind.value == 'Doc') == (source['kind'] == 'document'), 'INVALID_PROVENANCE')
        self.items = {}
        excerpts = parse(self.artifact(manifest['excerpts'], MAX_EXCERPTS))
        require(isinstance(excerpts, dict) and set(excerpts) == {'items'} and isinstance(excerpts['items'], list), 'INVALID_PROVENANCE')
        native_ids = set()
        for item in excerpts['items']:
            self.validate_item(item)
            require(item['evidenceId'] not in self.items and item['nativeEntityId'] not in native_ids, 'INVALID_PROVENANCE')
            self.items[item['evidenceId']] = item
            native_ids.add(item['nativeEntityId'])
        require(bool(self.items), 'NO_EVIDENCE')
        self._manifest = manifest
        # Read buffers/facts are private; callers only receive detached JSON values.
        self.source_text = MappingProxyType(self.source_text)

    def artifact(self, artifact: dict, limit: int) -> bytes:
        raw = read_file(self.directory, artifact['handle'], limit)
        require(len(raw) == artifact['bytes'] and sha(raw) == artifact['sha256'], 'SNAPSHOT_MISMATCH')
        return raw

    def validate_item(self, item: dict) -> None:
        validate(item, 'EvidenceItem')
        source = self.sources.get(item['sourceId'])
        require(source is not None, 'SCOPE_DENIED')
        require(item['entityKind'] == source['kind'], 'INVALID_PROVENANCE')
        require(item['sourceContentSha256'] == source['contentSha256'] and sha(item['text'].encode()) == item['textSha256'], 'INVALID_PROVENANCE')
        node = self.nodes.get(item['nativeEntityId'])
        loc = item['locator']
        require(node is not None and node.provenance is not None and not node.external and not node.test, 'INVALID_PROVENANCE')
        require(node.provenance.file == source['path'], 'INVALID_PROVENANCE')
        require(node.kind.value == 'Doc' if source['kind'] == 'document' else node.kind.value in CODE_KINDS, 'INVALID_PROVENANCE')
        require(loc['kind'] == ('section' if source['format'] == 'markdown' else 'lines'), 'INVALID_PROVENANCE')
        anchor = node.id.partition('#')[2] if source['format'] == 'markdown' else ''
        require(loc['anchor'] == anchor, 'INVALID_PROVENANCE')
        lines = self.source_text[source['sourceId']].splitlines(keepends=True)
        start, end = loc['startLine'], loc['endLine']
        require(node.provenance.line <= start <= end <= len(lines), 'INVALID_PROVENANCE')
        if source['kind'] == 'document':
            following = [n.provenance.line for n in self.nodes.values()
                         if n.kind.value == 'Doc' and n.provenance is not None
                         and n.provenance.file == source['path'] and n.provenance.line > node.provenance.line]
            bound = min(following) - 1 if following else len(lines)
        else:
            # No end-line fact permits only the known declaration line, not the file tail.
            bound = node.provenance.end_line or node.provenance.line
        require(end <= bound, 'INVALID_PROVENANCE')
        require(''.join(lines[start - 1:end]) == item['text'], 'INVALID_PROVENANCE')

    def result(self) -> dict:
        return {'contractVersion': '2.0.0', 'kind': 'snapshot', 'manifest': deepcopy(self._manifest),
                'manifestSha256': self.scope['manifestSha256'], 'snapshotId': self.scope['snapshotId']}

    def validate_pack(self, pack: dict) -> None:
        validate(pack, 'Pack')
        self.check_scope(pack)
        check_backend(pack['backend'])
        require(identity({k: v for k, v in pack.items() if k != 'packSha256'}) == pack['packSha256'], 'INVALID_PROVENANCE')
        require(pack['ranking']['config'] == self._manifest['indexes']['rankingConfig'], 'SNAPSHOT_MISMATCH')
        selected = set(pack['selectedSourceIds'])
        require(selected <= set(self.sources), 'SCOPE_DENIED')
        evidence_ids, native_ids = set(), set()
        for item in pack['items']:
            require(item['sourceId'] in selected, 'SCOPE_DENIED')
            require(item == self.items.get(item['evidenceId']), 'INVALID_PROVENANCE')
            require(item['evidenceId'] not in evidence_ids and item['nativeEntityId'] not in native_ids, 'INVALID_PROVENANCE')
            evidence_ids.add(item['evidenceId'])
            native_ids.add(item['nativeEntityId'])
        by_path = {s['path']: s['sourceId'] for s in self.sources.values()}
        for trace in pack['paths']:
            require(len(trace['hops']) <= pack['limits']['maxHops'], 'LIMIT_EXCEEDED')
            cursor = trace['startEntityId']
            for hop in trace['hops']:
                require(hop['sourceId'] in selected, 'SCOPE_DENIED')
                require(any(e.src == hop['from'] and e.dst == hop['to'] and e.kind.value == hop['edgeKind']
                            and e.provenance is not None and by_path.get(e.provenance.file) == hop['sourceId']
                            and e.provenance.line == hop['line'] for e in self.edges), 'INVALID_PROVENANCE')
                for endpoint in (hop['from'], hop['to']):
                    node = self.nodes.get(endpoint)
                    require(node is not None and node.provenance is not None and not node.external
                            and by_path.get(node.provenance.file) in selected, 'SCOPE_DENIED')
                a, b = (hop['from'], hop['to']) if hop['direction'] == 'forward' else (hop['to'], hop['from'])
                require(a == cursor, 'INVALID_PROVENANCE')
                cursor = b
            require(cursor == trace['endEntityId'], 'INVALID_PROVENANCE')
        counts, coverage = pack['counts'], pack['coverage']
        require(counts['returned'] == len(pack['items']) <= pack['limits']['topK'], 'LIMIT_EXCEEDED')
        require(counts['visited'] <= pack['limits']['maxVisited'], 'LIMIT_EXCEEDED')
        if counts['totalKnown']:
            require(type(counts['total']) is int and counts['total'] >= counts['returned']
                    and counts['truncated'] == (counts['total'] > counts['returned']), 'INVALID_PROVENANCE')
        else:
            require(counts['total'] is None and counts['truncated'] is None, 'INVALID_PROVENANCE')
        require(set(coverage['missingSourceIds']) <= selected, 'INVALID_PROVENANCE')
        ready = (coverage['sourcesComplete'] and coverage['expansionComplete']
                 and not coverage['missingSourceIds'] and not coverage['unsupportedLanguages'])
        require(pack['readyForDiscussion'] == ready, 'INVALID_PROVENANCE')
        projection = {k: pack[k] for k in ('snapshotId', 'packSha256', 'items', 'paths', 'coverage', 'counts', 'selectedSourceIds')}
        require(len(canonical(projection).decode().encode('utf-16-le')) // 2 <= pack['limits']['maxPromptChars'], 'LIMIT_EXCEEDED')

    def check_scope(self, params: dict) -> None:
        for key in ('projectId', 'scopeHash'):
            require(params.get(key) == self.scope[key], 'SCOPE_DENIED')
        for key in ('snapshotId', 'manifestSha256'):
            require(params.get(key) == self.scope[key], 'SNAPSHOT_MISMATCH')
