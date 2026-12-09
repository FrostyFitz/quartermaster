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
#   fm-spec.sh request <task-id>                                                  (supervisor)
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
#
# Test seam: FM_DATA_OVERRIDE moves the data directory, as for the other tools.
set -euo pipefail

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FM_ROOT="$(cd "$SELF_DIR/.." && pwd)"
FM_HOME="${FM_HOME:-$FM_ROOT}"
DATA="${FM_DATA_OVERRIDE:-$FM_HOME/data}"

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
        printf '# TODO(spec) title\n\n'
        [ -z "$description" ] || printf '## What the owner asked for\n%s\n\n' "$description"
        printf '## What changes\nTODO(spec)\n\n## Why\nTODO(spec)\n\n## Acceptance criteria\n- TODO(spec)\n\n## Out of scope\n- TODO(spec)\n'
      } >"$dir/spec.md"
    fi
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
    deck_url=$(sed 's/?.*//; s|/*$||' "$FM_HOME/state/deck/url" 2>/dev/null | head -1 || true)
    attach=()
    {
      printf '<!-- qm-spec:%s -->\n' "$id"
      printf '## Spec: %s\n\n' "$(meta title)"
      cat "$dir/spec.md"
      while IFS=$'\t' read -r did dtitle; do
        # A drawing with nothing on it (a fresh extra diagram) has nothing to show.
        [ "$(scene_elements "$dir/$did.excalidraw")" -gt 0 ] || continue
        python3 "$SELF_DIR/fm-spec-render.py" "$dir/$did.excalidraw" "$post/$did.svg" || die "could not render $did.excalidraw"
        attach+=(--attach "./$did.svg")
        printf '\n\n### %s\n\n![%s](./%s.svg)' "$dtitle" "$dtitle" "$did"
      done < <(diagrams)
      printf '\n'
      if [ -n "$deck_url" ]; then
        printf '\nLive drawings, editable by the owner: %s/spec/%s\n' "$deck_url" "$id"
      fi
    } >"$post/comment.md"
    cat "$post/comment.md"
    if [[ "$(meta issue)" =~ ^https://github\.com/([^/]+/[^/]+)/issues/([0-9]+)$ ]]; then
      printf 'post it with: (cd %q && gh-axi issue comment %s -R %s --body-file comment.md %s)\n' "$post" "${BASH_REMATCH[2]}" "${BASH_REMATCH[1]}" "${attach[*]}" >&2
    else
      printf 'post %s/comment.md on the issue, and attach the SVG files beside it if the tracker takes attachments\n' "$post" >&2
    fi
    ;;
  request)
    check
    hold="$id-spec-approval"
    if [ -n "$(meta decision)" ]; then
      "$SELF_DIR/fm-captain-hold.sh" open "$hold" >/dev/null 2>&1 \
        && { echo "already awaiting approval: $hold"; exit 0; }
      die "the approval hold $hold is no longer open (answered or dropped); a revised spec needs the captain's call, not a new hold"
    fi
    repo=$(meta project)
    args=(hold "$hold" --title "Approve spec: $(meta title)" --origin "$id"
      --reason "Review the spec and its diagrams on the deck's Spec page, then approve it or ask for changes. The worker waits for this."
      --option "Approve spec=Spec approved. Start the implementation.")
    [ -z "$repo" ] || args+=(--repo "$repo")
    "$SELF_DIR/fm-captain-hold.sh" "${args[@]}"
    set_meta decision "$hold"
    echo "awaiting approval: $hold"
    ;;
  *) die "unknown command: $cmd" ;;
esac
