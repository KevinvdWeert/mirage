"""The saved conversations of the agent server: loaded once, and saved while it runs."""

import os
import subprocess
import sys
from pathlib import Path

import pytest

pytest.importorskip("langgraph_runtime_inmem")

# In a process of its own: the server keeps this state in module globals.
SCRIPT = """
import gc, os
import mirage.server.plugins_api  # what the server loads at its start
from langgraph.checkpoint import memory
from langgraph_runtime_inmem import _persistence, checkpoint

loads = []
load = memory.PersistentDict.load
memory.PersistentDict.load = lambda self: (loads.append(self.filename), load(self))[1]

live = checkpoint.Checkpointer()
live.blobs[("thread", "", "messages", 1)] = ("bytes", b"hello")
at_start = len(loads)
for _ in range(3):
    reader = checkpoint.Checkpointer(unpack_hook=lambda code, data: "own reader")
    assert reader.blobs is live.blobs and reader.storage is live.storage and reader.writes is live.writes
    assert reader.serde is not live.serde
    del reader
gc.collect()
print("loaded again", len(loads) - at_start)

for reference in list(_persistence._stores.values()):
    if (store := reference()) is not None:
        store.sync()
fresh = memory.PersistentDict(filename=live.filename + "3.pckl")
if os.path.exists(fresh.filename):
    load(fresh)
print("saved", dict(fresh) == dict(live.blobs) != {})

writes = []
dump = memory.PersistentDict.dump
memory.PersistentDict.dump = lambda self, file: (writes.append(self.filename[-6:]), dump(self, file))[1]
stores = (live.storage, live.writes, live.blobs)
def flush():
    writes.clear()
    for store in stores:
        store.sync()
    return sorted(writes)
print("unchanged", flush())
live.blobs[("thread", "", "messages", 2)] = ("bytes", b"more")
print("new blob", flush())
live.storage["thread"][""]["c1"] = ("a", "b", None)
live.writes[("thread", "", "c1")][("task", 0)] = ("a", "b", "c", "")
print("new checkpoint", flush())
live.writes[("thread", "", "c1")][("task", 1)] = ("a", "b", "c", "")
print("new write", flush())
memory.PersistentDict.dump = lambda self, file: 1 / 0
live.blobs[("thread", "", "messages", 3)] = ("bytes", b"disk full")
flush()
memory.PersistentDict.dump = dump
live.blobs.sync()
load(fresh)
print("after a failed write", len(fresh) == 3)
print("every", _persistence._flush_interval)
"""


def python(script: str, cwd: Path) -> subprocess.CompletedProcess[str]:
    env = {
        **os.environ,
        "DATABASE_URI": ":memory:",
        "REDIS_URI": "fake",
        "LANGGRAPH_RUNTIME_EDITION": "inmem",
        "LANGSMITH_TRACING": "false",
    }
    return subprocess.run(
        [sys.executable, "-c", script],
        cwd=cwd,
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )


@pytest.fixture(scope="module")
def output(tmp_path_factory: pytest.TempPathFactory) -> str:
    done = python(SCRIPT, tmp_path_factory.mktemp("server"))
    assert done.returncode == 0, done.stderr[-2000:]
    return done.stdout


def test_reading_a_conversation_does_not_load_the_history_again(output: str) -> None:
    assert "loaded again 0" in output


def test_a_read_does_not_stop_the_saving(output: str) -> None:
    assert "saved True" in output


def test_only_what_changed_is_written(output: str) -> None:
    assert "unchanged []" in output
    assert "new blob ['3.pckl']" in output
    assert "new checkpoint ['1.pckl', '2.pckl']" in output
    assert "new write ['2.pckl']" in output
    assert "every 60" in output


def test_a_failed_write_is_tried_again(output: str) -> None:
    assert "after a failed write True" in output


# The first process is killed during a run, the second one starts with what it saved.
CRASHED = """
import asyncio, os, uuid
from datetime import UTC, datetime
import mirage.server.plugins_api
from langgraph_runtime_inmem import database

busy, queued, done = (uuid.UUID(int=n) for n in (1, 2, 3))
old = datetime(2026, 1, 1, tzinfo=UTC)
if not os.path.exists(database.OPS_FILENAME):
    os.makedirs(".langgraph_api", exist_ok=True)
    store = database.GLOBAL_STORE
    run = lambda thread, status: {"run_id": uuid.uuid4(), "thread_id": thread, "status": status, "updated_at": old}
    store["threads"] = [{"thread_id": t, "status": s, "updated_at": old} for t, s in ((busy, "busy"), (queued, "busy"), (done, "idle"))]
    store["runs"] = [run(busy, "success"), run(busy, "running"), run(queued, "running"), run(queued, "pending"), run(done, "success")]
    store.sync()
    os._exit(9)
asyncio.run(database.start_pool())
name = {busy: "busy", queued: "queued", done: "done"}
for r in database.GLOBAL_STORE["runs"]:
    print("run", name[r["thread_id"]], r["status"], "now" if r["updated_at"] > old else "old")
for t in database.GLOBAL_STORE["threads"]:
    print("thread", name[t["thread_id"]], t["status"], flush=True)
os._exit(0)
"""


def test_a_run_that_a_crash_cut_off_does_not_stay_busy(tmp_path: Path) -> None:
    assert python(CRASHED, tmp_path).returncode == 9
    second = python(CRASHED, tmp_path)
    assert second.returncode == 0, second.stderr[-2000:]
    lines = [line for line in second.stdout.splitlines() if line.split(" ")[0] in ("run", "thread")]
    assert lines == [
        "run busy success old",
        "run busy error now",
        "run queued error now",
        "run queued pending old",
        "run done success old",
        "thread busy interrupted",
        "thread queued busy",
        "thread done idle",
    ]
