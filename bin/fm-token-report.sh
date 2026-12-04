#!/usr/bin/env bash
# Read-only token report over Claude Code transcripts: where this machine's tokens go.
# Usage: fm-token-report.sh [--since YYYY-MM-DD] [--home DIR] [--projects-root DIR]
#   --since DATE         only count requests stamped on or after DATE (UTC).
#   --home DIR           quartermaster home whose primary session to single out
#                        (default: $FM_HOME, else this repo's root).
#   --projects-root DIR  transcript root (default: ${CLAUDE_CONFIG_DIR:-~/.claude}/projects).
# Prints three tables, counts and costs only, never transcript text:
#   1. spend by session kind (main session, supervision host, workers, no-mistakes agents);
#   2. main-session turns by what triggered them, wake turns split by reason;
#   3. worker hot-loop sessions (100+ poll-class requests under 10 s apart).
# Dollars are Sonnet-rate equivalents, not a bill: per Mtok input 1.00, cache read 0.10,
# cache write 2.50 (5 min) or 4.00 (1 h), output 10.00, fitted from a supervision host's
# own cost log.
# Requests are de-duplicated by requestId, taking the first record's usage.
# Only Claude Code's per-folder transcripts are read; nothing is written.
set -eu

case "${1:-}" in -h | --help)
  sed -n '2,/^set -eu/{/^set -eu/d;s/^# \{0,1\}//;p;}' "$0"
  exit 0
  ;;
esac

FM_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export FM_TOKEN_REPORT_HOME="${FM_HOME:-$FM_ROOT}"
exec python3 -I - "$@" <<'PY'
import argparse, collections, datetime, glob, json, os, re, sys

p = argparse.ArgumentParser(prog="fm-token-report.sh")
p.add_argument("--since")
p.add_argument("--home", default=os.environ["FM_TOKEN_REPORT_HOME"])
p.add_argument("--projects-root")
a = p.parse_args()
if a.since:
    try:
        datetime.date.fromisoformat(a.since)
    except ValueError:
        sys.exit("fm-token-report: --since needs YYYY-MM-DD")
root = a.projects_root or os.path.join(
    os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude"), "projects")
if not os.path.isdir(root):
    sys.exit("fm-token-report: no transcript folder at " + root)
# Claude Code names a project's folder after its real path, every non-alphanumeric char as '-'.
main_dir = re.sub(r"[^A-Za-z0-9]", "-", os.path.realpath(a.home))


def kind(folder, entry):
    if folder == main_dir:
        return "supervision host" if entry == "sdk-cli" else "main session"
    if "no-mistakes-worktrees" in folder:
        return "no-mistakes agents"
    m = re.search(r"-treehouse-(.+?)-[0-9a-f]{6}-\d+", folder)
    if m or "treehouse" in folder:
        return "workers: " + (m.group(1) if m else "other")
    return "other: " + folder


def usd(u):
    cc = u.get("cache_creation") or {}
    w5, w1 = cc.get("ephemeral_5m_input_tokens", 0), cc.get("ephemeral_1h_input_tokens", 0)
    return tuple(x / 1e6 for x in (u.get("input_tokens", 0) * 1.0, u.get("cache_read_input_tokens", 0) * 0.10,
                                   w5 * 2.5 + w1 * 4.0, u.get("output_tokens", 0) * 10.0))


def text(m):
    c = m.get("content")
    if isinstance(c, str):
        return c
    if isinstance(c, list) and not any(isinstance(b, dict) and b.get("type") == "tool_result" for b in c):
        return " ".join(b.get("text", "") for b in c if isinstance(b, dict))
    return None  # tool results are not turn triggers


def trigger(t):
    if "Stop hook feedback" not in t[:300] or not t.lstrip().startswith("<task-notification>"):
        return "captain message or other"
    r = t.split("needs a handling turn now.", 1)[-1].strip().split("\n", 1)[0].split()
    r = [w.strip(":") for w in r[:2]]
    if r[:1] == ["supervision-host"]:
        return "wake: supervision-host " + (r[1] if len(r) > 1 and r[1] == "branch-outcome" else "other")
    if r[:1] == ["check"]:
        return "wake: check " + (r[1] if len(r) > 1 and r[1] in ("inactive-outcome", "rearm-resurface") else "other")
    return "wake: " + (r[0] if r else "other")


def poll_class(tool):
    if tool is None:
        return True
    name, cmd = tool
    return name in ("ScheduleWakeup", "Monitor") or (
        name == "Bash" and bool(re.search(r"no-mistakes|(^|[;&| ])sleep\b|^\s*tail\b", cmd)))


def requests(path):
    """Yield (timestamp, entrypoint, usage, first tool, user-trigger) once per request."""
    seen = {}
    order = []
    for line in open(path, errors="replace"):
        if '"assistant"' not in line and '"user"' not in line:
            continue
        try:
            o = json.loads(line)
        except ValueError:
            continue
        m = o.get("message") or {}
        if o.get("type") == "user" and not o.get("isSidechain"):
            t = text(m)
            if t is not None:
                order.append(("user", trigger(t)))
        elif o.get("type") == "assistant" and m.get("usage") and o.get("requestId"):
            tool = next(((b.get("name"), (b.get("input") or {}).get("command", "") or "")
                         for b in m.get("content") or []
                         if isinstance(b, dict) and b.get("type") == "tool_use"), None)
            r = seen.get(o["requestId"])
            if r is None:
                seen[o["requestId"]] = r = [o.get("timestamp") or "", o.get("entrypoint"), m["usage"], tool]
                order.append(("req", r))
            elif r[3] is None:
                r[3] = tool
    turn, turn_id = "captain message or other", 0
    for k, v in order:
        if k == "user":
            turn, turn_id = v, turn_id + 1
        else:
            yield v, turn, turn_id


cut = (a.since or "") + "T00:00:00"
kinds = collections.defaultdict(lambda: [set(), 0, [0.0] * 4])
wakes = collections.defaultdict(lambda: [0, 0, 0.0])
hot = []
for f in sorted(glob.glob(os.path.join(root, "*", "**", "*.jsonl"), recursive=True)):
    folder = os.path.relpath(f, root).split(os.sep)[0]
    sid = os.path.basename(f)[:8]
    last, loop, n, cost, first, lastts = None, 0, 0, 0.0, None, None
    prev_turn = None
    for (ts, entry, u, tool), turn, turn_id in requests(f):
        if a.since and ts[:19] < cut:
            continue
        k = kind(folder, entry)
        parts = usd(u)
        row = kinds[k]
        row[0].add(f)
        row[1] += 1
        for i, v in enumerate(parts):
            row[2][i] += v
        if k == "main session":
            w = wakes[turn]
            w[1] += 1
            w[2] += sum(parts)
            if (f, turn_id) != prev_turn:
                w[0] += 1
            prev_turn = (f, turn_id)
        if k.startswith("workers"):
            n += 1
            cost += sum(parts)
            first = first or ts
            lastts = ts
            try:
                t = datetime.datetime.fromisoformat(ts.replace("Z", "+00:00"))
            except ValueError:
                t = None
            if t and last and (t - last).total_seconds() < 10 and poll_class(tool):
                loop += 1
            last = t or last
    if loop >= 100:
        hot.append((cost, sid, folder, n, loop, first, lastts))

total = sum(sum(r[2]) for r in kinds.values()) or 1.0
print("Token report (Sonnet-rate equivalent dollars, not a bill)")
print("transcripts: %s   main folder: %s   since: %s" % (root, main_dir, a.since or "all"))
print("\n1. Spend by session kind")
print("%-34s %8s %9s %9s %6s %6s %6s %6s" % ("kind", "sessions", "requests", "usd", "share", "read%", "write%", "out%"))
for k, (s, n, c) in sorted(kinds.items(), key=lambda x: -sum(x[1][2])):
    t = sum(c) or 1.0
    print("%-34s %8d %9d %9.0f %5.1f%% %5.1f%% %5.1f%% %5.1f%%" % (
        k[:34], len(s), n, t, 100 * t / total, 100 * c[1] / t, 100 * c[2] / t, 100 * c[3] / t))
print("%-34s %8d %9d %9.0f" % ("total", sum(len(r[0]) for r in kinds.values()),
                               sum(r[1] for r in kinds.values()), total))

mtot = sum(w[2] for w in wakes.values()) or 1.0
print("\n2. Main-session turns by trigger")
print("%-42s %6s %9s %9s %6s %9s" % ("trigger", "turns", "requests", "usd", "share", "usd/turn"))
for k, (t, n, c) in sorted(wakes.items(), key=lambda x: -x[1][2]):
    print("%-42s %6d %9d %9.2f %5.1f%% %9.3f" % (k[:42], t, n, c, 100 * c / mtot, c / max(t, 1)))

print("\n3. Worker hot-loop sessions (100+ poll-class requests under 10 s apart)")
if not hot:
    print("none")
else:
    print("%-9s %9s %6s %9s %8s  %s" % ("session", "requests", "loop", "usd", "minutes", "folder"))
    for cost, sid, folder, n, loop, first, lastts in sorted(hot, reverse=True):
        try:
            mins = (datetime.datetime.fromisoformat(lastts.replace("Z", "+00:00"))
                    - datetime.datetime.fromisoformat(first.replace("Z", "+00:00"))).total_seconds() / 60
        except ValueError:
            mins = 0
        print("%-9s %9d %6d %9.2f %8.0f  %s" % (sid, n, loop, cost, mins, folder))
PY
