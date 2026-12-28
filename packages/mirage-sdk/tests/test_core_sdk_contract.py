"""Contract: every SDK re-export from core is the identical object (`is`).

Plugin authors import from ``mirage_sdk`` expecting the same class /
function objects that live in ``mirage_core``. A silent wrapper or
copy would break ``isinstance`` checks and identity-based registries.

The name list is driven from ``mirage_sdk.__all__`` so a new
re-export automatically enters this contract; the origin map below must
be updated in the same commit (KeyError = missing origin). Symbols that
are deliberately SDK-owned (not re-exports) live in
``_SDK_OWNED_ALLOWLIST`` with a documented reason.

Does not touch the public-API count lock in
``test_sdk_api_stability.py`` (``expected = 30``) — this file adds no
new public names.
"""

from __future__ import annotations

import importlib
from typing import Any

import pytest

import mirage_sdk

# Names in ``mirage_sdk.__all__`` that are NOT re-exports of a core
# object. Each entry must carry a one-line reason.
_SDK_OWNED_ALLOWLIST: frozenset[str] = frozenset(
    {
        # Computed via importlib.metadata for the mirage-sdk
        # distribution; mirrors core's own ``__version__`` pattern but
        # is a distinct string attribute, not a re-export.
        "__version__",
    }
)

# Canonical core module for every re-exported name. Mirrors the import
# block in ``mirage_sdk/__init__.py``; keep them in lockstep.
_CORE_ORIGIN: dict[str, str] = {
    # Protocols (mirage_core.protocols)
    "AgentProtocol": "mirage_core.protocols",
    "BackendProtocol": "mirage_core.protocols",
    "CallbackProtocol": "mirage_core.protocols",
    "LLMProtocol": "mirage_core.protocols",
    "MiddlewareProtocol": "mirage_core.protocols",
    "SandboxProtocol": "mirage_core.protocols",
    "ToolProtocol": "mirage_core.protocols",
    # Slot enum + constants (mirage_core.contracts.slots)
    "MiddlewareSlot": "mirage_core.contracts.slots",
    "SAFETY_CRITICAL_SLOTS": "mirage_core.contracts.slots",
    "SLOTS_PER_ROLE": "mirage_core.contracts.slots",
    # Plugin contributions (mirage_core.contracts.contributions)
    "MiddlewareContribution": "mirage_core.contracts.contributions",
    "PromptContribution": "mirage_core.contracts.contributions",
    "SafetyDeclaration": "mirage_core.contracts.contributions",
    "SubAgentContribution": "mirage_core.contracts.contributions",
    "ToolContribution": "mirage_core.contracts.contributions",
    # Plugin loader (mirage_core.plugin_loader)
    "PluginBundle": "mirage_core.plugin_loader",
    "SubAgentSpec": "mirage_core.plugin_loader",
    "is_bundle_enabled": "mirage_core.plugin_loader",
    # Registries (mirage_core.registry)
    "PluginConflictWarning": "mirage_core.registry",
    "PluginInfo": "mirage_core.registry",
    "PluginRegistry": "mirage_core.registry",
    "RoleRegistry": "mirage_core.registry",
    "RoleResolution": "mirage_core.registry",
    "RoleSpec": "mirage_core.registry",
    "SafetyRegistry": "mirage_core.registry",
    "SkillSourceRegistry": "mirage_core.registry",
}


def _reexport_names() -> list[str]:
    """Public SDK names that must be identical to a core object."""
    return sorted(name for name in mirage_sdk.__all__ if name not in _SDK_OWNED_ALLOWLIST)


def test_allowlist_subset_of_all() -> None:
    """Allowlist entries must actually appear in ``__all__`` (no drift)."""
    unknown = _SDK_OWNED_ALLOWLIST - set(mirage_sdk.__all__)
    assert unknown == set(), (
        f"_SDK_OWNED_ALLOWLIST has names not in mirage_sdk.__all__: {sorted(unknown)}"
    )


def test_origin_map_covers_every_reexport() -> None:
    """Every non-allowlisted ``__all__`` name has a core origin entry."""
    missing = set(_reexport_names()) - set(_CORE_ORIGIN)
    extra = set(_CORE_ORIGIN) - set(_reexport_names())
    assert missing == set(), (
        f"_CORE_ORIGIN missing entries for new SDK re-exports: {sorted(missing)}. "
        f"Add the canonical mirage_core module path (see mirage_sdk/__init__.py)."
    )
    assert extra == set(), (
        f"_CORE_ORIGIN has stale entries not in mirage_sdk.__all__: {sorted(extra)}"
    )


@pytest.mark.parametrize("name", _reexport_names())
def test_sdk_reexport_is_core_identical(name: str) -> None:
    """``mirage_sdk.<name> is mirage_core.<module>.<name>``."""
    origin = _CORE_ORIGIN[name]
    core_mod = importlib.import_module(origin)
    sdk_obj: Any = getattr(mirage_sdk, name)
    core_obj: Any = getattr(core_mod, name)
    assert sdk_obj is core_obj, (
        f"mirage_sdk.{name} is not the identical object as {origin}.{name}. "
        f"SDK must re-export core symbols by reference; if this name is a "
        f"deliberate wrapper, add it to _SDK_OWNED_ALLOWLIST with a reason."
    )
