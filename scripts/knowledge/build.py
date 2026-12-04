"""Explicit offline snapshot publication. Never invoked from the read-only RPC worker."""
from __future__ import annotations

import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

from contract import (MAX_GRAPH, MAX_MANIFEST, SCHEMA, canonical, identity,
                      require, safe_path, sha, validate)
from snapshot import MAX_EXCERPTS, MAX_SOURCE, MAX_SOURCE_TOTAL, Snapshot

CODE_SUFFIXES = {'.ts': 'typescript', '.tsx': 'typescript', '.js': 'javascript',
                 '.jsx': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.py': 'python'}
DEFAULT_DOCS = ['README.md', 'DEMO.md', 'REFERENCE.md', 'OPERATIONS.md', 'docs/IMPLEMENTATION_PLAN.md']
EXCLUDED_PARTS = {'fixtures', 'node_modules', 'runs', 'episteme', 'output', 'dist', 'build', 'vendor'}


def git(repo: Path, *args: str) -> bytes:
    env = {'PATH': '/usr/bin:/bin:/usr/local/bin', 'LC_ALL': 'C', 'GIT_CONFIG_NOSYSTEM': '1',
           'GIT_CONFIG_GLOBAL': '/dev/null', 'GIT_TERMINAL_PROMPT': '0', 'GIT_NO_REPLACE_OBJECTS': '1'}
    result = subprocess.run(['/usr/bin/git', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null',
                             '-c', 'protocol.allow=never', '-C', str(repo), *args],
                            capture_output=True, timeout=30, env=env, check=False)
    require(result.returncode == 0, 'STALE_SOURCE')
    return result.stdout


def committed_tree(repo: Path, commit: str):
    require(re.fullmatch('[a-f0-9]{40}', commit) is not None)
    require(git(repo, 'rev-parse', '--verify', commit + '^{commit}').decode().strip() == commit, 'STALE_SOURCE')
    tree = {}
    for row in git(repo, 'ls-tree', '-rz', '--full-tree', commit).split(b'\0'):
        if not row:
            continue
        info, raw_path = row.split(b'\t', 1)
        mode, kind, blob = info.decode('ascii').split(' ')
        path = raw_path.decode('utf-8')
        tree[path] = (mode, kind, blob)
    return tree


def inspect_repository(repo: Path, revision: str = 'HEAD') -> dict:
    require(revision == 'HEAD' or re.fullmatch('[a-f0-9]{40}', revision) is not None)
    commit = git(repo, 'rev-parse', '--verify', revision + '^{commit}').decode().strip()
    tree = committed_tree(repo, commit)
    eligible = sorted(p for p, (mode, kind, _) in tree.items()
                      if mode in {'100644', '100755'} and kind == 'blob'
                      and safe_path(p) and not set(p.split('/')) & EXCLUDED_PARTS
                      and not any(part.startswith('.') for part in p.split('/')))
    code = [p for p in eligible if Path(p).suffix in CODE_SUFFIXES]
    docs = [p for p in eligible if Path(p).suffix.lower() in {'.md', '.markdown', '.txt'}]
    require(len(code) <= 1000 and len(docs) <= 1000, 'LIMIT_EXCEEDED')
    result = {'version': 1, 'commitSha': commit, 'codePaths': code, 'documentPaths': docs,
              'defaultCodePaths': [p for p in code if p.split('/')[0] in {'src', 'public', 'scripts'}],
              'defaultDocumentPaths': [p for p in DEFAULT_DOCS if p in docs],
              'codeTotal': len(code), 'documentTotal': len(docs), 'truncated': False}
    require(len(canonical(result)) <= 256 * 1024, 'LIMIT_EXCEEDED')
    return result


def source_selection(repo: Path, commit: str, docs: list[str], code_paths: list[str] | None):
    tree = committed_tree(repo, commit)
    require(isinstance(docs, list) and len(docs) == len(set(docs)))
    if code_paths is None:
        code_paths = sorted(p for p in tree if p.split('/')[0] in {'src', 'public', 'scripts'}
                            and Path(p).suffix in CODE_SUFFIXES and not set(p.split('/')) & EXCLUDED_PARTS)
    require(bool(code_paths) and len(code_paths) == len(set(code_paths)))
    chosen = [(p, 'code') for p in code_paths] + [(p, 'document') for p in docs]
    require(len(chosen) <= 10000 and len({p for p, _ in chosen}) == len(chosen))
    rows = []
    total = 0
    for path, kind in sorted(chosen):
        require(safe_path(path) and not set(path.split('/')) & EXCLUDED_PARTS, 'SCOPE_DENIED')
        require(path in tree, 'STALE_SOURCE')
        mode, typ, blob = tree[path]
        require(mode in {'100644', '100755'} and typ == 'blob', 'SCOPE_DENIED')
        suffix = Path(path).suffix.lower()
        require(Path(path).suffix in CODE_SUFFIXES if kind == 'code' else suffix in {'.md', '.markdown', '.txt'}, 'UNSUPPORTED_CAPABILITY')
        size = int(git(repo, 'cat-file', '-s', blob))
        require(0 <= size <= MAX_SOURCE and (kind == 'code' or size > 0), 'LIMIT_EXCEEDED')
        raw = git(repo, 'cat-file', 'blob', blob)
        require(len(raw) == size, 'STALE_SOURCE')
        total += len(raw)
        require(total <= MAX_SOURCE_TOTAL, 'LIMIT_EXCEEDED')
        raw.decode('utf-8')
        rows.append((path, kind, raw))
    return rows


def build_snapshot(repo: Path, commit: str, output: Path, project_id: str, repository_id: str,
                   backend, docs: list[str] | None = None, code_paths: list[str] | None = None) -> dict:
    # Publication is deliberately separate from request-time reads, and never overwrites.
    require(not output.resolve().is_relative_to(repo.resolve()), 'SCOPE_DENIED')
    require(not output.exists() and not output.is_symlink(), 'SCOPE_DENIED')
    require(re.fullmatch('[A-Za-z0-9_-]{1,80}', project_id) is not None)
    require(re.fullmatch('[A-Za-z0-9_-]{1,80}', repository_id) is not None)
    rows = source_selection(repo, commit, DEFAULT_DOCS if docs is None else docs, code_paths)
    sources = []
    for path, kind, raw in rows:
        digest = sha(raw)
        sources.append({'sourceId': 's_' + sha(path.encode())[:40], 'kind': kind, 'rootId': 'repo', 'path': path,
                        'revision': {'kind': 'git' if kind == 'code' else 'content', 'id': commit if kind == 'code' else digest},
                        'contentSha256': digest, 'language': CODE_SUFFIXES[Path(path).suffix] if kind == 'code' else '',
                        'format': 'code' if kind == 'code' else ('markdown' if Path(path).suffix.lower() in {'.md', '.markdown'} else 'text'),
                        'required': True})
    sources.sort(key=lambda s: s['sourceId'])
    scope_hash = identity({'projectId': project_id, 'repositoryId': repository_id,
                           'roots': ['repo'], 'paths': sorted(s['path'] for s in sources)})
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='synqo-ukg-extract-') as staging, tempfile.TemporaryDirectory(prefix='.ukg-publish-', dir=output.parent) as publishing:
        stage, target = Path(staging), Path(publishing) / 'bundle'
        target.mkdir(mode=0o700)
        source_root = target / 'sources/repo'
        for path, _, raw in rows:
            for root in (stage, source_root):
                dest = root / path
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(raw)
        batch, pages = backend.extract(stage)
        by_path = {s['path']: s for s in sources}
        # A selected source that the parser/reader silently skipped cannot be complete.
        observed = {n.provenance.file for n in batch.nodes if n.provenance is not None and not n.external}
        require(set(by_path) <= observed, 'UNSUPPORTED_CAPABILITY')
        require({s['path'] for s in sources if s['kind'] == 'document'} <= {p.source_file for p in pages}, 'UNSUPPORTED_CAPABILITY')
        (target / 'artifacts').mkdir()
        backend.save_facts(batch, target / 'artifacts/native-facts.json')
        raw_graph = (target / 'artifacts/native-facts.json').read_bytes()
        require(len(raw_graph) <= MAX_GRAPH, 'LIMIT_EXCEEDED')
        items, omitted = [], []
        # All admitted nodes can be located; large nodes are reported, never clipped.
        for node in sorted(batch.nodes, key=lambda n: n.id):
            if node.external or node.test or node.provenance is None or node.provenance.file not in by_path:
                continue
            source = by_path[node.provenance.file]
            lines = (source_root / source['path']).read_bytes().decode('utf-8').splitlines(keepends=True)
            if not lines:
                omitted.append({'nativeEntityId': node.id, 'reason': 'empty source contains no text to cite'})
                continue
            start = node.provenance.line
            end = node.provenance.end_line or start
            if source['kind'] == 'document':
                following = [n.provenance.line for n in batch.nodes if n.kind.value == 'Doc' and n.provenance
                             and n.provenance.file == source['path'] and n.provenance.line > start]
                end = min(following) - 1 if following else len(lines)
            require(1 <= start <= end <= len(lines), 'INVALID_PROVENANCE')
            text = ''.join(lines[start - 1:end])
            if len(text) > 12000:
                omitted.append({'nativeEntityId': node.id, 'reason': 'exceeds 12000-character item bound'})
                continue
            if source['kind'] == 'code' and node.kind.value not in {'Module', 'Type', 'Function', 'Field', 'Endpoint', 'Entity'}:
                omitted.append({'nativeEntityId': node.id, 'reason': 'unsupported evidence node kind'})
                continue
            items.append({'evidenceId': 'e_' + sha(node.id.encode())[:40], 'nativeEntityId': node.id,
                          'sourceId': source['sourceId'], 'entityKind': source['kind'],
                          'locator': {'kind': 'section' if source['format'] == 'markdown' else 'lines',
                                      'startLine': start, 'endLine': end,
                                      'anchor': node.id.partition('#')[2] if source['format'] == 'markdown' else ''},
                          'text': text, 'textSha256': sha(text.encode()), 'sourceContentSha256': source['contentSha256']})
        excerpt_raw = canonical({'items': items})
        require(len(excerpt_raw) <= MAX_EXCERPTS, 'LIMIT_EXCEEDED')
        (target / 'artifacts/excerpts.json').write_bytes(excerpt_raw)
        def artifact(handle):
            raw = (target / handle).read_bytes()
            return {'handle': handle, 'sha256': sha(raw), 'bytes': len(raw)}
        ranking = {k: v['const'] for k, v in SCHEMA['$defs']['RankingConfig']['properties'].items()}
        graph = artifact('artifacts/native-facts.json')
        manifest = {'schemaVersion': 2, 'projectId': project_id,
                    'repository': {'repositoryId': repository_id, 'commitSha': commit, 'clean': True},
                    'backend': dict(backend.identity), 'scopeHash': scope_hash, 'sources': sources,
                    'graph': {'format': 'spine.native-facts', 'formatVersion': 5, 'artifact': graph},
                    'excerpts': artifact('artifacts/excerpts.json'),
                    'indexes': {'sourceSetSha256': identity(sources), 'graphSha256': graph['sha256'],
                                'extractorFingerprint': backend.extractor_fingerprint, 'rankingConfig': ranking},
                    'completeness': 'complete', 'trust': 'local-content-pinned'}
        validate(manifest, 'Manifest')
        require(len(canonical(manifest)) <= MAX_MANIFEST, 'LIMIT_EXCEEDED')
        (target / 'manifest.json').write_bytes(canonical(manifest))
        scope = {'projectId': project_id, 'snapshotId': 'ukg:' + identity(manifest),
                 'manifestSha256': identity(manifest), 'scopeHash': scope_hash}
        Snapshot(target, scope, backend)
        report = {'sourceCommit': commit, 'sources': len(sources), 'codeSources': sum(s['kind'] == 'code' for s in sources),
                  'documentSources': sum(s['kind'] == 'document' for s in sources), 'nodes': len(batch.nodes),
                  'edges': len(batch.edges), 'resolvableItems': len(items), 'unavailableExcerpts': omitted,
                  'exclusions': ['unselected paths', 'tests and fixtures unless explicitly selected', 'nested checkouts',
                                 'untracked/dirty working files', 'dependencies', 'runs and credentials'],
                  'extractionProfile': backend.extraction_profile, 'sourceFormats': sorted(CODE_SUFFIXES), 'missingNativeEndLinePolicy': 'exact declaration line only; no inferred symbol span',
                  'retrievalAvailable': False, 'modelCalls': 0}
        (target / 'build-report.json').write_bytes(canonical(report))
        # Rename only a fully validated publication. Existing snapshot output is refused.
        require(not output.exists(), 'SCOPE_DENIED')
        os.rename(target, output)
    return {**scope, 'directory': str(output.resolve()), 'report': report}
