"""Stability snapshot — every public ``mirage-core`` name imports.

Locks in the public surface so accidental removal / rename fails CI.
Spec §6.1 enumerates the SemVer-stable surface plugin authors and
downstream consumers can rely on at v1.0; this test asserts each
listed name is importable from its declared module.

To intentionally remove or rename a public name:
  1. Update this manifest in the same commit
  2. Update the CHANGELOG (and migration guide if the rename breaks
     callers)
  3. Bump the major version if at 1.0+
"""

from __future__ import annotations

import importlib
from typing import Any

import pytest

# (module, name) pairs. Every entry must resolve to an importable
# attribute. Reorganize by category for readability.
CORE_PUBLIC_API: tuple[tuple[str, str], ...] = (
    # mirage_core.types.engagement
    ("mirage_core.types.engagement", "RoE"),
    ("mirage_core.types.engagement", "OPPLAN"),
    ("mirage_core.types.engagement", "Finding"),
    ("mirage_core.types.engagement", "Evidence"),
    ("mirage_core.types.engagement", "Objective"),
    ("mirage_core.types.engagement", "AttackPath"),
    ("mirage_core.types.engagement", "ObjectivePhase"),
    ("mirage_core.types.engagement", "ObjectiveStatus"),
    ("mirage_core.types.engagement", "OpsecLevel"),
    ("mirage_core.types.engagement", "C2Tier"),
    ("mirage_core.types.engagement", "FindingSeverity"),
    ("mirage_core.types.engagement", "FindingConfidence"),
    ("mirage_core.types.engagement", "RemediationPriority"),
    ("mirage_core.types.engagement", "EngagementType"),
    ("mirage_core.types.engagement", "ScopeEntry"),
    ("mirage_core.types.engagement", "EscalationContact"),
    # mirage_core.types.llm
    ("mirage_core.types.llm", "Tier"),
    ("mirage_core.types.llm", "AuthMethod"),
    ("mirage_core.types.llm", "ModelProfile"),
    ("mirage_core.types.llm", "Credentials"),
    ("mirage_core.types.llm", "ProxyConfig"),
    ("mirage_core.types.llm", "ModelAssignment"),
    ("mirage_core.types.llm", "LLMModelMapping"),
    # mirage_core.types.kg
    ("mirage_core.types.kg", "Node"),
    ("mirage_core.types.kg", "Edge"),
    ("mirage_core.types.kg", "NodeKind"),
    ("mirage_core.types.kg", "EdgeKind"),
    ("mirage_core.types.kg", "Severity"),
    ("mirage_core.types.kg", "KnowledgeGraph"),
    # mirage_core.types.roe — machine-readable RoE enforcement schema
    ("mirage_core.types.roe", "ScopeRule"),
    ("mirage_core.types.roe", "MachineEnforcement"),
    ("mirage_core.types.roe", "Decision"),
    ("mirage_core.types.roe", "evaluate_target"),
    ("mirage_core.types.roe", "evaluate_command"),
    # mirage_core.types.ocsf_event — AutoBot normalized event envelope
    ("mirage_core.types.ocsf_event", "OcsfEvent"),
    ("mirage_core.types.ocsf_event", "SignalType"),
    ("mirage_core.types.ocsf_event", "SeverityId"),
    ("mirage_core.types.ocsf_event", "Observable"),
    ("mirage_core.types.ocsf_event", "Metadata"),
    ("mirage_core.types.ocsf_event", "PROMOTED_FIELDS"),
    # mirage_core.types.event_store — event store query contract value types
    ("mirage_core.types.event_store", "EventPage"),
    ("mirage_core.types.event_store", "SourceInfo"),
    ("mirage_core.types.event_store", "StoreMetrics"),
    ("mirage_core.types.event_store", "IngestResult"),
    ("mirage_core.types.event_store", "SEARCHABLE_FIELDS"),
    # mirage_core.protocols
    ("mirage_core.protocols", "BackendProtocol"),
    ("mirage_core.protocols", "MiddlewareProtocol"),
    ("mirage_core.protocols", "ToolProtocol"),
    ("mirage_core.protocols", "CallbackProtocol"),
    ("mirage_core.protocols", "LLMProtocol"),
    ("mirage_core.protocols", "SandboxProtocol"),
    ("mirage_core.protocols", "AgentProtocol"),
    ("mirage_core.protocols", "EventStoreProtocol"),
    ("mirage_core.protocols", "CoverageAdapterProtocol"),
    # mirage_core.contracts.slots
    ("mirage_core.contracts.slots", "MiddlewareSlot"),
    ("mirage_core.contracts.slots", "SAFETY_CRITICAL_SLOTS"),
    ("mirage_core.contracts.slots", "SLOTS_PER_ROLE"),
    # mirage_core.contracts.contributions
    ("mirage_core.contracts.contributions", "ToolContribution"),
    ("mirage_core.contracts.contributions", "MiddlewareContribution"),
    ("mirage_core.contracts.contributions", "PromptContribution"),
    ("mirage_core.contracts.contributions", "SubAgentContribution"),
    ("mirage_core.contracts.contributions", "SafetyDeclaration"),
    # mirage_core.registry
    ("mirage_core.registry", "PluginRegistry"),
    ("mirage_core.registry", "PluginInfo"),
    ("mirage_core.registry", "PluginConflictWarning"),
    ("mirage_core.registry", "RoleRegistry"),
    ("mirage_core.registry", "RoleSpec"),
    ("mirage_core.registry", "RoleResolution"),
    ("mirage_core.registry", "MiddlewareInfo"),
    ("mirage_core.registry", "ToolInfo"),
    ("mirage_core.registry", "OverrideInfo"),
    ("mirage_core.registry", "SafetyRegistry"),
    ("mirage_core.registry", "SkillSourceRegistry"),
    # mirage_core.plugin_loader (still here for back-compat;
    # contracts will eventually split into contracts/, registry/ per
    # spec §9.1 but the public symbol set stays the same).
    ("mirage_core.plugin_loader", "PluginBundle"),
    ("mirage_core.plugin_loader", "SubAgentSpec"),
    ("mirage_core.plugin_loader", "is_bundle_enabled"),
    ("mirage_core.plugin_loader", "load_plugin_tools"),
    ("mirage_core.plugin_loader", "load_plugin_middleware"),
    ("mirage_core.plugin_loader", "load_plugin_callbacks"),
    ("mirage_core.plugin_loader", "load_plugin_skill_sources"),
    ("mirage_core.plugin_loader", "load_subagents_for_parent"),
    ("mirage_core.plugin_loader", "load_plugin_agents"),
    # mirage_core.utils
    ("mirage_core.utils.config", "MirageConfig"),
    ("mirage_core.utils.config", "LLMConfig"),
    ("mirage_core.utils.config", "load_config"),
    ("mirage_core.utils.logging", "configure_logging"),
    ("mirage_core.utils.logging", "get_logger"),
)


@pytest.mark.parametrize(("module_name", "attr"), CORE_PUBLIC_API)
def test_public_name_importable(module_name: str, attr: str) -> None:
    """Each (module, name) in the manifest must resolve.

    Failures indicate accidental removal or rename — fix the
    implementation, or update both this manifest and the CHANGELOG
    in the same commit.
    """
    module = importlib.import_module(module_name)
    value: Any = getattr(module, attr, None)
    assert value is not None, (
        f"{module_name}.{attr} returned None — accidental removal? "
        f"If intentional, update this manifest + CHANGELOG together."
    )


def test_manifest_count_unchanged() -> None:
    """Snapshot the manifest size so silent drift surfaces.

    Bumping the count is fine in either direction — the test
    documents the intentional change in the diff. Lowering without
    a major-version bump is an audit signal.
    """
    # Update this number deliberately when adding/removing public names.
    # 2026-10-22: 75 -> 74, EnforcementMode removed (legacy audit/warn/enforce
    # modes retired; RoE now always fail-closed enforce). See CHANGELOG.
    # 2026-10-23: 74 -> 80, AutoBot OcsfEvent envelope added (OcsfEvent,
    # SignalType, SeverityId, Observable, Metadata, PROMOTED_FIELDS). See CHANGELOG.
    # 2026-10-23: 80 -> 86, AutoBot event-store query contract added
    # (EventStoreProtocol + EventPage, SourceInfo, StoreMetrics, IngestResult,
    # SEARCHABLE_FIELDS). See CHANGELOG.
    # 2026-10-23: 86 -> 87, AutoBot CoverageAdapterProtocol added. See CHANGELOG.
    expected = 87
    actual = len(CORE_PUBLIC_API)
    assert actual == expected, (
        f"CORE_PUBLIC_API has {actual} entries, expected {expected}. "
        f"If intentional, bump this number AND update the CHANGELOG."
    )
