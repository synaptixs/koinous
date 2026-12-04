"""Explicit local UKG CLI. No installation, login, research or inference commands."""
from __future__ import annotations

import argparse
from pathlib import Path
import sys
import subprocess
import signal

# Fixed trusted module directory also works with Python -I (no ambient PYTHONPATH).
sys.path.insert(0, str(Path(__file__).resolve().parent))

from backend import SpineBackend
from build import build_snapshot, inspect_repository
from contract import KnowledgeError, canonical, MAX_RESPONSE, require
from worker import Adapter, serve
from spine_import import import_knowledge


def main():
    parser = argparse.ArgumentParser(description='synqo read-only knowledge adapter (Spine3.76.0; no models)')
    commands = parser.add_subparsers(dest='command', required=True)
    build = commands.add_parser('build', help='Create a new snapshot from committed Git objects, outside request processing')
    build.add_argument('--repo', type=Path, required=True)
    build.add_argument('--commit', required=True, help='Exact full commit SHA; no implicit HEAD')
    build.add_argument('--output', type=Path, required=True, help='New snapshot directory outside the source repo')
    build.add_argument('--project', required=True)
    build.add_argument('--repository', required=True)
    build.add_argument('--doc', action='append', default=None, help='Explicit repository Markdown/text path; repeat to replace default docs')
    build.add_argument('--code', action='append', default=None, help='Explicit committed code path; repeat to replace default code scope')
    build.add_argument('--no-docs', action='store_true', help='Explicit code-only snapshot; cannot combine with --doc')
    inspect = commands.add_parser('inspect', help='List committed source choices without building or running code')
    inspect.add_argument('--repo', type=Path, required=True)
    inspect.add_argument('--commit', default='HEAD', help='HEAD or an exact full commit SHA; response freezes the resolved SHA')
    imported = commands.add_parser('import-spine', help='Import an existing generated Spine knowledge folder')
    imported.add_argument('--directory', type=Path, required=True)
    imported.add_argument('--output', type=Path, required=True)
    worker = commands.add_parser('serve', help='Serve only registered immutable snapshots over stdio')
    worker.add_argument('--registry', type=Path, required=True)
    args = parser.parse_args()
    def cancel(_signum, _frame):
        raise KeyboardInterrupt
    previous_signal = signal.signal(signal.SIGTERM, cancel)
    try:
        if args.command == 'inspect':
            sys.stdout.buffer.write(canonical(inspect_repository(args.repo.resolve(), args.commit)) + b'\n')
            return 0
        backend = SpineBackend()
        if args.command == 'import-spine':
            result = import_knowledge(args.directory.absolute(), args.output.absolute(), backend)
            result.pop('report')
            sys.stdout.buffer.write(canonical(result) + b'\n')
        elif args.command == 'build':
            repo, output = args.repo.resolve(), args.output.absolute()
            if output.resolve().is_relative_to(repo):
                raise KnowledgeError('SCOPE_DENIED')
            require(not (args.no_docs and args.doc))
            result = build_snapshot(repo, args.commit, output, args.project, args.repository, backend, [] if args.no_docs else args.doc, args.code)
            # This is ready to save as an operator-owned registry entry, not auto-registration.
            result['packs'] = []
            raw = canonical(result)
            require(len(raw) <= MAX_RESPONSE, 'LIMIT_EXCEEDED')
            sys.stdout.buffer.write(raw + b'\n')
        else:
            serve(Adapter(args.registry.absolute(), backend))
        return 0
    except KnowledgeError as exc:
        print('Knowledge operation refused: ' + exc.code, file=sys.stderr)
        return 2
    except subprocess.TimeoutExpired:
        print('Knowledge operation refused: TIMEOUT', file=sys.stderr)
        return 2
    except (OSError, ValueError, TimeoutError):
        print('Knowledge operation refused: INVALID_REQUEST', file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        return 130
    finally:
        if previous_signal is not None:
            signal.signal(signal.SIGTERM, previous_signal)


if __name__ == '__main__':
    raise SystemExit(main())
