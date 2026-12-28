"""Read-only view of what Red confirmed, for the Blue Cell."""

from __future__ import annotations

import json
from pathlib import Path

from langchain_core.runnables import RunnableConfig
from langchain_core.tools import tool

_MAX_CHARS = 60_000


@tool
def blue_read_findings(config: RunnableConfig) -> str:
    """Read the findings Red wrote for this engagement, to propose detections and fixes."""
    workspace = (config.get("configurable") or {}).get("workspace_path") or "/workspace"
    root = Path(str(workspace)).resolve()
    findings = []
    remaining = _MAX_CHARS
    for path in sorted((root / "findings").glob("*.md")):
        # A link could point at another engagement or at credentials.
        if path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(root):
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        findings.append(
            {"file": path.name, "text": text[:remaining], "complete": len(text) <= remaining}
        )
        remaining = max(0, remaining - len(text))
    return json.dumps({"findings": findings}, ensure_ascii=False)
