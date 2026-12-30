"""The saved conversations of the agent server: loaded once, and saved while it runs."""

import os
import subprocess
import sys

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


@pytest.fixture(scope="module")
def output(tmp_path_factory: pytest.TempPathFactory) -> str:
    env = {
        **os.environ,
        "DATABASE_URI": ":memory:",
        "REDIS_URI": "fake",
        "LANGGRAPH_RUNTIME_EDITION": "inmem",
        "LANGSMITH_TRACING": "false",
    }
    done = subprocess.run(
        [sys.executable, "-c", SCRIPT],
        cwd=tmp_path_factory.mktemp("server"),
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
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
