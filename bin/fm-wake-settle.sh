#!/usr/bin/env bash
# fm-wake-settle.sh - acknowledge queued wake rows that need no main turn.
#
# Usage: fm-wake-settle.sh [--cleanup] [--check]
#        fm-wake-settle.sh --hold-check
#
# --check only classifies: exit 0 when the queue would settle, 1 when not.
# --cleanup also tears down, first, the task of every merge-landed row whose
# record still exists, by running bin/fm-teardown.sh <task> unforced under
# FM_SUPERVISION_HOST_CLEANUP_TIMEOUT seconds (default 300); with --check it
# only asks whether every row would settle once those teardowns succeed. A
# refused or timed-out teardown prints "cleanup-refused <task>: <first line>",
# leaves every row queued, and exits 1; the task stays main's to handle.
# --hold-check classifies for batching and acknowledges nothing: exit 0 when the
# queue holds rows and every one is non-urgent (a captain inbox note, a merge
# landed, a stale row, a rearm-resurface or inactive-outcome row, or a signal
# whose task's newest status line is done, working, or paused and that is not a
# needs-decision signal), 1 otherwise. A heartbeat, any other check, a blocked,
# failed, needs-decision, or unreadable signal, or an unknown row is urgent.
#
# Exit 0 when the queue holds rows and every one is already settled and has been
# acknowledged through bin/fm-wake-drain.sh's own main acknowledgement; exit 1,
# touching nothing, when the queue is empty or any row still needs a person or
# is unreadable; exit 2 when the acknowledgement itself failed.
# Prints "settled <n> row(s) through <seq>" on success.
#
# A row is settled only by a deterministic record that proves main has nothing
# left to do for it:
#   check: merge landed: <id> <url>   the task's record is gone (teardown ran)
#   check inactive-outcome:<fp>       its receipt is already presented, or the
#                                     same task, state, and PR were presented
#   check rearm-resurface             a bare label; the rows it announces are
#                                     judged on their own
#   check inbox:<id>                  a deck note whose option is Dropped for a
#                                     task with no live record, itself or under
#                                     any dash-cut prefix; the note is moved to
#                                     handled once its row is acknowledged
# Every other row - any other captain inbox note, a ready PR, a decision, a
# failure, a signal, a stale or heartbeat row - is never settled here.
# The supervision host (bin/fm-supervision-host.sh) calls this for an attended
# close whose wake lines are all of those kinds; docs/supervision-host.md owns
# that contract.
set -u

SCRIPT_DIR="$(d=${BASH_SOURCE[0]%/*}; [ "$d" != "${BASH_SOURCE[0]}" ] || d=.; cd "${d:-/}" && pwd)"
# shellcheck source=bin/fm-wake-lib.sh
. "$SCRIPT_DIR/fm-wake-lib.sh"
# shellcheck source=bin/fm-timeout-lib.sh
. "$SCRIPT_DIR/fm-timeout-lib.sh"

CHECK=0
CLEANUP=0
HOLD=0
for arg in "$@"; do
  case "$arg" in
    --check) CHECK=1 ;;
    --cleanup) CLEANUP=1 ;;
    --hold-check) HOLD=1 ;;
    *) echo "usage: fm-wake-settle.sh [--cleanup] [--check] | --hold-check" >&2; exit 64 ;;
  esac
done

OUTCOMES="$STATE/terminal-outcomes"
INBOX_DIR="$STATE/inbox"
# Notes whose rows settled, moved to handled once the queue is acknowledged.
SETTLED_NOTES=
# --cleanup: a merge row whose task record still exists counts as settled.
CLEANABLE=0

# True when a presented receipt already covers this child, state, and PR.
presented_pr() { # <child> <state> <pr>
  local f
  [ -n "$3" ] && [ -d "$OUTCOMES" ] || return 1
  for f in "$OUTCOMES"/*.presented; do
    [ -f "$f" ] || continue
    grep -qxF "task_id=$1" "$f" && grep -qxF "state=$2" "$f" && grep -qxF "pr=$3" "$f" && return 0
  done
  return 1
}

# True when the task, or any prefix of it cut at a dash, has a live record: a
# worker's -spec-approval, -tests-approval, or -test-change decision names its
# worker's task plus a suffix.
task_live() { # <task>
  local t=$1
  while :; do
    [ ! -e "$STATE/$t.meta" ] || return 0
    case "$t" in *-*) t=${t%-*} ;; *) return 1 ;; esac
  done
}

# A deck note that records a dropped decision for a task nobody runs any more
# needs nothing from main: the deck already recorded the answer.
dropped_note() { # <note id>
  local note=$INBOX_DIR/$1.note body task
  case "$1" in ''|*[!A-Za-z0-9._-]*) return 1 ;; esac
  [ -f "$note" ] || return 1
  body=$(sed '1,/^--$/d' "$note" 2>/dev/null) || return 1
  task=$(printf '%s\n' "$body" | sed -n '1s/^The owner answered the decision held on backlog item \([A-Za-z0-9._-]*\) from .*/\1/p')
  [ -n "$task" ] || return 1
  [ "$(printf '%s\n' "$body" | sed -n '/^Option or reply: /{p;q;}')" = "Option or reply: Dropped" ] || return 1
  ! task_live "$task"
}

settled_row() { # <kind> <key> <payload>
  local id child state pr
  [ "$1" = check ] || return 1
  case "$2" in
    rearm-resurface) return 0 ;;
    merged-*)
      # The key is merged-<id>-<url>; the payload names the id on its own.
      id=$(printf '%s\n' "$3" | sed -n 's/^check: merge landed: \([^ ]*\) .*/\1/p')
      case "$id" in ''|*[!A-Za-z0-9._-]*) return 1 ;; esac
      [ ! -e "$STATE/$id.meta" ] || [ "$CLEANABLE" -eq 1 ]
      ;;
    inactive-outcome:*)
      [ -f "$OUTCOMES/${2#inactive-outcome:}.presented" ] && return 0
      child=$(printf '%s\n' "$3" | sed -n 's/.* child=\([^ ]*\).*/\1/p')
      state=$(printf '%s\n' "$3" | sed -n 's/.* state=\([^ ]*\).*/\1/p')
      pr=$(printf '%s\n' "$3" | sed -n 's/.* pr=\([^ ]*\).*/\1/p')
      presented_pr "$child" "$state" "$pr"
      ;;
    inbox:*)
      dropped_note "${2#inbox:}" || return 1
      SETTLED_NOTES="$SETTLED_NOTES ${2#inbox:}"
      ;;
    *) return 1 ;;
  esac
}

# True when the row may wait out a batching window: main would only read it.
holdable_row() { # <kind> <key> <payload>
  local verb
  case "$1" in
    stale) return 0 ;;
    check)
      case "$2" in
        inbox:*|merged-*|rearm-resurface|inactive-outcome:*) return 0 ;;
      esac
      return 1
      ;;
    signal)
      case "$3" in needs-decision:*) return 1 ;; esac
      case "$2" in ''|*/*) return 1 ;; esac
      verb=$(tail -n 1 "$STATE/$2" 2>/dev/null | sed 's/[][ :].*//')
      case "$verb" in done|working|paused) return 0 ;; esac
      return 1
      ;;
  esac
  return 1
}

# classify settled|hold: 0 when the queue holds rows and every one qualifies.
classify() {
  local mode=$1 seq kind key payload
  max=0
  n=0
  SETTLED_NOTES=
  [ -s "$FM_WAKE_QUEUE" ] || return 1
  while IFS=$'\t' read -r _ seq kind key payload; do
    case "$seq" in ''|*[!0-9]*) return 1 ;; esac
    if [ "$mode" = hold ]; then holdable_row "$kind" "$key" "$payload" || return 1
    else settled_row "$kind" "$key" "$payload" || return 1; fi
    [ "$seq" -le "$max" ] || max=$seq
    n=$((n + 1))
  done < "$FM_WAKE_QUEUE"
  # An empty queue is never settled: a recovery episode with nothing queued
  # still owes main its recovery presentation (open decisions, unread status).
  [ "$n" -gt 0 ]
}

# Tear down the task of every merge row whose record still exists. Stops at the
# first refusal, which leaves every row queued for main.
cleanup_merged() {
  local seq kind key payload id out rc teardown limit
  teardown="$SCRIPT_DIR/fm-teardown.sh"
  [ "${FM_TEST_SEAM:-}" = 1 ] && [ -n "${FM_WAKE_SETTLE_TEARDOWN:-}" ] && teardown=$FM_WAKE_SETTLE_TEARDOWN
  limit=${FM_SUPERVISION_HOST_CLEANUP_TIMEOUT:-300}
  case "$limit" in ''|*[!0-9]*|0) limit=300 ;; esac
  while IFS=$'\t' read -r _ seq kind key payload; do
    case "$key" in merged-*) ;; *) continue ;; esac
    id=$(printf '%s\n' "$payload" | sed -n 's/^check: merge landed: \([^ ]*\) .*/\1/p')
    [ -e "$STATE/$id.meta" ] || continue
    rc=0
    out=$(fm_run_timed "$limit" "$teardown" "$id" </dev/null 2>&1) || rc=$?
    [ "$rc" -ne 0 ] || [ ! -e "$STATE/$id.meta" ] || rc=1
    if [ "$rc" -ne 0 ]; then
      [ "$rc" -ne 124 ] || out="teardown outlived ${limit}s"
      echo "cleanup-refused $id: $(printf '%s\n' "$out" | head -n 1)"
      return 1
    fi
  done < "$FM_WAKE_QUEUE"
}

if [ "$HOLD" -eq 1 ]; then
  classify hold
  exit $?
fi

if [ "$CLEANUP" -eq 1 ]; then
  CLEANABLE=1
  classify settled || exit 1
  [ "$CHECK" -eq 0 ] || exit 0
  cleanup_merged || exit 1
  CLEANABLE=0
fi
classify settled || exit 1
[ "$CHECK" -eq 0 ] || exit 0

fm_recovery_marker_snapshot "$STATE/.watcher-down" || true
gen=${FM_RECOVERY_MARKER_TOKEN##*:}
case "$gen" in ''|*[!A-Za-z0-9._-]*) gen=none ;; esac
"$SCRIPT_DIR/fm-wake-drain.sh" --ack-through "$max" --recovery-generation "$gen" >/dev/null 2>&1 || exit 2
# shellcheck disable=SC2086 # note ids are validated words
[ -z "$SETTLED_NOTES" ] || "$SCRIPT_DIR/fm-inbox.sh" drain --ack $SETTLED_NOTES >/dev/null 2>&1 || true
echo "settled $n row(s) through $max"
