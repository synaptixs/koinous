"""Source-derived display facts, separate from the immutable native ranking/export.

No name/path guessing or generated summaries. Missing descriptions remain missing.
"""
import ast
import re
from collections import defaultdict

from contract import canonical, identity, MAX_GRAPH, require


def create(snapshot, ranking, directory):
    parents = defaultdict(set)
    for edge in snapshot.edges:
        if edge.kind.value == 'CONTAINS':
            parents[edge.dst].add(edge.src)
    by_path = {s['path']: s for s in snapshot.sources.values()}
    source_lines = {}
    descriptions = {}

    def lines(source):
        sid = source['sourceId']
        if sid not in source_lines:
            source_lines[sid] = snapshot.source_text[sid].splitlines()
        return source_lines[sid]

    def python_descriptions(source):
        sid = source['sourceId']
        if sid in descriptions:
            return descriptions[sid]
        found = {}
        try:
            tree = ast.parse(snapshot.source_text[sid])
            for node in ast.walk(tree):
                if not isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
                    continue
                text = ast.get_docstring(node)
                if not text:
                    continue
                paragraph = ' '.join(re.split(r'\n\s*\n', text, maxsplit=1)[0].split())
                expression = node.body[0]
                found[(getattr(node, 'lineno', 1), type(node).__name__)] = {
                    'text': paragraph[:2000],
                    'source': {'kind': 'python-docstring', 'startLine': expression.lineno,
                               'endLine': expression.end_lineno, 'totalChars': len(paragraph),
                               'truncated': len(paragraph) > 2000}}
        except (SyntaxError, ValueError, RecursionError):
            pass  # Unsupported syntax cannot become a guessed description.
        descriptions[sid] = found
        return found

    def owners(node):
        return [snapshot.nodes[nid] for nid in sorted(parents[node.id])
                if nid in snapshot.nodes and snapshot.nodes[nid].kind.value in {'Type', 'Entity', 'Function'}
                and snapshot.nodes[nid].provenance
                and snapshot.nodes[nid].provenance.file == node.provenance.file]

    def qualified(node, seen):
        if node.id in seen:
            return None
        direct = owners(node)
        if not direct:
            return node.name
        if len(direct) != 1:
            return None
        prefix = qualified(direct[0], seen | {node.id})
        return prefix + '.' + node.name if prefix else None

    ids = [h['nativeEntityId'] for h in ranking['hits']] + list(ranking['documents'])
    items = {}
    for nid in ids:
        node = snapshot.nodes[nid]
        source = by_path[node.provenance.file]
        direct = owners(node)
        name = qualified(node, set())
        kind = 'Method' if node.kind.value == 'Function' and len(direct) == 1 and direct[0].kind.value in {'Type', 'Entity'} else node.kind.value
        item = {'sourceId': source['sourceId'], 'displayName': name or node.name,
                'displayKind': kind, 'ownerIds': [n.id for n in direct],
                'ownerAmbiguous': name is None, 'description': None, 'descriptionSource': None}
        if source['language'] == 'python':
            ast_kind = {'Module': 'Module', 'Type': 'ClassDef', 'Function': 'FunctionDef'}.get(node.kind.value)
            values = python_descriptions(source)
            found = values.get((node.provenance.line, ast_kind))
            if found is None and node.kind.value == 'Function':
                found = values.get((node.provenance.line, 'AsyncFunctionDef'))
            if found:
                item.update(description=found['text'], descriptionSource=found['source'])
        if node.kind.value == 'Doc':
            content = lines(source)
            at = node.provenance.line - 1
            match = re.match(r'^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$', content[at]) if 0 <= at < len(content) else None
            if match:
                item['displayName'] = match[1].strip().strip('`')
        items[nid] = item
    data = {'version': 1, 'scope': ranking['scope'], 'collectionId': identity(ranking), 'items': items}
    raw = canonical(data)
    require(len(raw) <= MAX_GRAPH, 'LIMIT_EXCEEDED')
    with (directory / 'presentation.json').open('xb') as stream:
        stream.write(raw)
    return identity(data)
