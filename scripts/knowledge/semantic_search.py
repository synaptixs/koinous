"""Explicit local-only pinned embeddings; generation and networking stay disabled."""
import json
from pathlib import Path

from contract import require

PIN = json.loads((Path(__file__).resolve().parents[2] / 'knowledge/semantic-runtime.json').read_text())


def runtime(alias, model_directory, vector_directory):
    from orchestrator.pkg.embed import MODELS, embedder_for, verify
    from orchestrator.pkg.symbol_text import RECIPE_VERSION
    from orchestrator.pkg.vector_cache import VectorCache
    require(alias == PIN['alias'], 'UNSUPPORTED_CAPABILITY')
    model_root, cache_root = Path(model_directory), Path(vector_directory)
    require(model_root.is_absolute() and cache_root.is_absolute(), 'SCOPE_DENIED')
    spec = MODELS[alias]
    require((spec.model_id, spec.revision, spec.weights_sha256, spec.vocab_sha256,
             spec.dim, spec.max_tokens, RECIPE_VERSION) ==
            (PIN['modelId'], PIN['revision'], PIN['weightsSha256'], PIN['tokenizerSha256'],
             PIN['dimensions'], PIN['maxTokens'], PIN['recipeVersion']), 'BUILD_MISMATCH')
    verify(spec, model_root)  # Hash both files even on a warm vector cache.
    cache_root.mkdir(parents=True, exist_ok=True, mode=0o700)
    embedder = embedder_for(alias, base=model_root)
    class Counted:
        model_id = embedder.model_id
        sha256 = embedder.sha256
        calls = 0
        texts = 0

        def embed(self, texts):
            self.calls += 1
            self.texts += len(texts)
            return embedder.embed(texts)
    return Counted(), VectorCache(cache_root)
