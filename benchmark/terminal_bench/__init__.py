"""Canonical Harbor entry point for the Terminal-Bench adapter."""

import os

# Set the single-component guard before importing the Mirage agent.
os.environ.setdefault("MIRAGE_SKIP_BOOT", "1")

from benchmark.terminal_bench.agent import MirageTerminalBenchAgent  # noqa: E402

__all__ = ["MirageTerminalBenchAgent"]
