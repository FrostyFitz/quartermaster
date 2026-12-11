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
#   fm-spec.sh draft <task-id> --title <title> [--project <name>] [--description <text>]   (deck)
#   fm-spec.sh issue <task-id> <url|none>                                         (worker)
#   fm-spec.sh check <task-id>                                                    (worker)
#   fm-spec.sh comment <task-id>                                                  (worker)
#   fm-spec.sh request <task-id> [--tests | --test-change --reason <text>]        (supervisor)
#   fm-spec.sh tests <task-id> [--amend <why>] <test-file>...                     (worker)
#   fm-spec.sh verify-tests <task-id> [--if-spec] [--repo <dir>] [--ref <ref>]    (worker, supervisor)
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
# logged in spec.json), and `verify-tests` fails when a recorded file is changed or missing at the
# ref (default HEAD) in the repo (default the current directory; --if-spec passes a task with no
# spec), or when the spec needs tests that
# were never recorded and approved. bin/fm-dod-lib.sh runs it before accepting a ship `done:`.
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

die() { printf 'fm-spec: %s\n' "$*" >&2; exit 1; }
usage() { sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; }

command -v python3 >/dev/null 2>&1 || die "python3 is required"

case "${1:-}" in
  -h|--help) usage; exit 0 ;;
  '') usage >&2; exit 2 ;;
esac
cmd=$1
shift
[ "$#" -ge 1 ] || die "$cmd needs a task id"
id=$1
shift
printf '%s' "$id" | grep -Eq '^[a-z0-9][a-z0-9._-]{0,63}$' || die "invalid task id: $id"
dir="$DATA/$id/spec"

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

check() {
  need_spec
  [ -s "$dir/spec.md" ] || die "spec.md is missing or empty"
  ! grep -q 'TODO(spec)' "$dir/spec.md" || die "spec.md still has TODO(spec) markers"
  local d f
  [ -s "$dir/testing.md" ] || die "testing.md is missing or empty: describe the unit tests, or write N/A: <reason> when they do not apply (docs/specs.md)"
  ! grep -q 'TODO(spec)' "$dir/testing.md" || die "testing.md still has TODO(spec) markers"
  [ "$(testing_state)" != bare ] || die "testing.md says N/A without a reason: write N/A: <reason>"
  for d in architecture program; do
    f="$dir/$d.excalidraw"
    [ -e "$f" ] || die "$d.excalidraw is missing: draw the $d diagram there (an older $d.mmd is read-only history, see docs/specs.md)"
    [ "$(scene_elements "$f" || echo 0)" -gt 0 ] || die "$d.excalidraw has nothing drawn, or is not an Excalidraw scene"
    ! grep -q 'TODO(spec)' "$f" || die "$d.excalidraw still has its TODO(spec) starter text"
  done
  for f in "$dir"/*.excalidraw; do
    scene_elements "$f" >/dev/null || die "$(basename "$f") must be an Excalidraw scene: JSON with \"type\": \"excalidraw\" and an \"elements\" array"
  done
  [ -n "$(meta issue)" ] || die "no issue url recorded (create or find the issue, then: fm-spec.sh issue $id <url>)"
}

case "$cmd" in
  init|draft)
    title="" project="" issue="" description=""
    while [ "$#" -gt 0 ]; do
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
    mkdir -p "$dir"
    # Starter files only where nothing is written yet, so a draft's text and drawings carry over untouched.
    if [ ! -s "$dir/spec.md" ]; then
      {
        printf '# %s\n\n' "$title"
        [ -z "$description" ] || printf '## What the owner asked for\n%s\n\n' "$description"
        printf '## What changes\nTODO(spec)\n\n## Why\nTODO(spec)\n\n## Acceptance criteria\n- TODO(spec)\n\n## Out of scope\n- TODO(spec)\n'
      } >"$dir/spec.md"
    fi
    # A draft from before the title fix still has the placeholder heading; give it the real one.
    if [ "$(head -n1 "$dir/spec.md")" = "# TODO(spec) title" ]; then
      { printf '# %s\n' "$title"; tail -n +2 "$dir/spec.md"; } >"$dir/spec.md.tmp" && mv "$dir/spec.md.tmp" "$dir/spec.md"
    fi
    [ -s "$dir/testing.md" ] || printf 'TODO(spec) Describe the unit tests this change needs and what each proves. If unit tests do not apply, replace this with a first line "N/A: <reason>".\n' >"$dir/testing.md"
    [ -s "$dir/architecture.excalidraw" ] || starter architecture "Architecture level: draw the parts of the system this change touches and how they connect."
    [ -s "$dir/program.excalidraw" ] || starter program "Program level: draw the modules, functions or calls inside the change."
    python3 - "$dir/spec.json" "$id" "$title" "$project" "$issue" "$cmd" "$adopt" <<'PY'
import json, os, sys
f, task, title, project, issue, cmd, adopt = sys.argv[1:8]
d = json.load(open(f)) if adopt == "1" else {"schema": "qm-spec.v1", "task": task, "decision": None}
d.update({"title": title, "project": project or None})
if issue or "issue" not in d:
    d["issue"] = issue or None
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
    check
    echo "ok: spec for $id is ready to publish"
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
      printf 'post it with: (cd %q && gh-axi issue comment %s -R %s --body-file comment.md %s)\n' "$post" "${BASH_REMATCH[2]}" "${BASH_REMATCH[1]}" "${attach[*]}" >&2
    else
      printf 'post %s/comment.md on the issue, and attach the SVG files beside it if the tracker takes attachments\n' "$post" >&2
    fi
    ;;
  request)
    tests=0 tchange=0 why=""
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --tests) tests=1; shift ;;
        --test-change) tchange=1; shift ;;
        --reason) [ "$#" -ge 2 ] || die "--reason needs the plain-words reason"; why=$2; shift 2 ;;
        *) die "unknown option: $1" ;;
      esac
    done
    [ "$tests$tchange" != 11 ] || die "--tests and --test-change are separate requests"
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
    if [ "$tests" = 1 ]; then
      [ -n "$(recorded_tests)" ] || die "no tests are recorded for $id: run fm-spec.sh tests first"
      hold="$id-tests-approval" field=tests_decision label="Approve tests" what="the tests"
      reason="Review the unit tests the worker wrote first: the test list and what each proves are under Tests built on the deck's Spec page. Then approve them or ask for changes. The worker waits for this and will not change an approved test without asking you."
    else
      hold="$id-spec-approval" field=decision label="Approve spec" what="the spec"
      reason="Review the spec and its diagrams on the deck's Spec page, then approve it or ask for changes. The worker waits for this."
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
    repo=$(meta project)
    next=" Start the implementation."
    [ "$tests" = 1 ] || [ "$(testing_state)" = na ] || next=" Write, record and publish only the unit tests; do not implement yet."
    args=(hold "$hold" --title "$label: $(meta title)" --origin "$id" --reason "$reason"
      --option "$label=$what approved.$next")
    [ -z "$repo" ] || args+=(--repo "$repo")
    "$HOLD" "${args[@]}"
    set_meta "$field" "$hold"
    echo "awaiting approval: $hold"
    ;;
  tests)
    need_spec
    amend="" files=()
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --amend) [ "$#" -ge 2 ] || die "--amend needs the reason"; amend=$2; shift 2 ;;
        -*) die "unknown option: $1" ;;
        *) files+=("$1"); shift ;;
      esac
    done
    [ "${#files[@]}" -gt 0 ] || die "usage: fm-spec.sh tests <task-id> [--amend <why>] <test-file>..."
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
    pairs=()
    for f in "${files[@]}"; do
      abs=$(realpath -- "$f" 2>/dev/null) || die "no such file: $f"
      top=$(git -C "$(dirname "$abs")" rev-parse --show-toplevel 2>/dev/null) || die "$f is not in a git repository"
      rel=${abs#"$top"/}
      blob=$(git -C "$top" rev-parse --verify -q "HEAD:$rel") || die "$rel is not committed: commit the tests, then record them"
      git -C "$top" diff --quiet HEAD -- "$rel" || die "$rel has uncommitted changes: commit the tests, then record them"
      pairs+=("$rel" "$blob")
    done
    python3 - "$dir/spec.json" "$amend" "${pairs[@]}" <<'PY'
import datetime, json, os, sys
f, why, *flat = sys.argv[1:]
d = json.load(open(f))
now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
t = d.get("tests") or {}
t["files"] = dict(zip(flat[0::2], flat[1::2]))
t["recorded"] = now
t.setdefault("amendments", [])
if why:
    t["amendments"].append({"at": now, "why": why})
d["tests"] = t
with open(f + ".tmp", "w") as out:
    json.dump(d, out, indent=2)
    out.write("\n")
os.replace(f + ".tmp", f)
PY
    if [ -n "$amend" ]; then echo "re-recorded ${#files[@]} approved test file(s), amendment logged: $amend"; else echo "recorded ${#files[@]} test file(s)"; fi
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
    python3 -c 'import json,sys; [print("amended with the owner'"'"'s OK: " + a["why"] + " (" + a["at"] + ")") for a in json.load(open(sys.argv[1])).get("tests",{}).get("amendments",[])]' "$dir/spec.json"
    ;;
  *) die "unknown command: $cmd" ;;
esac
