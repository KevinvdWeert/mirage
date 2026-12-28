"""Stability snapshot — every public ``mirage-sdk`` name imports.

Spec §6.3 lists the SDK single-import surface that plugin authors
rely on. This test locks in the 23 stable symbols + the testing
fakes so a removed re-export fails CI.

See ``packages/mirage-core/tests/test_public_api_stability.py``
for the corresponding core-layer snapshot.
"""

from __future__ import annotations

import importlib
from typing import Any

import pytest

SDK_PUBLIC_API: tuple[tuple[str, str], ...] = (
    # Protocols (7)
    ("mirage_sdk", "BackendProtocol"),
    ("mirage_sdk", "MiddlewareProtocol"),
    ("mirage_sdk", "ToolProtocol"),
    ("mirage_sdk", "CallbackProtocol"),
    ("mirage_sdk", "LLMProtocol"),
    ("mirage_sdk", "SandboxProtocol"),
    ("mirage_sdk", "AgentProtocol"),
    # Slot enum + constants (3)
    ("mirage_sdk", "MiddlewareSlot"),
    ("mirage_sdk", "SAFETY_CRITICAL_SLOTS"),
    ("mirage_sdk", "SLOTS_PER_ROLE"),
    # Focused contributions (5)
    ("mirage_sdk", "ToolContribution"),
    ("mirage_sdk", "MiddlewareContribution"),
    ("mirage_sdk", "PromptContribution"),
    ("mirage_sdk", "SubAgentContribution"),
    ("mirage_sdk", "SafetyDeclaration"),
    # Plugin loader (3)
    ("mirage_sdk", "PluginBundle"),
    ("mirage_sdk", "SubAgentSpec"),
    ("mirage_sdk", "is_bundle_enabled"),
    # Registry (8)
    ("mirage_sdk", "PluginRegistry"),
    ("mirage_sdk", "PluginInfo"),
    ("mirage_sdk", "PluginConflictWarning"),
    ("mirage_sdk", "RoleRegistry"),
    ("mirage_sdk", "RoleSpec"),
    ("mirage_sdk", "RoleResolution"),
    ("mirage_sdk", "SafetyRegistry"),
    ("mirage_sdk", "SkillSourceRegistry"),
    # Testing fakes (3)
    ("mirage_sdk.testing", "FakeBackend"),
    ("mirage_sdk.testing", "FakeLLM"),
    ("mirage_sdk.testing", "FakeSandbox"),
    # Scaffold entry (CLI also wired via [project.scripts])
    ("mirage_sdk.scaffold", "app"),
)


@pytest.mark.parametrize(("module_name", "attr"), SDK_PUBLIC_API)
def test_sdk_public_name_importable(module_name: str, attr: str) -> None:
    module = importlib.import_module(module_name)
    value: Any = getattr(module, attr, None)
    assert value is not None, (
        f"{module_name}.{attr} returned None — accidental removal? "
        f"If intentional, update this manifest + CHANGELOG together."
    )


def test_sdk_manifest_count_unchanged() -> None:
    """Snapshot the manifest size."""
    expected = 30
    actual = len(SDK_PUBLIC_API)
    assert actual == expected, (
        f"SDK_PUBLIC_API has {actual} entries, expected {expected}. "
        f"If intentional, bump this number AND update the CHANGELOG."
    )
