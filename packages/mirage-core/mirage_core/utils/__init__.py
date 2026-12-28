"""Utility modules for the Mirage contract layer.

Pure stdlib + pydantic helpers — config loaders, logging setup. Imported
by the framework (``mirage_core.utils.config``, ``mirage_core.utils.logging``
shims) and freely usable by plugin authors.
"""

from __future__ import annotations

from mirage_core.utils import config, logging

__all__ = ["config", "logging"]
