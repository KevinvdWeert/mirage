"""Keep the saved conversations of the agent server in memory only once.

``langgraph dev`` keeps every conversation in memory and writes it to
``.langgraph_api`` every ten seconds. Reading the state of a conversation makes
a checkpointer with a decoder of its own, and version 0.30.0 of the runtime
builds that one from the files again. That has two effects:

* Every read loads the whole history. A few at the same time, from the
  workspace and a phone, use several GB until the kernel kills the server.
* The copy takes the place of the live data in the list of what is saved, and
  is then thrown away. From the first read on, nothing is saved any more.

A checkpointer that is made while the live one exists therefore starts empty
and is not registered. The runtime gives it the live data right after.

Saving writes a whole file, hundreds of MB after some long runs. So it happens
once a minute and only for what changed, and a write that fails is tried again
instead of ending the saving.

A server that is killed during a run saves that run as running. Nothing works on
it after the restart, but it keeps its conversation busy, and the runtime has no
code that ends it. So it gets the status of a run that failed.
"""

import logging
from collections import defaultdict
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

logger = logging.getLogger(__name__)

SAVE_EVERY_SECONDS = 60


def _mark(store: dict[Any, Any]) -> tuple[Any, ...]:
    """Changes when something was added or removed. Entries are never changed in place."""
    inner = [value for value in list(store.values()) if isinstance(value, dict)]
    deeper = [value for part in inner for value in list(part.values()) if isinstance(value, dict)]
    return (
        len(store),
        next(reversed(store), None),
        sum(map(len, inner)),
        sum(map(len, deeper)),
    )


def _save_changes(store: Any) -> Callable[[], None]:
    write: Callable[[], None] = store.sync
    saved: tuple[Any, ...] | None = None

    def sync() -> None:
        nonlocal saved
        try:
            mark = _mark(store)
            if mark != saved:
                write()
                saved = mark
        except Exception:  # the runtime ends its saving thread on any error
            logger.exception("Could not save the conversations. Trying again later.")

    return sync


def _end_lost_runs(store: dict[str, Any]) -> None:
    """Only right after loading, when this process has not started a run yet."""
    now = datetime.now(UTC)
    lost = [run for run in store.get("runs") or [] if run["status"] == "running"]
    for run in lost:
        run.update(status="error", updated_at=now)
    # A run that still waited for its turn starts by itself.
    waiting = {run["thread_id"] for run in store.get("runs") or [] if run["status"] == "pending"}
    threads = {run["thread_id"] for run in lost} - waiting
    for thread in store.get("threads") or []:
        if thread["thread_id"] in threads and thread["status"] == "busy":
            thread.update(status="interrupted", updated_at=now)
    if lost:
        logger.warning("Ended %d run(s) that a restart of the server cut off.", len(lost))


def load_history_once() -> bool:
    """Change the runtime of this process. False when there is nothing to change."""
    try:
        from langgraph.checkpoint.memory import InMemorySaver as Base  # noqa: PLC0415
        from langgraph_runtime_inmem import _persistence, checkpoint, database  # noqa: PLC0415
    except ImportError:  # another runtime, which keeps its history in a database
        return False
    saver: Any = getattr(checkpoint, "InMemorySaver", None)
    if saver is None or not hasattr(checkpoint, "MEMORY"):
        logger.warning("The agent runtime changed; its saved history is left as it is.")
        return False
    if getattr(saver, "_mirage_loads_once", False):
        return True
    original = saver.__init__

    def init(self: Any, *, serde: Any = None, **kwargs: Any) -> None:
        if checkpoint.MEMORY is None or serde is None:
            original(self, serde=serde, **kwargs)
            for store in (self.storage, self.writes, self.blobs):
                if hasattr(store, "sync"):
                    store.sync = _save_changes(store)
            return
        Base.__init__(self, serde=serde, factory=defaultdict)
        self.filename = checkpoint.MEMORY.filename
        self.latest_iter = None

    load = database.GlobalStore.load

    def load_and_settle(self: Any) -> None:
        load(self)
        _end_lost_runs(self)

    database.GlobalStore.load = load_and_settle
    saver.__init__ = init
    saver._mirage_loads_once = True
    _persistence._flush_interval = SAVE_EVERY_SECONDS
    return True
