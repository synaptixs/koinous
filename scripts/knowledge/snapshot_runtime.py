"""Bind public Spine loaders to this worker's validated immutable snapshot.

Only source admission/loading is adapted. Spine's MCP tools, HybridRetriever,
ranking and document lookup stay native. Returning code-only facts to code tools
and the separately linked facts to doc lookup preserves Spine's two-store contract.
Nothing reads or modifies the original checkout or the user's shared MCP process.
"""
import os
from pathlib import Path

from contract import MAX_GRAPH, parse, read_file, require, sha


def bind_snapshot(backend):
    root_value = os.environ.get('SYNQO_SPINE_SNAPSHOT_ROOT')
    expected = os.environ.get('SYNQO_SPINE_SNAPSHOT_SHA256')
    if root_value is None and expected is None:
        return
    require(root_value is not None and expected is not None, 'SCOPE_DENIED')
    root = Path(root_value).resolve()
    raw = read_file(root.parent, 'native-facts.json', MAX_GRAPH)
    require(sha(raw) == expected, 'SNAPSHOT_MISMATCH')
    linked = backend.decode_facts(parse(raw))
    from orchestrator import pkg
    from orchestrator.pkg import doc_link, persistence
    from orchestrator.pkg.facts import FactBatch, NodeKind

    def copy_batch(documents):
        result = FactBatch()
        nodes = [node for node in linked.nodes if documents or node.kind != NodeKind.DOC]
        ids = {node.id for node in nodes}
        for node in nodes:
            result.add_node(node)
        for edge in linked.edges:
            if edge.src in ids and edge.dst in ids:
                result.add_edge(edge)
        result.walk_health = linked.walk_health
        return result

    def check(path):
        require(Path(path).resolve() == root, 'SCOPE_DENIED')

    def load(path, **_kwargs):
        check(path)
        return copy_batch(False)

    def docs(_batch, path, *, pages=None):
        check(path)
        require(pages is None, 'SCOPE_DENIED')
        return copy_batch(True)

    pkg.load_or_extract = load
    persistence.load_or_extract = load
    pkg.link_docs = docs
    doc_link.link_docs = docs
