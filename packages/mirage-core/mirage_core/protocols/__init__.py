"""Plugin-author Protocols for the Mirage contract layer.

Each Protocol declares the duck-type interface plugin authors must
implement to contribute a tool, middleware, callback, etc. Decorated
with ``@runtime_checkable`` so ``isinstance(obj, MiddlewareProtocol)``
works at runtime; static type checkers verify shape at plugin compile
time.

Submodules:

  * ``backend``    — deepagents-style filesystem backend
  * ``middleware`` — langchain agent middleware
  * ``tool``       — langchain ``@tool``-style callable
  * ``callback``   — langchain ``BaseCallbackHandler``
  * ``llm``        — bound language model
  * ``sandbox``    — sandbox transport (HTTPSandbox or equivalent)
  * ``agent``      — compiled agent / sub-agent

All Protocols ship in this contract layer so plugin authors can
declare conformance without depending on the framework runtime.
"""

from __future__ import annotations

from mirage_core.protocols.agent import AgentProtocol
from mirage_core.protocols.backend import BackendProtocol
from mirage_core.protocols.callback import CallbackProtocol
from mirage_core.protocols.coverage import CoverageAdapterProtocol
from mirage_core.protocols.event_store import EventStoreProtocol
from mirage_core.protocols.llm import LLMProtocol
from mirage_core.protocols.middleware import MiddlewareProtocol
from mirage_core.protocols.sandbox import SandboxProtocol
from mirage_core.protocols.tool import ToolProtocol

__all__ = [
    "AgentProtocol",
    "BackendProtocol",
    "CallbackProtocol",
    "CoverageAdapterProtocol",
    "EventStoreProtocol",
    "LLMProtocol",
    "MiddlewareProtocol",
    "SandboxProtocol",
    "ToolProtocol",
]
