"""Frozen Knowledge Contract 2.0.0 validation and identity; no model dependencies."""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path, PureWindowsPath

CONTRACT_DIR = Path(__file__).resolve().parents[2] / 'knowledge'
SCHEMA = json.loads((CONTRACT_DIR / 'knowledge-contract.schema.json').read_text())
PIN = json.loads((CONTRACT_DIR / 'runtime-pin.json').read_text())
MAX_RESPONSE = 256 * 1024
MAX_MANIFEST = 2 * 1024 * 1024
MAX_GRAPH = 128 * 1024 * 1024


class KnowledgeError(Exception):
    """Safe, typed domain error: never include upstream diagnostics or source text."""

    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


def require(condition: bool, code: str = 'INVALID_REQUEST') -> None:
    if not condition:
        raise KnowledgeError(code)


def canonical(value: object) -> bytes:
    """Exact v2 identity encoding; identity numbers are JS-safe integers only."""
    def check(item):
        if item is None or isinstance(item, bool):
            return
        if isinstance(item, int):
            require(abs(item) <= 9007199254740991)
        elif isinstance(item, str):
            require(not any(0xD800 <= ord(c) <= 0xDFFF for c in item))
        elif isinstance(item, list):
            for element in item:
                check(element)
        elif isinstance(item, dict):
            require(all(isinstance(k, str) and k.isascii() for k in item))
            for element in item.values():
                check(element)
        else:
            raise KnowledgeError('INVALID_REQUEST')
    check(value)
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')


def sha(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def identity(value: object) -> str:
    return sha(canonical(value))


def parse(raw: bytes):
    def pairs(rows):
        result = {}
        for key, value in rows:
            require(key not in result)
            result[key] = value
        return result
    try:
        value = json.loads(raw.decode('utf-8'), object_pairs_hook=pairs,
                           parse_constant=lambda _: require(False))
        canonical(value)
        return value
    except (ValueError, UnicodeError, RecursionError, TypeError) as exc:
        raise KnowledgeError('INVALID_REQUEST') from exc


def validate(value: object, definition: str, *, schema: dict | None = None) -> None:
    """Validate the closed schema subset used by the frozen v2 contract.

    Not a general JSON Schema engine. Unknown schema keywords are rejected so a future
    contract cannot silently bypass a rule this validator does not implement.
    """
    definitions = (schema if schema is not None else SCHEMA)['$defs']

    def matches(item, spec):
        try:
            visit(item, spec)
            return True
        except KnowledgeError:
            return False

    def visit(item, spec):
        allowed = {'$ref', 'type', 'const', 'enum', 'anyOf', 'oneOf', 'properties',
                   'required', 'additionalProperties', 'items', 'minItems', 'maxItems',
                   'uniqueItems', 'pattern', 'minLength', 'maxLength', 'minimum', 'maximum'}
        require(not set(spec) - allowed)
        if '$ref' in spec:
            require(spec['$ref'].startswith('#/$defs/'))
            return visit(item, definitions[spec['$ref'].split('/')[-1]])
        if 'const' in spec:
            require(type(item) is type(spec['const']) and item == spec['const'])
        if 'enum' in spec:
            require(any(type(item) is type(v) and item == v for v in spec['enum']))
        for key in ('anyOf', 'oneOf'):
            if key in spec:
                count = sum(matches(item, child) for child in spec[key])
                require(count == 1 if key == 'oneOf' else count > 0)
        kind = spec.get('type')
        types = {'object': dict, 'array': list, 'string': str, 'integer': int,
                 'boolean': bool, 'null': type(None)}
        if kind:
            require(type(item) is types[kind])
        if kind == 'object':
            require(not set(spec.get('required', [])) - set(item))
            props = spec.get('properties', {})
            if spec.get('additionalProperties') is False:
                require(not set(item) - set(props))
            for key, child in item.items():
                if key in props:
                    visit(child, props[key])
        elif kind == 'array':
            require(spec.get('minItems', 0) <= len(item) <= spec.get('maxItems', len(item)))
            if spec.get('uniqueItems'):
                require(len({canonical(v) for v in item}) == len(item))
            for child in item:
                visit(child, spec['items'])
        elif kind == 'string':
            require(spec.get('minLength', 0) <= len(item) <= spec.get('maxLength', len(item)))
            if 'pattern' in spec:
                require(re.search(spec['pattern'], item) is not None)
        elif kind == 'integer':
            require(spec.get('minimum', item) <= item <= spec.get('maximum', item))
    canonical(value)
    visit(value, definitions[definition])


def safe_path(value: str) -> bool:
    return (isinstance(value, str) and bool(value) and len(value) <= 512
            and not value.startswith('/') and not PureWindowsPath(value).drive
            and not any(c in value for c in '\\:?#')
            and not any(ord(c) < 32 for c in value)
            and all(p not in ('', '.', '..') for p in value.split('/')))


def confined(root: Path, handle: str) -> Path:
    require(safe_path(handle), 'SCOPE_DENIED')
    path = root / handle
    # Snapshots admit regular files only, never symlink components (even in-root).
    current = root
    for part in handle.split('/'):
        current = current / part
        require(not current.is_symlink(), 'SCOPE_DENIED')
    require(path.resolve().is_relative_to(root.resolve()), 'SCOPE_DENIED')
    return path


def read_file(root: Path, handle: str, limit: int) -> bytes:
    path = confined(root, handle)
    try:
        require(path.is_file(), 'STALE_SOURCE')
        with path.open('rb') as stream:
            data = stream.read(limit + 1)
        require(len(data) <= limit, 'LIMIT_EXCEEDED')
        return data
    except OSError as exc:
        raise KnowledgeError('STALE_SOURCE') from exc


def check_backend(value: dict) -> None:
    require(value.get('distribution') == 'synaptixs-spine' and value.get('version') == PIN['backend']['version'], 'VERSION_MISMATCH')
    require(value.get('knowledgeFingerprint') == PIN['backend']['knowledgeFingerprint'], 'BUILD_MISMATCH')
