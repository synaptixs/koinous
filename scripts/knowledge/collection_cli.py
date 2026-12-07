"""Fixed local collection commands; no arbitrary tools, network or generative execution."""
import json
from pathlib import Path
import signal
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from backend import SpineBackend
from worker import Adapter
from contract import KnowledgeError, canonical, require
import complete_ranking


def main():
    signal.signal(signal.SIGTERM, lambda *_args: (_ for _ in ()).throw(KeyboardInterrupt()))
    try:
        raw = sys.stdin.buffer.read(128 * 1024 + 1); require(len(raw) <= 128 * 1024, 'LIMIT_EXCEEDED')
        value = json.loads(raw)
        semantic = value.get('semantic', 'none')
        enabled = value.get('action') == 'search' and semantic != 'none'
        backend = SpineBackend(allow_local_embeddings=enabled); adapter = Adapter(Path(value['registry']), backend)
        snapshot = adapter.snapshots.get(value['snapshotId']); require(snapshot is not None, 'SCOPE_DENIED')
        directory = Path(value['directory']); require(directory.is_absolute() and directory.is_dir() and not directory.is_symlink(), 'SCOPE_DENIED')
        action = value['action']
        if action == 'search':
            query = value['query']; require(isinstance(query, str) and 0 < len(query.strip()) <= 6000)
            embedding = cache = None
            if enabled:
                from semantic_search import runtime
                try:
                    embedding, cache = runtime(semantic, value['modelDirectory'], value['vectorDirectory'])
                except Exception as exc:
                    raise KnowledgeError('EMBEDDING_UNAVAILABLE') from exc
            result = complete_ranking.create(snapshot, query, directory, embedding=embedding, vector_cache=cache)
        else:
            data = complete_ranking.load_collection(directory, value['collectionId'], snapshot)
            if action == 'item':
                result = complete_ranking.item(snapshot, data, value['nativeEntityId'])
            elif action == 'pack':
                require(value['purpose'] in {'idea', 'enhancement', 'gap', 'issue'})
                result = complete_ranking.pack(snapshot, data, value['purpose'])
            elif action == 'export':
                result = complete_ranking.export(snapshot, data, directory)
            else:
                raise KnowledgeError('INVALID_REQUEST')
        output = canonical({'result': result}); require(len(output) <= 16 * 1024 * 1024, 'LIMIT_EXCEEDED')
        sys.stdout.buffer.write(output + b'\n')
        return 0
    except KnowledgeError as error:
        sys.stdout.buffer.write(canonical({'error': error.code}) + b'\n'); return 2
    except KeyboardInterrupt:
        return 130
    except Exception:
        sys.stdout.buffer.write(canonical({'error': 'INVALID_REQUEST'}) + b'\n'); return 2


if __name__ == '__main__':
    raise SystemExit(main())
