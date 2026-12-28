"""Keep how much of the Claude subscription limits is used.

Anthropic reports this in the headers of every answer. Saving the latest values
lets the workspace show them without extra requests and without the token.
"""

from __future__ import annotations

import json
import os
import re
import time
from collections.abc import Mapping
from pathlib import Path

_HEADER = re.compile(r"^anthropic-ratelimit-unified-(\d+[hd](?:_[a-z0-9]+)*)-(utilization|reset)$")


def read_limits(headers: Mapping[str, str]) -> dict[str, dict[str, float]]:
    """Per window ("5h", "7d"): the used fraction and when it starts again."""
    limits: dict[str, dict[str, float]] = {}
    for name, value in headers.items():
        match = _HEADER.match(name.lower())
        if not match:
            continue
        try:
            limits.setdefault(match[1], {})[match[2]] = float(value)
        except ValueError:
            continue
    return {window: values for window, values in limits.items() if "utilization" in values}


def remember_limits(headers: Mapping[str, str]) -> None:
    """Save the limits. Never let bookkeeping break an answer."""
    limits = read_limits(headers)
    folder = Path(os.environ.get("MIRAGE_USAGE_DIR", "/usage"))
    if not limits or not folder.is_dir():
        return
    target = folder / "claude-limits.json"
    draft = folder / f".claude-limits.{os.getpid()}.tmp"
    try:
        draft.write_text(json.dumps({"at": time.time(), "limits": limits}), encoding="utf-8")
        draft.chmod(0o644)
        draft.replace(target)
    except OSError:
        return
