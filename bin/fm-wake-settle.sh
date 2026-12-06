#!/usr/bin/env bash
# fm-wake-settle.sh - acknowledge queued wake rows that need no main turn.
#
# Usage: fm-wake-settle.sh [--check]
#
# --check only classifies: exit 0 when the queue would settle, 1 when not.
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
# Every other row - a captain inbox note, a ready PR, a decision, a failure, a
# signal, a stale or heartbeat row - is never settled here.
# The supervision host (bin/fm-supervision-host.sh) calls this for an attended
# close whose wake lines are all of those kinds; docs/supervision-host.md owns
# that contract.
set -u

SCRIPT_DIR="$(d=${BASH_SOURCE[0]%/*}; [ "$d" != "${BASH_SOURCE[0]}" ] || d=.; cd "${d:-/}" && pwd)"
# shellcheck source=bin/fm-wake-lib.sh
. "$SCRIPT_DIR/fm-wake-lib.sh"

OUTCOMES="$STATE/terminal-outcomes"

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

settled_row() { # <kind> <key> <payload>
  local id child state pr
  [ "$1" = check ] || return 1
  case "$2" in
    rearm-resurface) return 0 ;;
    merged-*)
      # The key is merged-<id>-<url>; the payload names the id on its own.
      id=$(printf '%s\n' "$3" | sed -n 's/^check: merge landed: \([^ ]*\) .*/\1/p')
      case "$id" in ''|*[!A-Za-z0-9._-]*) return 1 ;; esac
      [ ! -e "$STATE/$id.meta" ]
      ;;
    inactive-outcome:*)
      [ -f "$OUTCOMES/${2#inactive-outcome:}.presented" ] && return 0
      child=$(printf '%s\n' "$3" | sed -n 's/.* child=\([^ ]*\).*/\1/p')
      state=$(printf '%s\n' "$3" | sed -n 's/.* state=\([^ ]*\).*/\1/p')
      pr=$(printf '%s\n' "$3" | sed -n 's/.* pr=\([^ ]*\).*/\1/p')
      presented_pr "$child" "$state" "$pr"
      ;;
    *) return 1 ;;
  esac
}

max=0
n=0
if [ -s "$FM_WAKE_QUEUE" ]; then
  while IFS=$'\t' read -r _ seq kind key payload; do
    case "$seq" in ''|*[!0-9]*) exit 1 ;; esac
    settled_row "$kind" "$key" "$payload" || exit 1
    [ "$seq" -le "$max" ] || max=$seq
    n=$((n + 1))
  done < "$FM_WAKE_QUEUE"
fi
# An empty queue is never settled: a recovery episode with nothing queued still
# owes main its recovery presentation (open decisions, unread status).
[ "$n" -gt 0 ] || exit 1
[ "${1:-}" != --check ] || exit 0

fm_recovery_marker_snapshot "$STATE/.watcher-down" || true
gen=${FM_RECOVERY_MARKER_TOKEN##*:}
case "$gen" in ''|*[!A-Za-z0-9._-]*) gen=none ;; esac
"$SCRIPT_DIR/fm-wake-drain.sh" --ack-through "$max" --recovery-generation "$gen" >/dev/null 2>&1 || exit 2
echo "settled $n row(s) through $max"
