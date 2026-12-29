"""Scope rules against a range of addresses instead of a single one."""

from __future__ import annotations

import pytest

from mirage_core.types.roe import MachineEnforcement, evaluate_target


def _code(target: str, **rules: object) -> str:
    return evaluate_target(target, MachineEnforcement.from_dict(dict(rules))).reason_code


@pytest.mark.parametrize(
    "target",
    [
        "10.0.0.0/24",
        "10.0.0.128/25",
        "10.0.0.7/32",
        "10.0.0.1-50",
        "10.0.0.1-10.0.0.50",
        "10.0.0.*",
        "10.0.0.1,5,9-12",
    ],
)
def test_range_inside_scope_is_allowed(target: str) -> None:
    assert _code(target, in_scope=["10.0.0.0/24"]) == "IN_SCOPE"


@pytest.mark.parametrize(
    "target",
    [
        "10.0.0.0/23",
        "10.0.1.0/24",
        "10.0.0.200-10.0.1.5",
        "10.0.0-1.5",
        "10.0.*.5",
        "10.0.0.50-10.0.0.1",
        "10.0.0.1-300",
        "2001:db8::/64",
    ],
)
def test_range_not_completely_inside_scope_is_refused(target: str) -> None:
    assert _code(target, in_scope=["10.0.0.0/24"]) == "NOT_IN_SCOPE"


def test_ipv6_range_inside_scope_is_allowed() -> None:
    assert _code("2001:db8:0:1::/64", in_scope=["2001:db8::/32"]) == "IN_SCOPE"


@pytest.mark.parametrize("target", ["10.0.0.0/24", "10.0.0.1-50", "10.0.0.*", "10.0.0.4/31"])
def test_range_that_contains_an_excluded_host_is_refused(target: str) -> None:
    scope = {"out_of_scope": ["10.0.0.5"]}
    assert _code(target, **scope) == "OUT_OF_SCOPE"
    assert _code(target, in_scope=["10.0.0.0/24"], **scope) == "OUT_OF_SCOPE"


@pytest.mark.parametrize("target", ["10.0.0.1-4", "10.0.0.6-254", "10.0.0.128/25"])
def test_range_next_to_an_excluded_host_is_allowed(target: str) -> None:
    assert _code(target, in_scope=["10.0.0.0/24"], out_of_scope=["10.0.0.5"]) == "IN_SCOPE"


@pytest.mark.parametrize("target", ["169.254.0.0/16", "0.0.0.0/0"])
def test_range_that_contains_cloud_metadata_is_refused(target: str) -> None:
    assert _code(target, in_scope=[target]) == "FORBIDDEN_DESTINATION"


@pytest.mark.parametrize("kind", ["auto", "cidr", "ip-range", "host"])
def test_declared_type_does_not_change_what_a_network_covers(kind: str) -> None:
    rule = [{"target": "10.0.0.0/24", "type": kind}]
    assert _code("10.0.0.5", in_scope=rule) == "IN_SCOPE"
    assert _code("10.0.1.5", in_scope=rule) == "NOT_IN_SCOPE"
    assert _code("10.0.0.5", out_of_scope=rule) == "OUT_OF_SCOPE"
