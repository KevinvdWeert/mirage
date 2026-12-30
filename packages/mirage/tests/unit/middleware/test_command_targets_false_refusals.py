"""Text that only looks like a host must not get a command refused.

Every group has its counterpart: the same shape that does reach a host is
still found. Loosening the guard must never hide a target.
"""

import pytest

from mirage.middleware._command_targets import extract_targets


@pytest.mark.parametrize(
    "command",
    [
        "cd /workspace/recon && sleep 1.1 && ls",
        "for i in 1 2; do sleep 1.5; done",
        "sleep 0.5s",
        "grep -c api main-BLdeXIQF.js",
        "ls *.css; wc -c client.mjs logo.svg font.woff2 report.pdf",
        "find . -name x .map .js",
        "echo The attack surface needs analysis.",
        "echo 12. Next steps, tokens, etc.",
        "TEST_EMAIL=nouser@example.invalid",
        "echo nouser@example.invalid",
    ],
)
def test_text_that_is_no_host_is_no_target(command):
    assert extract_targets(command) == set()


@pytest.mark.parametrize(
    ("command", "host"),
    [
        ("ping 1.1", "1.0.0.1"),
        ("ping 1.1; sleep 1.1", "1.0.0.1"),
        ("nc sleep 1.1 80", "1.0.0.1"),
        ("sleep 1.1 evil.com", "evil.com"),
        ("sleep 1.1.1.1", "1.1.1.1"),
        ("ping evil.zip", "evil.zip"),
        ("ping evil.js.map", "evil.js.map"),
        ("ping evil.com.", "evil.com"),
        ("curl https://evil.com./x", "evil.com"),
        ("nc 2852039166. 80", "169.254.169.254"),
        ("curl http://cdn.js/x", "cdn.js"),
        ("nc dc01.corp 445", "dc01.corp"),
        ("ssh root@test.local", "test.local"),
    ],
)
def test_the_same_shape_that_reaches_a_host_is_still_found(command, host):
    assert host in extract_targets(command)


@pytest.mark.parametrize(
    "command",
    [
        "ping evil.com; ls",
        "ping evil.com;ls",
        "ping evil.com&",
        "(ping evil.com)",
        "x=$(ping evil.com)",
        "x=`ping evil.com`",
        "ping evil.com||true",
        "ping evil.com>out.txt",
    ],
)
def test_a_host_next_to_a_shell_sign_is_found(command):
    assert extract_targets(command) == {"evil.com"}


PYTHON = """python3 << 'EOF'
import urllib.parse
from http.client import HTTPSConnection
import subprocess
if result.returncode == 0:
    for name in r.headers:
        print(name)
{line}
EOF
"""


def test_names_in_python_code_are_no_targets():
    assert extract_targets(PYTHON.format(line="")) == set()
    assert extract_targets("python3 -c 'import os.path\nif r.headers : pass'") == set()


@pytest.mark.parametrize(
    ("line", "host"),
    [
        ('host = "evil.com"', "evil.com"),
        ('host = "r.headers"', "r.headers"),
        ('url = "https://evil.com/x"', "evil.com"),
        ('host = "10.9.8.7"', "10.9.8.7"),
    ],
)
def test_a_host_in_python_code_is_still_found(line, host):
    assert host in extract_targets(PYTHON.format(line=line))


def test_only_code_that_python_runs_counts_as_python():
    assert "evil.com" in extract_targets(PYTHON.format(line="") + "ping evil.com")
    assert "r.headers" in extract_targets(PYTHON.format(line="") + "ping r.headers")
    assert "evil.com" in extract_targets("bash << 'EOF'\nping evil.com\nEOF")
    # What does not parse is not trusted.
    assert "r.headers" in extract_targets("python3 << 'EOF'\nif r.headers :\nEOF")
