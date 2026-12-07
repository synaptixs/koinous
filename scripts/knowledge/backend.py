"""One pinned Spine dependency boundary. Importing it never starts a model."""
from __future__ import annotations

import importlib.metadata
import importlib.util
import os
from pathlib import Path
import socket
import sys

from contract import KnowledgeError, PIN, identity, require, sha


def disable_models_and_network() -> None:
    os.environ['SPINE_EMBED_MODEL'] = 'none'
    os.environ['KOINOUS_ENABLE_INFERENCE'] = '0'
    os.environ['GROK_BUILD_ENABLE_INFERENCE'] = '0'
    for key in list(os.environ):
        if any(part in key.upper() for part in ('API_KEY', 'TOKEN', 'SECRET', 'PROXY')):
            os.environ.pop(key, None)
    def deny(*_args, **_kwargs):
        raise KnowledgeError('UNSUPPORTED_CAPABILITY')
    socket.create_connection = deny
    socket.socket.connect = deny
    socket.socket.connect_ex = deny
    socket.socket.sendto = deny
    socket.getaddrinfo = deny


class SpineBackend:
    def __init__(self, *, allow_local_embeddings=False):
        disable_models_and_network()
        try:
            version = importlib.metadata.version('synaptixs-spine')
            require(version == PIN['backend']['version'], 'VERSION_MISMATCH')
            spec = importlib.util.find_spec('orchestrator')
            require(spec is not None and spec.origin is not None, 'BUILD_MISMATCH')
            package = Path(spec.origin).parent
            actual = {name: sha((package / name).read_bytes()) for name in PIN['knowledgeModulesSha256']}
            require(actual == PIN['knowledgeModulesSha256'], 'BUILD_MISMATCH')
            require(identity(actual) == PIN['backend']['knowledgeFingerprint'], 'BUILD_MISMATCH')
            from orchestrator.pkg import RepoCodeExtractor, link_docs, save_facts
            from orchestrator.pkg.doc_source import read_doc_pages
            from orchestrator.pkg.persistence import extractor_fingerprint, facts_from_dict
            from orchestrator.pkg import embed
            def deny(*_args, **_kwargs):
                raise KnowledgeError('UNSUPPORTED_CAPABILITY')
            if not allow_local_embeddings:
                embed.OnnxEmbedder.embed = deny
                embed.StaticEmbedder.embed = deny
                embed.embedder_for = deny
                embed.default_embedder = lambda: None
            self.extractor_type = RepoCodeExtractor
            self.link_docs = link_docs
            self.read_doc_pages = read_doc_pages
            self.decode_facts = facts_from_dict
            self.save_facts = save_facts
            # JS uses Spine's TypeScript grammar; no separate JavaScript parser.
            parsers = {}
            for name in ('tree-sitter', 'tree-sitter-typescript'):
                try:
                    parsers[name] = importlib.metadata.version(name)
                except importlib.metadata.PackageNotFoundError as exc:
                    raise KnowledgeError('UNSUPPORTED_CAPABILITY') from exc
            self.extraction_profile = {
                'native': extractor_fingerprint(), 'knowledge': PIN['backend'],
                'parsers': parsers, 'python': '.'.join(map(str, sys.version_info[:3]))}
            self.extractor_fingerprint = identity(self.extraction_profile)
            self.identity = dict(PIN['backend'])
            self.python_version = '.'.join(map(str, sys.version_info[:3]))
        except importlib.metadata.PackageNotFoundError as exc:
            raise KnowledgeError('VERSION_MISMATCH') from exc
        except (OSError, ImportError) as exc:
            raise KnowledgeError('BUILD_MISMATCH') from exc

    def extract(self, root: Path):
        extractor = self.extractor_type()
        batch = extractor.extract(root)
        require(not extractor.skipped and extractor.walk_health.clean, 'UNSUPPORTED_CAPABILITY')
        pages = self.read_doc_pages(root)
        return self.link_docs(batch, root, pages=pages), pages
