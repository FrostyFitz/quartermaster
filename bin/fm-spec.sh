#!/usr/bin/env bash
# fm-spec.sh - the spec phase's files: scaffold, check, post to the issue, request approval.
#
# Every ship task writes a spec before implementing; docs/specs.md owns the format and
# the phase, and the deck's Spec page shows and edits these files live. A spec is the
# directory data/<task-id>/spec/ holding spec.json (task, title, project, issue,
# decision), spec.md, architecture.mmd and program.mmd (Mermaid), and optionally
# canvas.excalidraw (a freehand drawing the captain and the worker both edit: plain
# Excalidraw scene JSON, format in docs/specs.md).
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
# the same files as init and marks spec.json "draft": true; the deck then saves whatever text,
# diagrams and drawing the captain entered into them. When Quartermaster dispatches the task under
# that id, the worker's init ADOPTS the draft instead of refusing: it keeps the captain's title and project and every file that already
# has content, writes starters only for empty or missing ones, and clears the draft flag. init on
# any other existing spec still refuses.
#
# init writes starter files that still carry TODO(spec) markers; edit the three
# files in place (the captain edits the same files in the deck), then run check,
# which refuses leftover markers, an empty file, a diagram that does not open with a
# Mermaid diagram keyword, a canvas.excalidraw that is not an Excalidraw scene, and a
# missing issue url. comment prints the markdown to
# post on the task's issue or work item (the spec text and both diagrams as mermaid
# blocks; GitHub renders them, Azure DevOps shows them as code; a drawing cannot be
# rendered by either, so it goes in as the scene JSON in a collapsed block that
# excalidraw.com opens, plus a link to the deck's Spec page when the deck is running),
# led by a marker line
# so a re-post is recognisable. issue records the issue url once the worker has
# created or found it; `none` is for a project with no forge issue tracker (local-only).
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

# scene_elements: the number of drawn (not deleted) elements in canvas.excalidraw; fails when it is not a scene.
scene_elements() {
  python3 -c '
import json, sys
d = json.load(open(sys.argv[1]))
assert d["type"] == "excalidraw" and isinstance(d["elements"], list)
print(sum(1 for e in d["elements"] if not e.get("isDeleted")))' "$dir/canvas.excalidraw" 2>/dev/null
}

check() {
  need_spec
  local f
  for f in spec.md architecture.mmd program.mmd; do
    [ -s "$dir/$f" ] || die "$f is missing or empty"
    ! grep -q 'TODO(spec)' "$dir/$f" || die "$f still has TODO(spec) markers"
  done
  local d
  for d in architecture.mmd program.mmd; do
    grep -Eqv '^[[:space:]]*(%%.*)?$' "$dir/$d" || die "$d has no diagram"
    grep -Ev '^[[:space:]]*(%%.*)?$' "$dir/$d" | head -1 \
      | grep -Eq '^[[:space:]]*(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram|stateDiagram-v2|erDiagram|journey|gantt|pie|mindmap|timeline|gitGraph|C4Context|C4Container|C4Component|C4Dynamic|C4Deployment|block-beta|architecture-beta|requirementDiagram|quadrantChart|sankey-beta|xychart-beta|packet-beta|kanban)([[:space:]]|$)' \
      || die "$d must open with a Mermaid diagram keyword such as flowchart or sequenceDiagram"
  done
  [ ! -e "$dir/canvas.excalidraw" ] || scene_elements >/dev/null || die "canvas.excalidraw must be an Excalidraw scene: JSON with \"type\": \"excalidraw\" and an \"elements\" array"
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
    # Starter files only where nothing is written yet, so a draft's text, diagrams and drawing carry over untouched.
    if [ ! -s "$dir/spec.md" ]; then
      {
        printf '# TODO(spec) title\n\n'
        [ -z "$description" ] || printf '## What the owner asked for\n%s\n\n' "$description"
        printf '## What changes\nTODO(spec)\n\n## Why\nTODO(spec)\n\n## Acceptance criteria\n- TODO(spec)\n\n## Out of scope\n- TODO(spec)\n'
      } >"$dir/spec.md"
    fi
    [ -s "$dir/architecture.mmd" ] || cat >"$dir/architecture.mmd" <<'EOF'
%% TODO(spec) Architecture level: the parts of the system this change touches and how they connect.
flowchart LR
  A[Part] --> B[Part]
EOF
    [ -s "$dir/program.mmd" ] || cat >"$dir/program.mmd" <<'EOF'
%% TODO(spec) Program level: the modules, functions or calls inside the change.
sequenceDiagram
  Caller->>Module: call
EOF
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
    printf '<!-- qm-spec:%s -->\n' "$id"
    printf '## Spec: %s\n\n' "$(meta title)"
    cat "$dir/spec.md"
    fence='```'
    printf '\n\n### Architecture\n\n%smermaid\n' "$fence"
    cat "$dir/architecture.mmd"
    printf '%s\n\n### Program design\n\n%smermaid\n' "$fence" "$fence"
    cat "$dir/program.mmd"
    printf '%s\n' "$fence"
    if [ -e "$dir/canvas.excalidraw" ] && [ "$(scene_elements)" -gt 0 ]; then
      printf '\n### Sketch\n\n'
      deck_url=$(sed 's/?.*//; s|/*$||' "$FM_HOME/state/deck/url" 2>/dev/null | head -1 || true)
      [ -z "$deck_url" ] || printf 'Live drawing, editable by the owner: %s/spec/%s\n\n' "$deck_url" "$id"
      printf 'This forge cannot draw it. The scene is below: save it as sketch.excalidraw and open it at https://excalidraw.com.\n\n<details><summary>Scene JSON</summary>\n\n%sjson\n' "$fence"
      python3 -c '
import json, sys
s = json.dumps(json.load(open(sys.argv[1])), separators=(",", ":"))
print(s if len(s) <= 50000 else "(too large to inline; open it on the deck page)")' "$dir/canvas.excalidraw"
      printf '%s\n\n</details>\n' "$fence"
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
      --reason "Review the spec and its two diagrams on the deck's Spec page, then approve it or ask for changes. The worker waits for this."
      --option "Approve spec=Spec approved. Start the implementation.")
    [ -z "$repo" ] || args+=(--repo "$repo")
    "$SELF_DIR/fm-captain-hold.sh" "${args[@]}"
    set_meta decision "$hold"
    echo "awaiting approval: $hold"
    ;;
  *) die "unknown command: $cmd" ;;
esac
