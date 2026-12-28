from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest

_PATH = Path(__file__).resolve().parents[5] / "config" / "usage_limits.py"
_spec = importlib.util.spec_from_file_location("_usage_limits_src", _PATH)
assert _spec and _spec.loader
usage_limits = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(usage_limits)

HEADERS = {
    "Anthropic-Ratelimit-Unified-5h-Utilization": "0.42",
    "anthropic-ratelimit-unified-5h-reset": "1798480800",
    "anthropic-ratelimit-unified-7d-utilization": "0.1",
    "anthropic-ratelimit-unified-grace-7d-utilization": "0.9",
    "anthropic-ratelimit-unified-overage-utilization": "0.8",
    "anthropic-ratelimit-unified-status": "allowed",
    "authorization": "never saved",
}


def test_saves_only_the_limits(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MIRAGE_USAGE_DIR", str(tmp_path))
    usage_limits.remember_limits(HEADERS)
    saved = json.loads((tmp_path / "claude-limits.json").read_text("utf-8"))
    assert saved["limits"] == {
        "5h": {"utilization": 0.42, "reset": 1798480800.0},
        "7d": {"utilization": 0.1},
    }
    assert set(saved) == {"at", "limits"}
    assert [path.name for path in tmp_path.iterdir()] == ["claude-limits.json"]


def test_an_answer_without_limits_keeps_the_last_values(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("MIRAGE_USAGE_DIR", str(tmp_path))
    usage_limits.remember_limits(HEADERS)
    usage_limits.remember_limits({"anthropic-ratelimit-unified-5h-utilization": "unknown"})
    assert (
        json.loads((tmp_path / "claude-limits.json").read_text("utf-8"))["limits"]["5h"][
            "utilization"
        ]
        == 0.42
    )


def test_a_missing_folder_never_breaks_an_answer(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("MIRAGE_USAGE_DIR", str(tmp_path / "missing"))
    usage_limits.remember_limits(HEADERS)
    assert not (tmp_path / "missing").exists()
