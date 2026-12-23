#!/usr/bin/env bash
# Run one command under the shared test lock (the test DB and the e2e ports 8011/5184 are shared by every session).
#   scripts/test-lock.sh <command...>        e.g.  scripts/test-lock.sh npx playwright test
# The lock is a directory holding the PID of this script. A run killed before its trap (TaskStop, a closed session)
# used to leave the lock behind and stall every session. Now a waiter takes the lock over only when the recorded PID
# is gone AND nothing listens on the e2e ports. A lock without a pid file (taken the old `until mkdir` way) is never
# taken over: wait for it or ask the lead.
set -u
L=${ITOPS_TEST_LOCK:-/tmp/itops-test.lock}
PORTS=${ITOPS_TEST_LOCK_PORTS:-8011 5184}
POLL=${ITOPS_TEST_LOCK_POLL:-15}

[ $# -gt 0 ] || { echo "usage: scripts/test-lock.sh <command...>" >&2; exit 2; }
# a second lock inside the first would wait on itself forever (happened 30/11 and 1/12 with gate.sh)
[ -z "${ITOPS_TEST_LOCK_HELD:-}" ] || { echo "✘ already inside the test lock: run the command bare" >&2; exit 2; }

ports_busy() {
  local p args=()
  for p in $PORTS; do args+=(-iTCP:"$p"); done
  lsof -nP "${args[@]}" -sTCP:LISTEN >/dev/null 2>&1
}
# shortcut: a recycled PID makes a dead holder look alive; the lock then waits like before, no harm
stale() {
  local pid
  pid=$(cat "$L/pid" 2>/dev/null) || return 1
  [ -n "$pid" ] && ! ps -p "$pid" >/dev/null 2>&1 && ! ports_busy
}
take_over() {
  find "$L.steal" -maxdepth 0 -mmin +1 -exec rmdir {} \; 2>/dev/null  # a take-over killed mid-way
  mkdir "$L.steal" 2>/dev/null || return 0                             # one waiter at a time
  if stale; then
    echo "test-lock: holder $(cat "$L/pid") is gone and ports are free, taking over $L" >&2
    rm -f "$L/pid"; rmdir "$L" 2>/dev/null
  fi
  rmdir "$L.steal"
}

until mkdir "$L" 2>/dev/null; do
  take_over
  mkdir "$L" 2>/dev/null && break
  sleep "$POLL"
done
echo $$ > "$L/pid"
# release only a lock that is still ours
trap '[ "$(cat "$L/pid" 2>/dev/null)" = "$$" ] && rm -f "$L/pid" && rmdir "$L"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
ITOPS_TEST_LOCK_HELD=1 "$@"
