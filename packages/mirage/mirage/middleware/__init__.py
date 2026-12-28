"""Mirage middleware - custom AgentMiddleware implementations."""

from mirage.middleware.budget import BudgetEnforcementMiddleware
from mirage.middleware.budget_pause import BudgetPauseManager, BudgetPolicy
from mirage.middleware.context_engineering import (
    ModelCapabilities,
    build_cache_optimized_prompt,
    coerce_json_string,
    coerce_nullish,
    handle_hallucinated_tool,
)
from mirage.middleware.engagement import EngagementContextMiddleware
from mirage.middleware.event_logging import EventLogMiddleware
from mirage.middleware.filesystem import FilesystemMiddleware
from mirage.middleware.hitl import (
    DEFAULT_HIGH_IMPACT_POLICY,
    ApprovalDecision,
    ApprovalPolicyRule,
    ApprovalRequest,
    ApprovalTransport,
    FileBackedApprovalTransport,
    HITLApprovalMiddleware,
    InProcessApprovalTransport,
)
from mirage.middleware.kg import KGMiddleware
from mirage.middleware.notifications import (
    SandboxNotificationMiddleware,
)
from mirage.middleware.operator_steering import OperatorSteeringMiddleware
from mirage.middleware.opplan import OPPLANMiddleware
from mirage.middleware.output_bounds import BoundedOutputMiddleware
from mirage.middleware.parallel_dispatch import ParallelDispatchMiddleware
from mirage.middleware.prompt_injection_shield import (
    PromptInjectionShieldMiddleware,
)
from mirage.middleware.roe import (
    RoEEnforcementMiddleware,  # retained compatibility alias
    RoEGuardrailMiddleware,
)
from mirage.middleware.scan_resume import ScanResumeManager
from mirage.middleware.skillogy import SkillogyMiddleware, maybe_install_skillogy
from mirage.middleware.skills import SkillsMiddleware
from mirage.middleware.untrusted_output import UntrustedOutputMiddleware

__all__ = [
    "ApprovalDecision",
    "ApprovalPolicyRule",
    "ApprovalRequest",
    "ApprovalTransport",
    "BudgetEnforcementMiddleware",
    "DEFAULT_HIGH_IMPACT_POLICY",
    "EngagementContextMiddleware",
    "EventLogMiddleware",
    "FileBackedApprovalTransport",
    "FilesystemMiddleware",
    "HITLApprovalMiddleware",
    "InProcessApprovalTransport",
    "KGMiddleware",
    "OPPLANMiddleware",
    "PromptInjectionShieldMiddleware",
    "RoEEnforcementMiddleware",
    "RoEGuardrailMiddleware",
    "OperatorSteeringMiddleware",
    "ParallelDispatchMiddleware",
    "SandboxNotificationMiddleware",
    "SkillogyMiddleware",
    "SkillsMiddleware",
    "UntrustedOutputMiddleware",
    "maybe_install_skillogy",
    "BoundedOutputMiddleware",
    "ScanResumeManager",
    "BudgetPauseManager",
    "BudgetPolicy",
    "ModelCapabilities",
    "coerce_nullish",
    "coerce_json_string",
    "handle_hallucinated_tool",
    "build_cache_optimized_prompt",
]
