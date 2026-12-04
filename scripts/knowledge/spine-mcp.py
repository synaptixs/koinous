"""Synqo-owned launch guard for the unmodified pinned Spine MCP knowledge server."""
import atexit
import json
from pathlib import Path
import os
import socket
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from backend import SpineBackend
from contract import KnowledgeError

backend = SpineBackend()  # exact version/modules before importing the native server
from snapshot_runtime import bind_snapshot
bind_snapshot(backend)
blocked = []
def deny(*_args, **_kwargs):
    blocked.append('network-or-model')
    raise KnowledgeError('UNSUPPORTED_CAPABILITY')
for name in ('connect', 'connect_ex', 'sendto'):
    setattr(socket.socket, name, deny)
socket.create_connection = deny
socket.getaddrinfo = deny
from orchestrator.pkg import embed
embed.OnnxEmbedder.embed = deny
embed.StaticEmbedder.embed = deny
embed.embedder_for = deny
os.environ['SPINE_EMBED_MODEL'] = 'none'
report = os.environ['SYNQO_SPINE_GUARD_REPORT']
@atexit.register
def audit():
    Path(report).write_text(json.dumps({'blockedAttempts': blocked, 'pinVerified': True,
                                     'modelCallsAllowed': False}))
from orchestrator.plugin.server import build_server
build_server(level='pkg').run()
