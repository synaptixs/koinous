"""Versioned full evidence: exact snapshot text, no budget-based omission.

The byte/character ceilings are process-resource bounds: crossing one rejects the
whole request. They never turn an incomplete evidence pack into a success. Native
retrieval coverage, source scope and missing end-line facts remain explicit limits.
"""
from copy import deepcopy
import json
from pathlib import Path

from contract import SCHEMA, sha
from snapshot import CODE_KINDS

VERSION = '2.2.0'
PROFILE = 'spine-hybrid-full-v1'
MAX_CHARS = 8 * 1024 * 1024
MAX_RESPONSE = 16 * 1024 * 1024
SPEC = json.loads((Path(__file__).resolve().parents[2] / 'knowledge/full-consumer-contract.schema.json').read_text())
FULL_SCHEMA = {'$defs': {**SCHEMA['$defs'], **SPEC['$defs']}}
ALL_VERSION = '2.3.0'
ALL_PROFILE = 'spine-hybrid-all-v1'
SEMANTIC_VERSION = '2.4.0'
SEMANTIC_PROFILE = 'spine-hybrid-semantic-v1'
SEMANTIC_SPEC = json.loads((Path(__file__).resolve().parents[2] / 'knowledge/semantic-consumer-contract.schema.json').read_text())
SEMANTIC_SCHEMA = {'$defs': {**SCHEMA['$defs'], **SEMANTIC_SPEC['$defs']}}
ALL_SPEC = json.loads((Path(__file__).resolve().parents[2] / 'knowledge/all-consumer-contract.schema.json').read_text())
ALL_SCHEMA = {'$defs': {**SCHEMA['$defs'], **ALL_SPEC['$defs']}}


def enabled(value):
    return (value.get('contractVersion'), value.get('profile')) in {(VERSION, PROFILE), (ALL_VERSION, ALL_PROFILE), (SEMANTIC_VERSION, SEMANTIC_PROFILE)}


def all_results(value):
    return (value.get('contractVersion'), value.get('profile')) in {(ALL_VERSION, ALL_PROFILE), (SEMANTIC_VERSION, SEMANTIC_PROFILE)}


def semantic(value):
    return value.get('contractVersion') == SEMANTIC_VERSION and value.get('profile') == SEMANTIC_PROFILE


def schema(value):
    if semantic(value):
        return SEMANTIC_SCHEMA
    return ALL_SCHEMA if all_results(value) else FULL_SCHEMA


def exact_item(snapshot, native_id):
    for item in snapshot.items.values():
        if item['nativeEntityId'] == native_id:
            return deepcopy(item)
    node = snapshot.nodes.get(native_id)
    if node is None or node.external or node.test or node.provenance is None:
        return None
    source = next((s for s in snapshot.sources.values() if s['path'] == node.provenance.file), None)
    if source is None or (source['kind'] == 'code' and node.kind.value not in CODE_KINDS):
        return None
    if source['kind'] == 'document' and node.kind.value != 'Doc':
        return None
    lines = snapshot.source_text[source['sourceId']].splitlines(keepends=True)
    start = node.provenance.line
    end = node.provenance.end_line or start
    if source['kind'] == 'document':
        following = [n.provenance.line for n in snapshot.nodes.values() if n.kind.value == 'Doc'
                     and n.provenance is not None and n.provenance.file == source['path']
                     and n.provenance.line > start]
        end = min(following) - 1 if following else len(lines)
    if not (1 <= start <= end <= len(lines)):
        return None
    text = ''.join(lines[start - 1:end])
    return {'evidenceId': 'e_' + sha(native_id.encode())[:40], 'nativeEntityId': native_id,
            'sourceId': source['sourceId'], 'entityKind': source['kind'],
            'locator': {'kind': 'section' if source['format'] == 'markdown' else 'lines',
                        'startLine': start, 'endLine': end,
                        'anchor': native_id.partition('#')[2] if source['format'] == 'markdown' else ''},
            'text': text, 'textSha256': sha(text.encode()),
            'sourceContentSha256': source['contentSha256']}
