"""scripts/test-lock.sh: the shared test lock records its holder and is taken over only from a dead one."""

import os
import socket
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[3] / "scripts" / "test-lock.sh"


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _env(lock: Path, ports: str) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if k != "ITOPS_TEST_LOCK_HELD"}
    env.update(ITOPS_TEST_LOCK=str(lock), ITOPS_TEST_LOCK_PORTS=ports, ITOPS_TEST_LOCK_POLL="0.1")
    return env


def run(
    lock: Path, *cmd: str, ports: str | None = None, timeout: float = 10
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(  # noqa: S603
        ["bash", str(SCRIPT), *cmd],  # noqa: S607
        env=_env(lock, ports or str(_free_port())),
        capture_output=True,
        text=True,
        timeout=timeout,
    )


def dead_pid() -> int:
    p = subprocess.Popen(["true"])  # noqa: S607
    p.wait()
    return p.pid


def test_runs_the_command_holding_the_lock_then_releases_it(tmp_path: Path) -> None:
    lock = tmp_path / "lock"
    r = run(lock, "bash", "-c", 'cat "$ITOPS_TEST_LOCK/pid"; exit 3')
    assert r.returncode == 3
    assert r.stdout.strip().isdigit()
    assert not lock.exists()


def test_takes_over_a_lock_whose_holder_is_dead(tmp_path: Path) -> None:
    lock = tmp_path / "lock"
    lock.mkdir()
    (lock / "pid").write_text(f"{dead_pid()}\n")
    r = run(lock, "true")
    assert r.returncode == 0, r.stderr
    assert "taking over" in r.stderr
    assert not lock.exists()


def test_waits_while_the_holder_is_alive(tmp_path: Path) -> None:
    lock = tmp_path / "lock"
    lock.mkdir()
    (lock / "pid").write_text(f"{os.getpid()}\n")
    with pytest.raises(subprocess.TimeoutExpired):
        run(lock, "true", timeout=1)
    assert (lock / "pid").read_text().strip() == str(os.getpid())


def test_waits_while_an_e2e_port_is_still_listening(tmp_path: Path) -> None:
    lock = tmp_path / "lock"
    lock.mkdir()
    (lock / "pid").write_text(f"{dead_pid()}\n")
    with socket.socket() as srv:
        srv.bind(("127.0.0.1", 0))
        srv.listen()
        with pytest.raises(subprocess.TimeoutExpired):
            run(lock, "true", ports=str(srv.getsockname()[1]), timeout=1.5)
    assert lock.exists()


def test_never_takes_over_an_old_style_lock_without_a_pid(tmp_path: Path) -> None:
    lock = tmp_path / "lock"
    lock.mkdir()
    with pytest.raises(subprocess.TimeoutExpired):
        run(lock, "true", timeout=1)
    assert lock.exists()


def test_refuses_to_nest_inside_the_lock(tmp_path: Path) -> None:
    lock = tmp_path / "lock"
    r = run(lock, "bash", str(SCRIPT), "true")
    assert r.returncode == 2
    assert "already inside" in r.stderr
    assert not lock.exists()
