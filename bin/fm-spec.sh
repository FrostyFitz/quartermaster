#!/usr/bin/env bash
# fm-spec.sh - the spec phase's files: scaffold, check, post to the issue, request approval.
#
# Every ship task writes a spec before implementing; docs/specs.md owns the format and
# the phase, and the deck's Spec page shows and edits these files live. A spec is the
# directory data/<task-id>/spec/ holding spec.json (task, title, project, issue,
# decision), spec.md, and freehand diagrams: one <id>.excalidraw file each (plain Excalidraw
# scene JSON, format in docs/specs.md), of which architecture and program are required, plus
# an optional diagrams.json that orders and titles them. Older specs may also hold
# architecture.mmd, program.mmd and canvas.excalidraw; the deck shows those read-only or as
# the "Sketch" drawing, and this tool ignores the .mmd files.
#
# Usage:
#   fm-spec.sh init <task-id> --title <title> [--project <name>] [--issue <url>]   (worker)
#   fm-spec.sh draft <task-id> --title <title> [--project <name>] [--description <text>] [--local]   (deck)
#   fm-spec.sh issue <task-id> <url|none>                                         (worker)
#   fm-spec.sh check <task-id>                                                    (worker)
#   fm-spec.sh comment <task-id>                                                  (worker)
#   fm-spec.sh outdate <task-id>                                                  (worker)
#   fm-spec.sh request <task-id> [--tests | --test-change --reason <text>]        (supervisor)
#   fm-spec.sh tests <task-id> [--amend <why> [--drop <test-file>]...] <test-file>...   (worker)
#   fm-spec.sh verify-tests <task-id> [--if-spec] [--repo <dir>] [--ref <ref>]    (worker, supervisor)
#   fm-spec.sh repo [<project>]                                                   (anyone)
#   fm-spec.sh tool [<project>]                                                   (anyone)
#   fm-spec.sh adopt <task-id> [--repo <dir>]                                     (worker: external spec tool)
#   fm-spec.sh check-build <task-id> [--repo <dir>]                               (worker: external spec tool)
#   fm-spec.sh publish <task-id>                                                  (worker, deck)
#   fm-spec.sh local <task-id> on|off                                             (worker, deck)
#   fm-spec.sh settle <task-id>                                                   (supervisor, deck)
#   fm-spec.sh hold-state <hold-id>                                               (deck: open, approved, closed, gone or unknown)
#   fm-spec.sh approve <task-id>                                                  (deck)
#   fm-spec.sh reviews [<project>]                                                (anyone: which reviews apply, and where it was set)
#   fm-spec.sh test-review <task-id> on|off|start|status                          (supervisor, deck)
#   fm-spec.sh conformance <task-id> on|off|start|status [--head <sha>] [--status-repo <owner/repo>]   (supervisor, deck)
#   fm-spec.sh review <task-id> test|conformance --reviewer <task> (--file <report> | --unavailable <why>)
#                     [--session <id>] [--builder-session <id>] [--head <sha>] [--since <sha> --repo <dir>] [--status-repo <owner/repo>]   (supervisor)
#   fm-spec.sh review-state <task-id>                                             (deck: JSON)
#   fm-spec.sh grant <task-id> test|conformance                                   (supervisor, after the owner agrees to one more round)
#   fm-spec.sh cap-choice <task-id> test|conformance accept|stop                  (supervisor, the owner's answer at a cap)
#   fm-spec.sh verify-conformance <task-id> [--head <sha>] [--repo <dir>] [--if-spec]   (supervisor)
#   fm-spec.sh as-built <task-id> <item> accepted|deferred --note <text> [--issue <url>]     (supervisor)
#
# A spec can be reviewed as a GitHub pull request in a separate specs repository (docs/specs.md).
# repo prints the repository for a project: its `specs=<owner/repo>` token in data/projects.md,
# else the first line of config/spec-repo, else nothing (the spec stays local, as before);
# `specs=none` keeps one project local even when the home sets a repository. publish copies the
# spec folder to <project>/<task-id>/ on branch spec/<task-id> of that repository (a clone kept
# in data/<task-id>/spec-repo), renders an SVG per drawing so GitHub can show it, and opens one
# pull request, recorded as "review" in spec.json and registered with fm-contributions.sh track so
# comments from others reach Quartermaster; every later publish adds a commit to the same PR (a PR
# closed unmerged gets a new one; a merged one is refused). The local files stay authoritative.
# local marks one spec as never publishing (draft --local starts it that way). settle is the
# approval: when the PR is merged it closes the open spec-approval hold once, through the same
# keyed answer as the deck's Approve spec; an open or closed-unmerged PR approves nothing.
# approve pushes pending edits, merges the PR with the method the repository allows, and settles.
#
# An external spec tool (docs/specs.md "External spec tools") replaces the hand-written spec.md: tool prints the
# one that applies (a project's `spec-tool=<name>` token, else the first line of config/spec-tool, `none` keeps the
# built-in format), declared in config/spec-tools/<name>.json and handled by bin/fm-spec-tool.py. init validates the
# declaration and writes the worker's steps to tool-instructions.md; adopt copies the tool's committed files into
# <spec>/tool/ and records each blob id; check and check-build run the declared command checks in --repo (default
# the worktree recorded for the task); request refuses a covered file that differs from the adopted revision; publish copies
# tool/ to <project>/<task-id>/tool/. With no tool set none of this runs.
#
# draft is the deck's New spec: the captain starts a spec before any worker exists. It writes
# the same files as init and marks spec.json "draft": true; the deck then saves whatever text
# and drawings the captain entered into them. When Quartermaster dispatches the task under
# that id, the worker's init ADOPTS the draft instead of refusing: it keeps the captain's title and project and every file that already
# has content, writes starters only for empty or missing ones, and clears the draft flag. init on
# any other existing spec still refuses.
#
# init writes starter files that still carry TODO(spec) markers; edit them in place (the
# captain edits the same files in the deck), then run check, which refuses leftover markers,
# a missing or empty architecture or program drawing, any .excalidraw file that is not an
# Excalidraw scene, and a missing issue url.
#
# comment renders every drawing that has something on it to <spec>/post/<id>.svg (the SVG
# renderer is bin/fm-spec-render.py, because a forge cannot draw Excalidraw), writes
# <spec>/post/comment.md (the spec text, each drawing as an image reference, and a link to
# the deck's Spec page when the deck is running, led by a marker line so a re-post is
# recognisable), prints that markdown, and prints on stderr the command that posts it: on
# GitHub `gh-axi issue comment` with --attach, which uploads each image and rewrites its
# reference so the issue shows the drawings inline. A forge without that (Azure DevOps) gets
# the same text, with the SVG files left in post/ to attach. issue records the issue url once
# the worker has created or found it; `none` is for a project with no forge issue tracker.
#
# request is the supervisor's step after a worker reports the spec ready: it checks the
# files, then holds a captain task "<task-id>-spec-approval" with one "Approve spec"
# button (fm-captain-hold.sh hold) and records its id in spec.json. The deck's Approve
# button and the Waiting page answer that hold through the one keyed-answer intake.
# Running it again while the hold is open changes nothing, so a revised spec re-uses it.
# With --tests, a previous tests hold closed without "Approve tests" gets a fresh one
# (<task-id>-tests-approval-2, -3, ...) for the revised tests.
#
# request --test-change puts a worker's test-change question to the owner: it holds
# "<task-id>-test-change" with Allow and Show me first buttons, and --reason (required) is
# Quartermaster's plain-words explanation, never the worker's raw text. The deck hides the worker's
# raw question once this hold is open, because it matches the worker's key.
#
# Every spec carries testing.md, the required unit-testing section: the tests to build, or a
# first line "N/A: <reason>" when unit tests do not apply (docs/specs.md owns the phase). After the
# spec is approved the worker writes the tests first plus test-report.md (the tests and what each
# proves), commits them, and runs `tests`, which records each file's path and committed content
# hash in spec.json; `comment` posts the report and `request --tests` holds "<task-id>-tests-approval"
# with an "Approve tests" button. Once that hold has closed with that answer (any other close, such as
# Drop or a reply asking for changes, is not an approval) the recorded hashes are the approved tests: `tests` refuses to re-record without --amend (the owner's OK, with the reason, which is
# logged in spec.json; an amend MERGES: the files it names get their new blobs or are added, every other approved file stays recorded, and only --drop <file>, repeatable and recorded with the reason, removes one, never emptying the record), and `verify-tests` fails when a recorded file is changed or missing at the
# ref (default HEAD) in the repo (default the current directory; --if-spec passes a task with no
# spec), or when the spec needs tests that
# were never recorded and approved. bin/fm-dod-lib.sh runs it before accepting a ship `done:`.
#
# Two independent reviews can run on top of the owner's own (docs/specs.md "Reviews"). The test review
# checks the recorded tests against the acceptance criteria and writes test-review.md with a summary on
# top; `request --tests` waits for it (exit 4 says what to do) unless it is off or capped. The conformance
# review (off by default) compares the finished diff with what the owner approved; `review ... conformance`
# records a verdict bound to a PR head (rows: | ID | verdict | severity | files | evidence |), and
# verify-conformance fails while a High item is open, which bin/fm-dod-lib.sh runs before accepting a ship
# `done:`. Each is switched per spec, per project (test-review=on|off, conformance=on|off in the registry),
# per home (config/test-review, config/conformance-review) and by default (test on, conformance off).
# Hard caps are constants in bin/fm-spec-review.py, enforced by `review` and `tests`: test
# passes 2, builder revisions after a test review 1, conformance reviews 3, fix rounds after one 2; at a
# cap `request --review-cap <kind>` holds one decision for the owner; `grant` records a round they allow, and
# `cap-choice` records their other two answers (accept as they stand, stop), either of which lets the work go on.
# A reviewer must not be the builder (same task id, or same session id where one is known). as-built records
# the differences the owner accepted or deferred in as-built.md and spec.json.
#
# Test seam: FM_DATA_OVERRIDE moves the data directory, as for the other tools, and
# FM_CAPTAIN_HOLD_OVERRIDE names a stand-in for fm-captain-hold.sh.
set -euo pipefail

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FM_ROOT="$(cd "$SELF_DIR/.." && pwd)"
FM_HOME="${FM_HOME:-${FM_ROOT_OVERRIDE:-$FM_ROOT}}"
export FM_HOME
DATA="${FM_DATA_OVERRIDE:-$FM_HOME/data}"
HOLD="${FM_CAPTAIN_HOLD_OVERRIDE:-$SELF_DIR/fm-captain-hold.sh}"
REVIEW_PY="$SELF_DIR/fm-spec-review.py"
STATUS_SH="$SELF_DIR/fm-conformance-status.sh"

die() { printf 'fm-spec: %s\n' "$*" >&2; exit 1; }
usage() { sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; }

command -v python3 >/dev/null 2>&1 || die "python3 is required"
CONFIG="${FM_CONFIG_OVERRIDE:-$FM_HOME/config}"

# resolve_repo <project>: the owner/repo this project's specs are reviewed in, or nothing. The project's
# specs= token (data/projects.md) wins, then config/spec-repo; specs=none keeps a project local.
resolve_repo() {
  python3 - "$DATA/projects.md" "$CONFIG/spec-repo" "$1" <<'PY'
import re, sys
reg, cfg, project = sys.argv[1:4]
ok = re.compile(r"[A-Za-z0-9-]+/[A-Za-z0-9._-]+")
def lines(f):
    try:
        return open(f).read().splitlines()
    except OSError:
        return []
tok = None
for l in lines(reg):
    m = re.match(r"- (\S+) \[([^\]]*)\]", l)
    if m and project and m.group(1) == project:
        for t in m.group(2).split():
            if t.startswith("specs="):
                tok = t[6:]
if tok is not None:
    if tok == "none":
        sys.exit(0)
    if not ok.fullmatch(tok):
        sys.exit("fm-spec: specs=%s for project %s must be owner/repo or none" % (tok, project))
    print(tok)
    sys.exit(0)
for l in lines(cfg):
    l = l.strip()
    if l and not l.startswith("#"):
        if l == "none":
            sys.exit(0)
        if not ok.fullmatch(l):
            sys.exit("fm-spec: config/spec-repo must hold owner/repo (or none), not: %s" % l)
        print(l)
        break
PY
}

# post_status: re-post the conformance verdict on the last head a status was requested for.
post_status() {
  local srepo shead
  srepo=$(meta status_repo) shead=$(meta status_head)
  [ -n "$srepo" ] && [ -n "$shead" ] || return 0
  if python3 "$REVIEW_PY" verify "$dir" "$DATA" "$CONFIG" --head "$shead" >/dev/null 2>&1; then
    "$STATUS_SH" "$srepo" "$shead" success "Conformance review: nothing blocks" || true
  else
    "$STATUS_SH" "$srepo" "$shead" failure "Open High items in the conformance review" || true
  fi
}

case "${1:-}" in
  -h|--help) usage; exit 0 ;;
  '') usage >&2; exit 2 ;;
esac
cmd=$1
shift
if [ "$cmd" = repo ]; then resolve_repo "${1:-}"; exit; fi
SPEC_TOOL_PY="$SELF_DIR/fm-spec-tool.py"
if [ "$cmd" = tool ]; then python3 "$SPEC_TOOL_PY" resolve "$DATA/projects.md" "$CONFIG" "${1:-}"; exit; fi
if [ "$cmd" = reviews ]; then
  for k in test conformance; do python3 "$REVIEW_PY" resolve - "$k" "${1:-}" "$DATA" "$CONFIG"; done
  exit
fi
[ "$#" -ge 1 ] || die "$cmd needs a task id"
id=$1
shift
printf '%s' "$id" | grep -Eq '^[a-z0-9][a-z0-9._-]{0,63}$' || die "invalid task id: $id"
dir="$DATA/$id/spec"
# --repo <dir> (the worker's copy, default the task's recorded worktree) for the commands that read an external tool's files.
TOOL_REPO=""
case "$cmd" in adopt|check|check-build|request|comment|publish)
  args=()
  while [ "$#" -gt 0 ]; do
    if [ "$1" = --repo ]; then [ "$#" -ge 2 ] || die "--repo needs a directory"; TOOL_REPO=$(cd "$2" && pwd) || die "no such directory: $2"; shift 2; else args+=("$1"); shift; fi
  done
  set -- ${args[@]+"${args[@]}"} ;;
esac

# meta <key>: one string field of spec.json ("" when absent or null).
meta() { python3 -c 'import json,sys; v=json.load(open(sys.argv[1])).get(sys.argv[2]); print(v or "")' "$dir/spec.json" "$1"; }
# set_meta <key> <value>: rewrite one field atomically.
set_meta() {
  python3 - "$dir/spec.json" "$1" "$2" <<'PY'
import json, os, sys
f, k, v = sys.argv[1:4]
d = json.load(open(f))
d[k] = v
with open(f + ".tmp", "w") as out:
    json.dump(d, out, indent=2)
    out.write("\n")
os.replace(f + ".tmp", f)
PY
}
# testing_state: legacy (no testing.md: a spec from before the section), na (starts "N/A: <reason>"), bare (N/A with no reason), or yes.
testing_state() {
  [ -e "$dir/testing.md" ] || { echo legacy; return; }
  python3 -c 'import re,sys; t = open(sys.argv[1]).read().strip(); print("na" if re.match(r"N/A:\s*\S", t, re.I) else "bare" if re.fullmatch(r"N/A:?", t, re.I) else "yes")' "$dir/testing.md"
}
# hold_state <hold-id>: open (the owner has not answered), approved (closed by the "Approve tests"
# answer, in the live backlog or archived as answered), closed (closed any other way: dropped, replied,
# released), gone (no such hold, live or archived), or unknown (the hold or its record could not be read).
hold_state() {
  local rc=0 shown
  "$HOLD" open "$1" --distinguish-absent >/dev/null 2>&1 || rc=$?
  case $rc in
    0) echo open ;;
    1)
      shown=$("$SELF_DIR/fm-tasks-axi.sh" show "$1" --full 2>/dev/null) && [ -n "$shown" ] || { echo unknown; return; }
      if printf '%s' "$shown" | approve_tests_answer; then echo approved; else echo closed; fi
      ;;
    3)
      # Aged out of the live backlog: the archive keeps the answer, and fm-captain-hold owns reading it.
      rc=0
      shown=$("$HOLD" archived "$1" 2>/dev/null) || rc=$?
      case $rc in
        0) if printf '%s' "$shown" | approve_tests_answer; then echo approved; else echo closed; fi ;;
        1) echo closed ;;
        3) echo gone ;;
        *) echo unknown ;;
      esac
      ;;
    *) echo unknown ;;
  esac
}
# approve_tests_answer: stdin is a hold's record (tasks-axi show, or its archive entry); succeeds when its newest
# resolution carries the "Approve tests" answer.
approve_tests_answer() {
  python3 -c '
import json, re, sys
t = sys.stdin.buffer.read().decode("utf-8", "replace")
m = re.search(r"^\s*body: (.*)$", t, re.M)
b = (m.group(1) if m else t)
b = json.loads(b) if b.startswith("\"") else b
newest = [l.strip() for l in (b.split("Resolution recorded by fm-") + [""])[1].splitlines()]
ok = {"Answer as shown to the captain: Approve tests", "Answer as shown to the captain: Chose \u201cApprove tests\u201d"}
sys.exit(0 if ok & set(newest) else 1)' 2>/dev/null
}
# recorded_tests [blobs]: the repo-relative path of each recorded test file, one per line (blobs: "<blob id><TAB><path>").
recorded_tests() {
  python3 -c 'import json,sys; [print((v + "\t" if sys.argv[2] else "") + k) for k, v in json.load(open(sys.argv[1])).get("tests",{}).get("files",{}).items()]' "$dir/spec.json" "${1:-}"
}
need_spec() { [ -f "$dir/spec.json" ] || die "no spec for $id (run: fm-spec.sh init $id --title ...)"; }

# scene_elements <file>: the number of drawn (not deleted) elements in an Excalidraw scene; fails when it is not one.
scene_elements() {
  python3 -c '
import json, sys
d = json.load(open(sys.argv[1]))
assert d["type"] == "excalidraw" and isinstance(d["elements"], list)
print(sum(1 for e in d["elements"] if not e.get("isDeleted")))' "$1" 2>/dev/null
}

# diagrams: "<id><TAB><title>" for each drawing in page order (diagrams.json order, then
# architecture, program, the rest A-Z). docs/specs.md owns this rule; the deck server applies the same one.
diagrams() {
  python3 - "$dir" <<'PY'
import json, os, re, sys
d = sys.argv[1]
ids = [f[:-11] for f in os.listdir(d) if f.endswith(".excalidraw") and re.fullmatch(r"[a-z0-9][a-z0-9-]{0,39}", f[:-11])]
try:
    m = json.load(open(os.path.join(d, "diagrams.json")))
except Exception:
    m = {}
if not isinstance(m, dict):
    m = {}
order = [i for i in m["order"] if i in ids] if isinstance(m.get("order"), list) else []
rank = {"architecture": 0, "program": 1}
rest = sorted((i for i in ids if i not in order), key=lambda i: (rank.get(i, 2), i))
titles = m["titles"] if isinstance(m.get("titles"), dict) else {}
named = {"architecture": "Architecture", "program": "Program design", "canvas": "Sketch"}
for i in dict.fromkeys(order + rest):
    t = " ".join(str(titles.get(i) or "").split())[:60]
    print(i + "\t" + (t or named.get(i) or i.replace("-", " ").capitalize()))
PY
}

# starter <id> <what>: a drawing that carries the TODO marker, so check refuses it until the worker draws.
starter() {
  printf '{"type":"excalidraw","version":2,"elements":[{"type":"text","id":"todo","x":0,"y":0,"text":"TODO(spec) %s"}]}\n' "$2" >"$dir/$1.excalidraw"
}

# tool_name: the external spec tool this spec was started with ("" for the built-in format).
tool_name() { python3 -c 'import json,sys; print((json.load(open(sys.argv[1])).get("tool") or {}).get("name") or "")' "$dir/spec.json" 2>/dev/null || true; }
# tool_decl <name>: the declaration's path.
tool_decl() { printf '%s/spec-tools/%s.json\n' "$CONFIG" "$1"; }
# tool_run <py command> [args]: run a bin/fm-spec-tool.py command against this spec's declaration.
tool_run() {
  local c=$1
  shift
  [ -n "$TOOL_REPO" ] || TOOL_REPO=$(sed -n 's/^worktree=//p' "${FM_STATE_OVERRIDE:-$FM_HOME/state}/$id.meta" 2>/dev/null | tail -1 || true)
  [ -n "$TOOL_REPO" ] && [ -d "$TOOL_REPO" ] || die "no recorded worktree for $id, so the tool's files cannot be read (pass --repo <the worker's copy>)"
  python3 "$SPEC_TOOL_PY" "$c" "$(tool_decl "$(tool_name)")" "$TOOL_REPO" "$dir" "$@"
}

# capped_checks: the before_approval checks still failing past the three-pass cap, comma-separated.
capped_checks() { python3 -c 'import json,sys; print(", ".join((json.load(open(sys.argv[1])).get("tool") or {}).get("capped") or []))' "$dir/spec.json"; }

# check [cmds]: with an external tool the adopted files stand in for spec.md; "cmds" also runs its before_approval checks.
check() {
  need_spec
  local tool d f
  tool=$(tool_name)
  if [ -n "$tool" ]; then
    python3 "$SPEC_TOOL_PY" validate "$(tool_decl "$tool")"
    python3 -c 'import json,sys; sys.exit(0 if (json.load(open(sys.argv[1])).get("tool") or {}).get("files") else 1)' "$dir/spec.json" \
      || die "the $tool tool's files are not adopted yet (commit them in your copy, then: fm-spec.sh adopt $id)"
    python3 "$REVIEW_PY" criteria "$dir"
    [ "${1:-}" != cmds ] || tool_run checks before_approval
  else
    [ -s "$dir/spec.md" ] || die "spec.md is missing or empty"
    ! grep -q 'TODO(spec)' "$dir/spec.md" || die "spec.md still has TODO(spec) markers"
  fi
  [ -s "$dir/testing.md" ] || die "testing.md is missing or empty: describe the unit tests, or write N/A: <reason> when they do not apply (docs/specs.md)"
  ! grep -q 'TODO(spec)' "$dir/testing.md" || die "testing.md still has TODO(spec) markers"
  [ "$(testing_state)" != bare ] || die "testing.md says N/A without a reason: write N/A: <reason>"
  for d in architecture program; do
    f="$dir/$d.excalidraw"
    [ -z "$tool" ] || [ "$(python3 "$SPEC_TOOL_PY" field "$(tool_decl "$tool")" drawings)" != optional ] || [ -e "$f" ] || continue
    [ -e "$f" ] || die "$d.excalidraw is missing: draw the $d diagram there (an older $d.mmd is read-only history, see docs/specs.md)"
    [ "$(scene_elements "$f" || echo 0)" -gt 0 ] || die "$d.excalidraw has nothing drawn, or is not an Excalidraw scene"
    ! grep -q 'TODO(spec)' "$f" || die "$d.excalidraw still has its TODO(spec) starter text"
  done
  for f in "$dir"/*.excalidraw; do
    [ ! -e "$f" ] || scene_elements "$f" >/dev/null || die "$(basename "$f") must be an Excalidraw scene: JSON with \"type\": \"excalidraw\" and an \"elements\" array"
  done
  [ -n "$(meta issue)" ] || die "no issue url recorded (create or find the issue, then: fm-spec.sh issue $id <url>)"
}

# review_field <key>: one field of spec.json's review record ("" when there is none).
review_field() {
  python3 -c 'import json,sys; v=(json.load(open(sys.argv[1])).get("review") or {}).get(sys.argv[2]); print("" if v is None else v)' "$dir/spec.json" "$1"
}
# pr_state: OPEN, CLOSED or MERGED for the recorded spec PR.
pr_state() {
  gh pr view "$(review_field number)" --repo "$(review_field repo)" --json state --jq .state
}
# project_folder: the project's folder name in the specs repository (lowercase, non-alphanumerics as dashes).
project_folder() {
  local f
  f=$(printf '%s' "$(meta project)" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9]\{1,\}/-/g; s/^-//; s/-$//')
  printf '%s\n' "${f:-unassigned}"
}

# publish: put the spec folder on its branch in the specs repository and make sure a PR is open for it.
publish() {
  need_spec
  local repo clone branch base dest d did dtitle state url n msg body
  repo=$(resolve_repo "$(meta project)")
  [ -z "$repo" ] || [ -z "$(review_field repo)" ] || repo=$(review_field repo)
  if [ "$(meta local)" = True ]; then echo "this spec stays local (kept local by the owner); nothing published"; return 0; fi
  if [ -z "$repo" ]; then echo "no spec repository for this project, so the spec stays local; nothing published"; return 0; fi
  gh auth status >/dev/null 2>&1 || die "gh is not signed in, so the spec cannot be published to $repo (run gh auth login)"
  state=""
  if [ -n "$(review_field number)" ]; then
    state=$(pr_state) || die "could not read the spec PR $(review_field url)"
    [ "$state" != MERGED ] || die "the spec PR is merged, so the spec is approved; publish no longer updates it"
  else
    check
  fi
  clone="$DATA/$id/spec-repo"
  branch="spec/$id"
  if [ -d "$clone/.git" ]; then
    git -C "$clone" fetch -q origin || die "could not fetch $repo"
  else
    mkdir -p "$DATA/$id"
    gh repo clone "$repo" "$clone" >/dev/null 2>&1 || die "could not clone $repo (is it there, and can this account push to it?)"
  fi
  git -C "$clone" reset -q --hard
  git -C "$clone" clean -fdq
  base=$(git -C "$clone" symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null) || die "$repo has no default branch to base the spec branch on (is it empty?)"
  base=${base#origin/}
  if git -C "$clone" rev-parse -q --verify "refs/remotes/origin/$branch" >/dev/null; then
    git -C "$clone" checkout -q -B "$branch" "origin/$branch"
  else
    git -C "$clone" checkout -q -B "$branch" "origin/$base"
  fi
  dest="$clone/$(project_folder)/$id"
  rm -rf "$dest"
  mkdir -p "$dest"
  for d in spec.md testing.md diagrams.json test-report.md; do
    [ ! -s "$dir/$d" ] || cp "$dir/$d" "$dest/$d"
  done
  read -r rstate _ <<<"$(python3 "$REVIEW_PY" test-state "$dir")"
  case "$rstate" in ready|unreviewed) [ ! -s "$dir/test-review.md" ] || cp "$dir/test-review.md" "$dest/test-review.md" ;; esac
  [ ! -d "$dir/tool" ] || cp -R "$dir/tool" "$dest/tool"
  while IFS=$'\t' read -r did dtitle; do
    cp "$dir/$did.excalidraw" "$dest/$did.excalidraw"
    [ "$(scene_elements "$dir/$did.excalidraw" || echo 0)" -gt 0 ] || continue
    python3 "$SELF_DIR/fm-spec-render.py" "$dir/$did.excalidraw" "$dest/$did.svg" || die "could not render $did.excalidraw"
  done < <(diagrams)
  git -C "$clone" add -A
  if ! git -C "$clone" diff --cached --quiet; then
    if ! git -C "$clone" var GIT_COMMITTER_IDENT >/dev/null 2>&1; then
      git -C "$clone" config user.email "quartermaster@localhost"
      git -C "$clone" config user.name "Quartermaster"
    fi
    git -C "$clone" commit -q -m "spec: $(meta title) ($id)" || die "could not commit the spec"
  fi
  msg=$(git -C "$clone" push -q origin "$branch" 2>&1) || die "could not push $branch to $repo: $msg"
  if [ "$state" = OPEN ]; then
    echo "updated: $(review_field url)"
    return 0
  fi
  body="The spec for task $id (project $(meta project)), reviewed here. Comment on the lines or drawings; merging this PR approves the spec. The worker's local copy stays authoritative: edits made in the Deck land here as commits."
  msg=$(gh pr create --repo "$repo" --head "$branch" --base "$base" --title "Spec: $(meta title)" --body "$body" 2>&1) || die "could not open the spec PR: $msg"
  url=$(printf '%s\n' "$msg" | grep -Eo 'https://[^ ]+/pull/[0-9]+' | tail -1)
  [ -n "$url" ] || die "gh did not report the spec PR's address: $msg"
  n=${url##*/}
  python3 - "$dir/spec.json" "$repo" "$branch" "$n" "$url" <<'PY'
import json, os, sys
f, repo, branch, n, url = sys.argv[1:6]
d = json.load(open(f))
d["review"] = {"repo": repo, "branch": branch, "number": int(n), "url": url}
with open(f + ".tmp", "w") as out:
    json.dump(d, out, indent=2)
    out.write("\n")
os.replace(f + ".tmp", f)
PY
  { "$SELF_DIR/fm-contributions.sh" track "$id" "$url" && "$SELF_DIR/fm-contributions.sh" arm; } >/dev/null 2>&1 || echo "fm-spec: the PR is open but could not be registered for comment wakes: $url" >&2
  echo "published: $url"
}

# settle: a merged spec PR is the approval; close the open spec-approval hold once.
settle() {
  need_spec
  [ -n "$(review_field number)" ] || return 0
  local state hold next
  state=$(pr_state) || die "could not read the spec PR $(review_field url)"
  case "$state" in
    OPEN) echo "the spec PR is still open; nothing is approved yet"; return 0 ;;
    MERGED) ;;
    *) echo "the spec PR was closed without merging: that is not an approval, and the approval stays open"; return 0 ;;
  esac
  hold=$(meta decision)
  hold=${hold:-$id-spec-approval}
  "$HOLD" open "$hold" >/dev/null 2>&1 || { echo "the spec PR is merged; no approval of $id is open, so nothing to close"; return 0; }
  next="Start the implementation."
  [ "$(testing_state)" = na ] || next="Write, record and publish only the unit tests; do not implement yet."
  # Read the recorder's whole output before matching: it writes a summary after the `closed:` line.
  local out
  { out=$(printf '%s\t%s\t%s\tdone\n' "$hold" "Spec approved: the spec PR was merged. $next" "Approve spec" \
    | "$HOLD" answers --any-origin --source "the merged spec PR for $id") && grep -q "closed: $hold" <<<"$out"; } \
    || die "the spec PR is merged, but the approval $hold could not be recorded"
  echo "approved: $hold"
}

case "$cmd" in
  publish) publish ;;
  hold-state) hold_state "$id" ;;
  settle) settle ;;
  approve)
    need_spec
    [ -n "$(review_field number)" ] || die "this spec has no pull request to merge; publish it first"
    state=$(pr_state) || die "could not read the spec PR $(review_field url)"
    case "$state" in
      MERGED) settle; exit 0 ;;
      CLOSED) die "the spec PR was closed without merging; open a new review (publish) before approving" ;;
    esac
    publish >/dev/null
    method=$(gh repo view "$(review_field repo)" --json squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed \
      --jq 'if .squashMergeAllowed then "--squash" elif .mergeCommitAllowed then "--merge" elif .rebaseMergeAllowed then "--rebase" else "" end') \
      || die "could not read which merge methods $(review_field repo) allows"
    [ -n "$method" ] || die "$(review_field repo) allows no merge method"
    msg=$(gh pr merge "$(review_field number)" --repo "$(review_field repo)" "$method" 2>&1) || die "could not merge the spec PR: $msg"
    settle
    ;;
  local)
    need_spec
    case "${1:-}" in
      on|off) python3 - "$dir/spec.json" "$1" <<'PY'
import json, os, sys
f, v = sys.argv[1:3]
d = json.load(open(f))
if v == "on":
    d["local"] = True
else:
    d.pop("local", None)
with open(f + ".tmp", "w") as out:
    json.dump(d, out, indent=2)
    out.write("\n")
os.replace(f + ".tmp", f)
PY
        echo "this spec $([ "$1" = on ] && echo stays local || echo can be published)" ;;
      *) die "usage: fm-spec.sh local <task-id> on|off" ;;
    esac
    ;;
  init|draft)
    title="" project="" issue="" description="" keep_local=0
    while [ "$#" -gt 0 ]; do
      if [ "$1" = --local ]; then [ "$cmd" = draft ] || die "unknown option: $1"; keep_local=1; shift; continue; fi
      [ "$#" -ge 2 ] || die "$1 needs a value"
      case "$1" in
        --title) title=$2 ;;
        --project) project=$2 ;;
        --issue) [ "$cmd" = init ] || die "unknown option: $1"; issue=$2 ;;
        --description) [ "$cmd" = draft ] || die "unknown option: $1"; description=$2 ;;
        *) die "unknown option: $1" ;;
      esac
      shift 2
    done
    adopt=0
    if [ -f "$dir/spec.json" ]; then
      # A draft the captain started in the deck is taken over by the worker; any other spec is left alone.
      [ "$cmd" = init ] && [ -n "$(meta draft)" ] || die "a spec for $id already exists; edit its files"
      adopt=1
      # The captain's own title and project win over the worker's.
      title=$(meta title)
      project=$(meta project)
    fi
    [ -n "$title" ] || die "--title is required"
    tool=$(python3 "$SPEC_TOOL_PY" resolve "$DATA/projects.md" "$CONFIG" "$project")
    [ -z "$tool" ] || python3 "$SPEC_TOOL_PY" validate "$(tool_decl "$tool")"
    mkdir -p "$dir"
    # Starter files only where nothing is written yet, so a draft's text and drawings carry over untouched.
    if [ ! -s "$dir/spec.md" ]; then
      {
        printf '# %s\n\n' "$title"
        [ -z "$description" ] || printf '## What the owner asked for\n%s\n\n' "$description"
        if [ -n "$tool" ]; then
          printf 'This spec is written with the %s tool; its files are under tool/ and listed on the Spec page.\n' "$tool"
        else
          printf '## What changes\nTODO(spec)\n\n## Why\nTODO(spec)\n\n## Acceptance criteria\n- TODO(spec)\n\n## Out of scope\n- TODO(spec)\n'
        fi
      } >"$dir/spec.md"
    fi
    # A draft from before the title fix still has the placeholder heading; give it the real one.
    if [ "$(head -n1 "$dir/spec.md")" = "# TODO(spec) title" ]; then
      { printf '# %s\n' "$title"; tail -n +2 "$dir/spec.md"; } >"$dir/spec.md.tmp" && mv "$dir/spec.md.tmp" "$dir/spec.md"
    fi
    [ -s "$dir/testing.md" ] || printf 'TODO(spec) Describe the unit tests this change needs and what each proves. If unit tests do not apply, replace this with a first line "N/A: <reason>".\n' >"$dir/testing.md"
    if [ -z "$tool" ] || [ "$(python3 "$SPEC_TOOL_PY" field "$(tool_decl "$tool")" drawings)" != optional ]; then
      [ -s "$dir/architecture.excalidraw" ] || starter architecture "Architecture level: draw the parts of the system this change touches and how they connect."
      [ -s "$dir/program.excalidraw" ] || starter program "Program level: draw the modules, functions or calls inside the change."
    fi
    if [ -n "$tool" ]; then
      python3 - "$SPEC_TOOL_PY" "$(tool_decl "$tool")" "$tool" >"$dir/tool-instructions.md" <<'PY'
import json, sys
_, decl, name = sys.argv[1:4]
d = json.load(open(decl))
print("# Writing this spec with the %s tool\n" % name)
print("The owner set an external spec tool for this project. Run these steps in your copy of the project, in order, instead of writing spec.md by hand:\n")
for s in d["skills"]:
    print("- `%s`: run `%s`%s%s" % (s["id"], s["run"], " when " + s["when"] if s.get("when") else "", " (leaves %s)" % s["produces"] if s.get("produces") else ""))
print("\nThe owner's draft is input to the tool: give it `spec.md` beside this file, and `description.md` when there is one.")
print("\nThe spec reviews number acceptance criteria from the tool's files: give its spec an `Acceptance criteria` section with one bullet each.")
print("\nThen commit the tool's files and run `fm-spec.sh adopt <task-id>`; `fm-spec.sh check` runs the declared checks before you ask for approval.")
print("The tool may ask its human partner questions or for sign-off: send each question through `needs-decision`, and treat the tool's own sign-off as replaced by the owner's approval in the deck, never duplicated.")
print("The unit-testing section (`testing.md`), the issue, the tests-first steps and the owner's approval hold work exactly as without a tool; the tool's task list is an input to `testing.md`.")
print("Re-adopt after every revision, so the owner approves exactly the files they saw.")
PY
    fi
    python3 - "$dir/spec.json" "$id" "$title" "$project" "$issue" "$cmd" "$adopt" "$keep_local" "$tool" <<'PY'
import json, os, sys
f, task, title, project, issue, cmd, adopt, keep_local, tool = sys.argv[1:10]
d = json.load(open(f)) if adopt == "1" else {"schema": "qm-spec.v1", "task": task, "decision": None}
d.update({"title": title, "project": project or None})
if tool:
    d["tool"] = {"name": tool, **(d.get("tool") or {})}
if issue or "issue" not in d:
    d["issue"] = issue or None
if keep_local == "1":
    d["local"] = True
if cmd == "draft":
    d["draft"] = True
else:
    d.pop("draft", None)
with open(f + ".tmp", "w") as out:
    json.dump(d, out, indent=2)
    out.write("\n")
os.replace(f + ".tmp", f)
PY
    if [ "$adopt" = 1 ]; then echo "adopted the owner's draft: $dir"; else echo "created: $dir"; fi
    ;;
  issue)
    need_spec
    [ "$#" -eq 1 ] || die "usage: fm-spec.sh issue <task-id> <url>"
    case "$1" in https://*|none) ;; *) die "the issue url must start with https:// (or say none for a project with no issue tracker)" ;; esac
    set_meta issue "$1"
    echo "recorded issue: $1"
    ;;
  check)
    check cmds
    echo "ok: spec for $id is ready to publish"
    ;;
  adopt)
    need_spec
    [ -n "$(tool_name)" ] || die "$id has no external spec tool (set spec-tool=<name> for its project, then init)"
    tool_run adopt
    ;;
  check-build)
    need_spec
    [ -n "$(tool_name)" ] || die "$id has no external spec tool"
    tool_run checks after_build
    tool_run show-changed
    ;;
  comment)
    check
    post="$dir/post"
    rm -rf "$post"
    mkdir -p "$post"
    attach=()
    {
      printf '<!-- qm-spec:%s -->\n' "$id"
      printf '## Spec: %s\n\n' "$(meta title)"
      cat "$dir/spec.md"
      if [ -n "$(tool_name)" ]; then
        python3 -c 'import json,sys; [print(c) for c in (json.load(open(sys.argv[1])).get("tool") or {}).get("covers", [])]' "$dir/spec.json" |
          while read -r cf; do
            printf '\n\n### %s\n\n' "$cf"
            case "$cf" in
              *.md) cat "$dir/tool/$cf" ;;
              *) printf '````\n'; cat "$dir/tool/$cf"; printf '\n````' ;;
            esac
          done
      fi
      printf '\n\n## Unit testing\n\n'
      cat "$dir/testing.md"
      if [ -s "$dir/test-report.md" ]; then
        printf '\n\n## Tests built\n\n'
        cat "$dir/test-report.md"
        if [ -n "$(recorded_tests)" ]; then
          printf '\n\nRecorded test files (locked once approved):\n\n'
          recorded_tests | sed 's/^/- /'
        fi
      fi
      while IFS=$'\t' read -r did dtitle; do
        # A drawing with nothing on it (a fresh extra diagram) has nothing to show.
        [ "$(scene_elements "$dir/$did.excalidraw")" -gt 0 ] || continue
        python3 "$SELF_DIR/fm-spec-render.py" "$dir/$did.excalidraw" "$post/$did.svg" || die "could not render $did.excalidraw"
        attach+=(--attach "./$did.svg")
        printf '\n\n### %s\n\n![%s](./%s.svg)' "$dtitle" "$dtitle" "$did"
      done < <(diagrams)
      printf '\n'
    } >"$post/comment.md"
    cat "$post/comment.md"
    if [[ "$(meta issue)" =~ ^https://github\.com/([^/]+/[^/]+)/issues/([0-9]+)$ ]]; then
      printf 'post it with: (cd %q && gh-axi issue comment %s -R %s --body-file comment.md %s && %q/fm-spec.sh outdate %s)\n' "$post" "${BASH_REMATCH[2]}" "${BASH_REMATCH[1]}" "${attach[*]-}" "$SELF_DIR" "$id" >&2
    else
      printf 'post %s/comment.md on the issue, and attach the SVG files beside it if the tracker takes attachments\n' "$post" >&2
    fi
    ;;
  outdate)
    # Never fatal: the new comment already stands, so a failed minimize is only reported.
    if [[ "$(meta issue)" =~ ^https://github\.com/([^/]+/[^/]+)/issues/([0-9]+)$ ]]; then
      python3 "$SELF_DIR/fm-spec-outdate.py" "${FM_SPEC_GH:-gh}" "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "$id" \
        || echo "fm-spec: could not collapse every earlier spec comment; the new one is posted" >&2
    else
      echo "outdate: not a GitHub issue, earlier spec comments left as they are"
    fi
    ;;
  request)
    tests=0 tchange=0 why="" capkind=""
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --review-cap) capkind=${2:?--review-cap needs test or conformance}; shift 2 ;;
        --tests) tests=1; shift ;;
        --test-change) tchange=1; shift ;;
        --reason) [ "$#" -ge 2 ] || die "--reason needs the plain-words reason"; why=$2; shift 2 ;;
        *) die "unknown option: $1" ;;
      esac
    done
    [ "$tests$tchange" != 11 ] || die "--tests and --test-change are separate requests"
    if [ -n "$capkind" ]; then
      need_spec
      case "$capkind" in test|conformance) ;; *) die "--review-cap takes test or conformance" ;; esac
      hold="$id-$capkind-cap"
      n=1
      while :; do
        case "$(hold_state "$hold")" in
          open) echo "already awaiting an answer: $hold"; exit 0 ;;
          closed|approved) n=$((n + 1)) hold="$id-$capkind-cap-$n" ;;
          *) break ;;
        esac
      done
      args=(hold "$hold" --title "Review limit reached: $(meta title)" --origin "$id" --reason "$(python3 "$REVIEW_PY" cap-text "$dir" "$capkind")"
        --option "Accept as they stand=Accept the remaining findings as they stand."
        --option "One more round=Allow one more review round, counted separately."
        --option "Stop=Stop the reviews here and go on without them.")
      [ -z "$(meta project)" ] || args+=(--repo "$(meta project)")
      "$HOLD" "${args[@]}"
      echo "awaiting an answer: $hold"
      exit 0
    fi
    [ -z "$why" ] || [ "$tchange" = 1 ] || die "--reason is only for --test-change"
    [ "$tchange" = 0 ] || [ -n "$why" ] || die "--test-change needs --reason \"<plain words>\": the owner never sees the worker's raw text"
    if [ "$tchange" = 1 ]; then
      need_spec
      hold="$id-test-change"
      [ "$(hold_state "$hold")" = open ] && { echo "already awaiting an answer: $hold"; exit 0; }
      args=(hold "$hold" --title "Change an approved test: $(meta title)" --origin "$id" --reason "$why"
        --option "Allow=Yes, the worker may change that approved test and record it again."
        --option "Show me first=Not yet. Show me the change first.")
      [ -z "$(meta project)" ] || args+=(--repo "$(meta project)")
      "$HOLD" "${args[@]}"
      echo "awaiting an answer: $hold"
      exit 0
    fi
    check
    capped=$(capped_checks)
    if [ -n "$(tool_name)" ] && [ -z "$capped" ]; then
      tool_run checks before_approval || { capped=$(capped_checks); [ -n "$capped" ] || exit 1; }
    fi
    if [ -n "$(tool_name)" ] && [ "$tests" = 0 ]; then
      tool_run verify
      if [ "$(python3 "$SPEC_TOOL_PY" field "$(tool_decl "$(tool_name)")" proof.required)" = true ]; then
        proof=$("$SELF_DIR/fm-step-proof.sh" --task "$id" --declaration "$(tool_decl "$(tool_name)")" --repo "$TOOL_REPO") \
          || die "the $(tool_name) tool declares proof as required, and the proof could not be read"
        printf '%s\n' "$proof" | awk -F'\t' 'NF > 1 { n++; if ($2 != "proven" && $2 != "skipped") bad = 1 } END { exit bad || !n }' \
          || die "the $(tool_name) tool declares proof as required, and a declared step is unproven or hand-written (fm-step-proof.sh --task $id shows which)"
      fi
    fi
    if [ "$tests" = 1 ]; then
      [ -n "$(recorded_tests)" ] || die "no tests are recorded for $id: run fm-spec.sh tests first"
      hold="$id-tests-approval" field=tests_decision label="Approve tests" what="the tests"
      reason="Review the unit tests the worker wrote first: the test list and what each proves are under Tests built on the deck's Spec page. Then approve them or ask for changes. The worker waits for this and will not change an approved test without asking you."
    else
      hold="$id-spec-approval" field=decision label="Approve spec" what="the spec"
      reason="Review the spec and its diagrams on the deck's Spec page, then approve it or ask for changes. The worker waits for this."
      [ -z "$capped" ] || reason="$reason These checks still fail after three passes: $capped. Approving accepts what remains."
    fi
    dec=$(meta "$field")
    if [ -n "$dec" ]; then
      st=$(hold_state "$dec")
      [ "$st" != open ] || { echo "already awaiting approval: $dec"; exit 0; }
      [ "$tests" = 1 ] && [ "$st" = closed ] || die "the approval hold $dec is no longer open ($st); a revision of $what needs the captain's call, not a new hold"
      n=${dec#"$hold"}
      n=${n#-}
      case $n in ''|*[!0-9]*) n=1 ;; esac
      hold="$hold-$((n + 1))"
    fi
    if [ "$tests" = 1 ] && [ "$(testing_state)" = yes ]; then
      switch=$(python3 "$REVIEW_PY" resolve "$dir" test "" "$DATA" "$CONFIG") || exit 1
      case "$switch" in
        "test-review: on"*)
          read -r rstate rcap <<<"$(python3 "$REVIEW_PY" test-state "$dir")"
          case "$rstate" in
            working) echo "the test review is in progress (the reviewer is working); ask again when it has written test-review.md" >&2; exit 4 ;;
            none|stale)
              [ "$rcap" = capped ] || { echo "a test review is needed first: dispatch the read-only test reviewer (spec-phase skill), or when none can run record that with: fm-spec.sh review $id test --reviewer <task> --unavailable <why>" >&2; exit 4; } ;;
          esac ;;
      esac
    fi
    repo=$(meta project)
    next=" Start the implementation."
    [ "$tests" = 1 ] || [ "$(testing_state)" = na ] || next=" Write, record and publish only the unit tests; do not implement yet."
    args=(hold "$hold" --title "$label: $(meta title)" --origin "$id" --reason "$reason"
      --option "$label=$what approved.$next")
    [ -z "$repo" ] || args+=(--repo "$repo")
    "$HOLD" "${args[@]}"
    set_meta "$field" "$hold"
    [ "$tests" = 0 ] || python3 "$REVIEW_PY" close-window "$dir"
    echo "awaiting approval: $hold"
    ;;
  tests)
    need_spec
    amend="" files=() drops=()
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --amend) [ "$#" -ge 2 ] || die "--amend needs the reason"; amend=$2; shift 2 ;;
        --drop) [ "$#" -ge 2 ] || die "--drop needs a test file"; drops+=("$2"); shift 2 ;;
        -*) die "unknown option: $1" ;;
        *) files+=("$1"); shift ;;
      esac
    done
    [ "${#drops[@]}" -eq 0 ] || [ -n "$amend" ] || die "--drop only goes with --amend <why>: nothing is dropped from the approved tests without the owner's OK"
    [ "${#files[@]}" -gt 0 ] || [ "${#drops[@]}" -gt 0 ] || die "usage: fm-spec.sh tests <task-id> [--amend <why> [--drop <test-file>]...] <test-file>..."
    [ "$(testing_state)" = yes ] || die "this spec's unit-testing section does not call for tests ($(testing_state)); nothing to record"
    [ -s "$dir/test-report.md" ] || die "write test-report.md first: the tests, the file each is in, and what each proves"
    ! grep -q 'TODO(spec)' "$dir/test-report.md" || die "test-report.md still has TODO(spec) markers"
    locked=0
    dec=$(meta tests_decision)
    if [ -n "$dec" ]; then
      case "$(hold_state "$dec")" in
        approved) locked=1 ;;
        unknown) [ -n "$amend" ] || die "cannot read whether the owner approved the tests ($dec); try again"; locked=1 ;;
      esac
    fi
    [ "$locked" = 0 ] || [ -n "$amend" ] || die "the owner approved these tests; changing one needs the owner's OK first (needs-decision keyed test-change, then --amend <why>)"
    [ -z "$amend" ] || [ "$locked" = 1 ] || die "--amend is only for tests the owner already approved"
    python3 "$REVIEW_PY" session "$dir" "${FM_SESSION_ID:-${CLAUDE_CODE_SESSION_ID:-}}"
    pairs=()
    for f in ${files[@]+"${files[@]}"}; do
      abs=$(realpath -- "$f" 2>/dev/null) || die "no such file: $f"
      top=$(git -C "$(dirname "$abs")" rev-parse --show-toplevel 2>/dev/null) || die "$f is not in a git repository"
      rel=${abs#"$top"/}
      blob=$(git -C "$top" rev-parse --verify -q "HEAD:$rel") || die "$rel is not committed: commit the tests, then record them"
      git -C "$top" diff --quiet HEAD -- "$rel" || die "$rel has uncommitted changes: commit the tests, then record them"
      pairs+=("$rel" "$blob")
    done
    dropped=()
    for f in ${drops[@]+"${drops[@]}"}; do
      abs=$(python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$f")
      at=$(dirname "$abs")
      while [ ! -d "$at" ]; do at=$(dirname "$at"); done
      top=$(git -C "$at" rev-parse --show-toplevel 2>/dev/null) || die "$f is not in a git repository"
      dropped+=("${abs#"$top"/}")
    done
    [ -n "$amend" ] || python3 "$REVIEW_PY" revise "$dir" ${pairs[@]+"${pairs[@]}"} || exit 1
    python3 - "$dir/spec.json" "$amend" "${#dropped[@]}" ${dropped[@]+"${dropped[@]}"} ${pairs[@]+"${pairs[@]}"} <<'PY'
import datetime, json, os, sys
f, why, nd, *rest = sys.argv[1:]
nd = int(nd)
drops, flat = rest[:nd], rest[nd:]
d = json.load(open(f))
now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
t = d.get("tests") or {}
new = dict(zip(flat[0::2], flat[1::2]))
if why:
    # An amendment merges: named files get their new blobs, every other approved file stays, only --drop removes one.
    merged = dict(t.get("files") or {})
    for p in drops:
        if p not in merged:
            sys.exit("fm-spec: --drop %s: not a recorded approved test" % p)
        del merged[p]
    merged.update(new)
    if not merged:
        sys.exit("fm-spec: that amendment would leave no approved tests recorded")
    t["files"] = merged
else:
    t["files"] = new
t["recorded"] = now
t.setdefault("amendments", [])
if why:
    entry = {"at": now, "why": why}
    if drops:
        entry["dropped"] = drops
    t["amendments"].append(entry)
d["tests"] = t
with open(f + ".tmp", "w") as out:
    json.dump(d, out, indent=2)
    out.write("\n")
os.replace(f + ".tmp", f)
PY
    if [ -n "$amend" ]; then echo "amended ${#files[@]} approved test file(s), dropped ${#dropped[@]}, others kept; amendment logged: $amend"; else echo "recorded ${#files[@]} test file(s)"; fi
    ;;
  test-review|conformance)
    kind=${cmd%-review}
    need_spec
    sub=${1:-status}
    [ "$#" -eq 0 ] || shift
    case "$sub" in
      on|off)
        set_meta "${kind}_switch" "$sub"
        [ "$kind" != conformance ] || post_status
        python3 "$REVIEW_PY" resolve "$dir" "$kind" "" "$DATA" "$CONFIG" ;;
      start)
        : >"$dir/$cmd.working"
        if [ "$kind" = conformance ]; then
          head="" srepo=""
          while [ "$#" -gt 0 ]; do case "$1" in --head) head=${2:?}; shift 2 ;; --status-repo) srepo=${2:?}; shift 2 ;; *) die "unknown option: $1" ;; esac; done
          if [ -n "$srepo" ] && [ -n "$head" ]; then
            set_meta status_repo "$srepo"
            set_meta status_head "$head"
            "$STATUS_SH" "$srepo" "$head" pending "Conformance review in progress" || true
          fi
        fi
        echo "marked: the $cmd reviewer is working" ;;
      status)
        # One write at the end, so a reader that stops at the first match never breaks the pipe.
        out=$(python3 "$REVIEW_PY" resolve "$dir" "$kind" "" "$DATA" "$CONFIG")
        if [ "$kind" = test ]; then
          read -r rstate rcap <<<"$(python3 "$REVIEW_PY" test-state "$dir")"
          out+=$'\n'"state: $rstate ($rcap)"
          [ "$rstate" != unreviewed ] || out+=$'\n'$(python3 -c 'import json,sys; print("reason: " + str((json.load(open(sys.argv[1])).get("test_review") or {}).get("reason")))' "$dir/spec.json")
        else
          out+=$'\n'$(python3 "$REVIEW_PY" state "$dir" "$DATA" "$CONFIG" | python3 -c 'import json,sys; c=json.load(sys.stdin)["conformance"]; print("state: %s, open High: %s" % (c["state"], ", ".join(c["openHigh"]) or "none"))')
        fi
        printf '%s\n' "$out" ;;
      *) die "usage: fm-spec.sh $cmd <task-id> on|off|start|status" ;;
    esac
    ;;
  review)
    need_spec
    kind=${1:-}; case "$kind" in test|conformance) shift ;; *) die "usage: fm-spec.sh review <task-id> test|conformance --reviewer <task> (--file <report> | --unavailable <why>)" ;; esac
    srepo="" head=""
    rargs=()
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --status-repo) srepo=${2:?--status-repo needs owner/repo}; shift 2 ;;
        --head) head=${2:?--head needs a sha}; rargs+=("$1" "$2"); shift 2 ;;
        --reviewer|--session|--builder-session|--since|--repo|--file|--unavailable) [ "$#" -ge 2 ] || die "$1 needs a value"; rargs+=("$1" "$2"); shift 2 ;;
        *) die "unknown option: $1" ;;
      esac
    done
    python3 "$REVIEW_PY" record "$dir" "$kind" ${rargs[@]+"${rargs[@]}"}
    if [ "$kind" = conformance ]; then
      [ -z "$srepo" ] || set_meta status_repo "$srepo"
      [ -z "$head" ] || set_meta status_head "$head"
      post_status
    fi
    ;;
  review-state) need_spec; python3 "$REVIEW_PY" state "$dir" "$DATA" "$CONFIG" ;;
  grant)
    need_spec
    case "${1:-}" in test|conformance) python3 "$REVIEW_PY" grant "$dir" "$1" ;; *) die "usage: fm-spec.sh grant <task-id> test|conformance" ;; esac
    [ "$1" != conformance ] || post_status
    ;;
  cap-choice)
    need_spec
    case "${1:-} ${2:-}" in "test accept"|"test stop"|"conformance accept"|"conformance stop") ;; *) die "usage: fm-spec.sh cap-choice <task-id> test|conformance accept|stop" ;; esac
    python3 "$REVIEW_PY" cap-choice "$dir" "$1" "$2"
    [ "$1" != conformance ] || post_status
    ;;
  verify-conformance)
    head="" repo="" ifs=()
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --head) head=${2:?--head needs a sha}; shift 2 ;;
        --repo) repo=${2:?--repo needs a dir}; shift 2 ;;
        --if-spec) ifs=(--if-spec); shift ;;
        *) die "unknown option: $1" ;;
      esac
    done
    python3 "$REVIEW_PY" verify "$dir" "$DATA" "$CONFIG" --head "$head" ${repo:+--repo "$repo"} ${ifs[@]+"${ifs[@]}"}
    ;;
  as-built)
    need_spec
    item=${1:?usage: fm-spec.sh as-built <task-id> <item> accepted|deferred --note <text> [--issue <url>]} state=${2:?usage: fm-spec.sh as-built <task-id> <item> accepted|deferred --note <text> [--issue <url>]}
    shift 2
    case "$state" in accepted|deferred) ;; *) die "as-built state must be accepted or deferred" ;; esac
    python3 "$REVIEW_PY" as-built "$dir" "$item" "$state" "$@"
    post_status
    ;;
  verify-tests)
    repo=. ref=HEAD if_spec=0
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --if-spec) if_spec=1; shift; continue ;;
        --repo) repo=${2:?--repo needs a value} ;;
        --ref) ref=${2:?--ref needs a value} ;;
        *) die "unknown option: $1" ;;
      esac
      shift 2
    done
    [ "$if_spec" = 0 ] || [ -f "$dir/spec.json" ] || { echo "ok: $id has no spec"; exit 0; }
    need_spec
    case "$(testing_state)" in
      legacy) echo "ok: this spec predates the unit-testing section"; exit 0 ;;
      na) echo "ok: the spec says unit tests do not apply"; exit 0 ;;
    esac
    [ -n "$(recorded_tests)" ] || die "the spec calls for unit tests but none were recorded and approved (write them first, fm-spec.sh tests, then the owner's Approve tests)"
    dec=$(meta tests_decision)
    [ -n "$dec" ] || die "the recorded tests were never put to the owner (fm-spec.sh request $id --tests)"
    case "$(hold_state "$dec")" in
      open) die "the owner has not approved the recorded tests yet ($dec is still open)" ;;
      closed|gone) die "the owner never approved the recorded tests ($dec closed without Approve tests, or is missing)" ;;
      unknown) die "cannot read whether the owner approved the tests ($dec); try again" ;;
    esac
    bad=0
    while IFS=$'\t' read -r want path; do
      now=$(git -C "$repo" rev-parse --verify -q "$ref:$path" 2>/dev/null || true)
      if [ -z "$now" ]; then
        printf 'fm-spec: approved test %s is missing at %s\n' "$path" "$ref" >&2
        bad=1
      elif [ "$now" != "$want" ]; then
        printf 'fm-spec: approved test %s was changed (at %s)\n' "$path" "$ref" >&2
        bad=1
      fi
    done < <(recorded_tests blobs)
    [ "$bad" = 0 ] || die "approved tests must not be changed to make them pass; ask the owner (needs-decision keyed test-change) and, once they agree, tests --amend <why>"
    echo "ok: $(recorded_tests | wc -l | tr -d ' ') approved test file(s) unchanged at $ref"
    python3 -c 'import json,sys; [print("amended with the owner'"'"'s OK: " + a["why"] + " (" + a["at"] + ")" + ("; dropped: " + ", ".join(a["dropped"]) if a.get("dropped") else "")) for a in json.load(open(sys.argv[1])).get("tests",{}).get("amendments",[])]' "$dir/spec.json"
    ;;
  *) die "unknown command: $cmd" ;;
esac
