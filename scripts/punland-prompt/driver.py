"""Pyodide driver that runs Punland's pinned prompt builder in the browser or Node."""

import asyncio
from contextlib import asynccontextmanager
from dataclasses import replace
import json
import sys
import types
from types import SimpleNamespace


class _AnyModule(types.ModuleType):
    """Stub module for unused HTTP/ASGI/DB imports in Punland's backend modules."""

    def __getattr__(self, name: str):
        if name.startswith("__"):
            raise AttributeError(name)
        return type(name, (Exception,), {})


for _mod in ("httpx", "starlette", "starlette.types"):
    sys.modules[_mod] = _AnyModule(_mod)

# bundles.py reads conversations.c.character.type.length to cap character ids.
_saves = types.ModuleType("punland_api.saves")
_saves.conversations = SimpleNamespace(
    c=SimpleNamespace(character=SimpleNamespace(type=SimpleNamespace(length=40)))
)
sys.modules["punland_api.saves"] = _saves

if "/app" not in sys.path:
    sys.path.insert(0, "/app")

import httpx  # noqa: E402
import punland_api.annie as _annie  # noqa: E402
from punland_api.annie import AnnieSheets  # noqa: E402
from punland_api.conversation import Conversation, fire_tool, prepare  # noqa: E402
from punland_api.eligibility import unknown_ids  # noqa: E402
from punland_api.facts import GameFacts, with_names  # noqa: E402

# The backend keeps at most 50 sheets from an Annie export, which drops later characters
# such as third-crow; the synced game's packaged sheets have no such cap.
_annie.MAX_SHEETS = 10**6


class _ExportResponse:
    status_code = 200

    def __init__(self, body: bytes):
        self._body = body

    async def aiter_bytes(self):
        yield self._body


class _ExportClient:
    body: bytes = b""

    def __init__(self, **_kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return False

    @asynccontextmanager
    async def stream(self, *_args, **_kwargs):
        yield _ExportResponse(_ExportClient.body)


httpx.AsyncClient = _ExportClient

_cached_export: str | None = None
_cached_loaded = None


async def _load_export(export_json: str):
    global _cached_export, _cached_loaded
    if export_json != _cached_export or _cached_loaded is None:
        _ExportClient.body = export_json.encode("utf-8")
        _cached_loaded = await AnnieSheets().load_all("preview", "preview")
        _cached_export = export_json
    return _cached_loaded


def _system_and_reply(prompt) -> tuple[str, str]:
    msgs = prompt.npc_messages if prompt.npc_messages is not None else prompt.messages
    system = str(msgs[0]["content"]) if len(msgs) > 0 else ""
    reply = str(msgs[1]["content"]) if len(msgs) > 1 else ""
    return system, reply


async def render(export_json: str, character: str, facts_json: str, reply: str | None) -> str:
    sheets, says, hints = await _load_export(export_json)
    sheet = sheets.get(character)
    if sheet is None:
        raise ValueError(f'Character "{character}" has no improv sheet in the export')
    facts = GameFacts.model_validate(json.loads(facts_json))
    with_names(facts, {k: s.name for k, s in sheets.items()})
    unknown = unknown_ids(facts, says, sheet, hints)
    carrying = frozenset(facts.carrying)
    # Treat None, Pyodide JsNull, and blank strings as the opening turn so Python receives None.
    normalized_reply = reply if isinstance(reply, str) and reply.strip() else None
    prompt = prepare(sheet, Conversation(), normalized_reply, carrying, facts, None, says, hints=hints)
    system, rendered_reply = _system_and_reply(prompt)
    full_lines = system.splitlines()

    deal_lines: dict[str, list[str]] = {}
    for deal in sheet.deals:
        without = replace(sheet, deals=tuple(other for other in sheet.deals if other is not deal))
        other_prompt = prepare(without, Conversation(), normalized_reply, carrying, facts, None, says, hints=hints)
        other_system, _ = _system_and_reply(other_prompt)
        other_lines = set(other_system.splitlines())
        deal_lines[deal.id] = [line for line in full_lines if line.strip() and line not in other_lines]

    return json.dumps(
        {
            "system": system,
            "reply": rendered_reply,
            "tools": [fire_tool(prompt.offered)] if prompt.offered else [],
            "offered": [trigger.id for trigger in prompt.offered],
            "done": prompt.done,
            "unknown": unknown,
            "dealLines": deal_lines,
        },
        sort_keys=True,
    )
