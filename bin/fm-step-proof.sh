#!/usr/bin/env bash
# fm-step-proof.sh - show which declared spec-tool skills the runtime's own session log proves ran.
#
# Usage:
#   fm-step-proof.sh --runtime <runtime> --log <file> --declaration <spec-tool.json> [--repo <dir>]
#   fm-step-proof.sh --task <task-id> --declaration <spec-tool.json> [--repo <dir>]
#
# Read-only. Prints one "<step id><TAB><status><TAB><time>" line per declared skill, then a note:
#   proven        the log records the skill call, and its `produces` file exists and was written after the call
#   hand-written  the `produces` file exists but was written before the call (or the skill was never called)
#   skipped       a step with a `when` condition that has no call and no file, so its condition is taken as false
#   unproven      anything else: no call and no file, a missing or unreadable log, an unknown log format
# Only declared skills are checked; `checks.*.skill` entries are not.
# It prints step names and times, never transcript text. A runtime with no reader prints "cannot prove" and exits 0;
# that never reads as passed. It shows a skill ran, not that it ran well.
#
# Readers, one per runtime, selected by --runtime (or by the task's recorded harness with --task):
#   claude  JSONL session log; a call is an assistant tool_use named Skill whose input.skill is the declared `run`.
#           Pinned to log format major version 2 (every entry's "version" must start "2."); any other version is unproven.
#           --task finds the logs under <the task's recorded account, else ${CLAUDE_CONFIG_DIR:-~/.claude}>/projects/<worktree path, non-alphanumerics
#           as ->/*.jsonl and counts only calls made since the task's recorded spawn (a relaunch restarts that time).
# `produces` is matched as `spec_files` is: in the `locate` folder when one is declared, else in the repository,
# and only among files the task branch added or changed.
# Test seam: FM_HOME / FM_STATE_OVERRIDE name the state directory read for --task.
set -euo pipefail

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FM_HOME="${FM_HOME:-$(cd "$SELF_DIR/.." && pwd)}"
STATE="${FM_STATE_OVERRIDE:-$FM_HOME/state}"
die() { printf 'fm-step-proof: %s\n' "$*" >&2; exit 1; }
[ "${1:-}" != -h ] && [ "${1:-}" != --help ] || { sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0; }
command -v python3 >/dev/null 2>&1 || die "python3 is required"

runtime="" log="" decl="" repo="" task="" since=0
while [ "$#" -gt 0 ]; do
  [ "$#" -ge 2 ] || die "$1 needs a value"
  case "$1" in
    --runtime) runtime=$2 ;; --log) log=$2 ;; --declaration) decl=$2 ;; --repo) repo=$2 ;; --task) task=$2 ;;
    *) die "unknown option: $1" ;;
  esac
  shift 2
done
[ -n "$decl" ] || die "--declaration is required"
[ -n "$task" ] || [ -n "$repo" ] || repo=$PWD
if [ -n "$task" ]; then
  meta="$STATE/$task.meta"
  [ -f "$meta" ] || { echo "cannot prove: no recorded runtime for task $task"; exit 0; }
  runtime=$(sed -n 's/^harness=//p' "$meta" | head -1)
  wt=$(sed -n 's/^worktree=//p' "$meta" | head -1)
  [ -n "$repo" ] || repo=$wt
  since=$(sed -n 's/^spawn_gen=s\([0-9]*\).*/\1/p' "$meta" | tail -1)
  [ -n "$since" ] || { echo "cannot prove: no recorded spawn time for task $task"; exit 0; }
  account=$(sed -n 's/^account=//p' "$meta" | tail -1)
  case "$account" in
    '') account=${CLAUDE_CONFIG_DIR:-$HOME/.claude} ;;
    ordinary) account=$HOME/.claude ;;
  esac
  log="$account/projects/$(printf '%s' "$wt" | tr -c 'a-zA-Z0-9' '-')"
fi

exec python3 - "$runtime" "$log" "$decl" "$repo" "$since" "$SELF_DIR/fm-spec-tool.py" <<'PY'
import datetime, glob, json, os, runpy, sys

runtime, log, decl, repo, since, tool_py = sys.argv[1:7]
tool = runpy.run_path(tool_py)
d = json.load(open(decl))
steps = d["skills"]
PIN = "2."


def ts(s):
    return datetime.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def claude_calls(path):
    """skill name -> timestamp of its first recorded call; None when the log is unusable."""
    files = sorted(glob.glob(os.path.join(path, "*.jsonl")), key=os.path.getmtime) if os.path.isdir(path) else [path]
    calls, seen = {}, 0
    for f in files:
        try:
            lines = open(f).read().splitlines()
        except OSError:
            continue
        for l in lines:
            try:
                e = json.loads(l)
            except ValueError:
                continue
            if not isinstance(e, dict) or "version" not in e:
                continue
            if not str(e["version"]).startswith(PIN):
                return None
            seen += 1
            c = (e.get("message") or {}).get("content")
            for b in c if isinstance(c, list) else []:
                if isinstance(b, dict) and b.get("type") == "tool_use" and b.get("name") == "Skill":
                    try:
                        at = ts(e["timestamp"])
                        if at >= float(since):
                            calls.setdefault((b.get("input") or {}).get("skill", ""), at)
                    except (KeyError, ValueError):
                        pass
    return calls if seen else None


def written(pattern):
    hits = [os.path.getmtime(os.path.join(repo, x)) for x in tool["match"](repo, folder, [pattern])[0][1]]
    return max(hits) if hits else None


if runtime != "claude":
    print("cannot prove: no log reader for runtime '%s'" % (runtime or "unknown"))
    sys.exit(0)
calls = claude_calls(log) if log else None
folder = tool["folder"](d, repo) if calls is not None else ""
for s in steps:
    status, when = "unproven", "-"
    if calls is not None:
        at = next((t for k, t in calls.items() if k == s["run"] or k.endswith(":" + s["run"])), None)
        w = written(s["produces"]) if s.get("produces") else None
        if at is not None:
            when = datetime.datetime.fromtimestamp(at, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            status = "proven" if not s.get("produces") or (w is not None and w > at) else "hand-written" if w is not None else "unproven"
        elif w is not None:
            status = "hand-written"
        elif s.get("when"):
            status = "skipped"
    print("%s\t%s\t%s" % (s["id"], status, when))
print("note: this shows a step was run, not that it was run well")
PY
