import pytest

from mirage_core.types.roe import MachineEnforcement, evaluate_target, matches_domain_glob


def test_bug_bounty_wildcard_allows_only_direct_subdomains() -> None:
    rules = MachineEnforcement.from_dict(
        {"in_scope": [{"target": "*.anduril.dev", "type": "domain-glob"}]}
    )

    assert evaluate_target("sentry.anduril.dev", rules).allow
    assert not evaluate_target("internal.sentry.anduril.dev", rules).allow


def test_bug_bounty_wildcard_does_not_expand_to_apex_or_lookalike() -> None:
    rules = MachineEnforcement.from_dict(
        {"in_scope": [{"target": "*.anduril.dev", "type": "domain-glob"}]}
    )

    assert not evaluate_target("anduril.dev", rules).allow
    assert not evaluate_target("internal.sentry.anduril.dev.evil.test", rules).allow
    assert not evaluate_target("evil-anduril.dev", rules).allow


def test_explicit_exclusion_overrides_direct_subdomain_wildcard() -> None:
    rules = MachineEnforcement.from_dict(
        {
            "in_scope": [
                {"target": "*.anduril.dev", "type": "domain-glob"},
            ],
            "out_of_scope": [
                {"target": "sentry.anduril.dev", "type": "host"},
            ],
        }
    )

    decision = evaluate_target("sentry.anduril.dev", rules)

    assert not decision.allow
    assert decision.reason_code == "OUT_OF_SCOPE"


def test_root_url_rule_matches_its_host_without_allowing_lookalikes() -> None:
    rules = MachineEnforcement.from_dict(
        {"mode": "enforce", "in_scope": [{"target": "https://mirage.example/", "type": "auto"}]}
    )

    assert evaluate_target("mirage.example", rules).allow
    assert not evaluate_target("other.mirage.example", rules).allow
    assert not evaluate_target("mirage.example.evil.test", rules).allow


def test_path_specific_url_cannot_become_host_wide_scope() -> None:
    rules = MachineEnforcement.from_dict(
        {
            "mode": "enforce",
            "in_scope": [{"target": "https://mirage.example/admin", "type": "auto"}],
        }
    )

    assert not evaluate_target("mirage.example", rules).allow


def test_root_url_exclusion_overrides_host_allow_rule() -> None:
    rules = MachineEnforcement.from_dict(
        {
            "in_scope": [{"target": "mirage.example", "type": "host"}],
            "out_of_scope": [{"target": "https://mirage.example/", "type": "auto"}],
        }
    )

    assert evaluate_target("mirage.example", rules).reason_code == "OUT_OF_SCOPE"


def test_path_url_exclusion_denies_whole_host() -> None:
    rules = MachineEnforcement.from_dict(
        {
            "in_scope": ["mirage.example"],
            "out_of_scope": [{"target": "https://mirage.example/admin", "type": "auto"}],
        }
    )

    assert evaluate_target("mirage.example", rules).reason_code == "OUT_OF_SCOPE"


@pytest.mark.parametrize(
    ("pattern", "host", "allowed"),
    [
        ("*.example.com", "api.example.com", True),
        ("*.example.com", "API.EXAMPLE.COM", True),
        ("*.example.com", "example.com", False),
        ("*.example.com", "a.b.example.com", False),
        ("*.example.com", ".example.com", False),
        ("*.example.com", "api.example.com.evil.test", False),
        ("?.example.com", "a.example.com", True),
        ("?.example.com", "ab.example.com", False),
        ("?.example.com", "..example.com", False),
    ],
)
def test_domain_globs_respect_label_boundaries(pattern: str, host: str, allowed: bool) -> None:
    assert matches_domain_glob(pattern, host) is allowed


def test_deeper_host_requires_explicit_scope() -> None:
    rules = MachineEnforcement.from_dict({"in_scope": ["*.example.com", "a.b.example.com"]})
    assert evaluate_target("a.b.example.com", rules).allow
    assert not evaluate_target("c.b.example.com", rules).allow


def test_exclusion_wildcard_has_the_same_depth_limit() -> None:
    rules = MachineEnforcement.from_dict(
        {
            "in_scope": ["a.example.com", "a.b.example.com"],
            "out_of_scope": ["*.example.com"],
        }
    )
    assert evaluate_target("a.example.com", rules).reason_code == "OUT_OF_SCOPE"
    assert evaluate_target("a.b.example.com", rules).allow


@pytest.mark.parametrize(
    ("pattern", "kind"),
    [
        *[("*.evil.example", kind) for kind in ("auto", "domain-glob", "domain", "host")],
        *[("https://*.evil.example/", kind) for kind in ("auto", "host")],
    ],
)
def test_declared_type_does_not_change_what_a_wildcard_covers(pattern: str, kind: str) -> None:
    entry = [{"target": pattern, "type": kind}]
    excluded = MachineEnforcement.from_dict({"out_of_scope": entry})
    assert evaluate_target("www.evil.example", excluded).reason_code == "OUT_OF_SCOPE"
    assert evaluate_target("evil.example", excluded).allow
    allowed = MachineEnforcement.from_dict({"in_scope": entry})
    assert evaluate_target("www.evil.example", allowed).reason_code == "IN_SCOPE"
    assert evaluate_target("other.example", allowed).reason_code == "NOT_IN_SCOPE"


@pytest.mark.parametrize("kind", ["application", "domain"])
def test_url_with_another_type_excludes_its_host_but_never_allows_it(kind: str) -> None:
    entry = [{"target": "https://app.example/", "type": kind}]
    excluded = MachineEnforcement.from_dict({"out_of_scope": entry})
    assert evaluate_target("app.example", excluded).reason_code == "OUT_OF_SCOPE"
    allowed = MachineEnforcement.from_dict({"in_scope": entry})
    assert evaluate_target("app.example", allowed).reason_code == "NOT_IN_SCOPE"
