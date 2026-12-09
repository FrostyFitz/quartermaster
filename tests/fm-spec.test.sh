#!/usr/bin/env bash
# tests/fm-spec.test.sh - bin/fm-spec.sh scaffolds, checks and posts a task's spec.
#
# Pins the worker-facing contract through the command itself: init writes the spec and the
# two required freehand drawings with TODO markers, check refuses an unfinished spec, a missing
# issue and a drawing that is not an Excalidraw scene, a finished spec passes, and comment
# renders every drawing to an SVG, references each from the markdown, and prints the command
# that attaches them to the issue.
set -euo pipefail

# shellcheck source=tests/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

command -v python3 >/dev/null 2>&1 || { echo "skip: python3 not found"; exit 0; }

TMP_ROOT=$(fm_test_tmproot fm-spec)
trap fm_test_cleanup EXIT
HOME_DIR="$TMP_ROOT/home"
mkdir -p "$HOME_DIR/data"
SPEC="$ROOT/bin/fm-spec.sh"
spec() { FM_HOME="$HOME_DIR" "$SPEC" "$@"; }
DIR="$HOME_DIR/data/demo-task/spec"
# scene <element-json>...: a scene file body holding the given elements.
scene() { local IFS=,; printf '{"type":"excalidraw","version":2,"elements":[%s]}\n' "$*"; }
box() { printf '{"type":"rectangle","id":"%s","x":%s,"y":0,"width":120,"height":50,"label":{"text":"%s"}}' "$1" "$2" "$3"; }

spec init demo-task --title "Add a thing" --project alpha >/dev/null || fail "init failed"
for f in spec.md architecture.excalidraw program.excalidraw spec.json; do
  [ -s "$DIR/$f" ] || fail "init did not write $f"
done
[ -e "$DIR/architecture.mmd" ] && fail "init wrote a Mermaid file"
assert_grep "TODO(spec)" "$DIR/spec.md" "init left no TODO marker in the spec"
assert_grep "TODO(spec)" "$DIR/architecture.excalidraw" "init left no TODO marker in the architecture drawing"
assert_grep "qm-spec.v1" "$DIR/spec.json" "init did not stamp the schema"
pass "fm-spec.sh init writes the spec, both drawings and the record"

spec init demo-task --title "Again" >/dev/null 2>&1 && fail "init overwrote an existing spec"
pass "fm-spec.sh init refuses to overwrite"

spec check demo-task >/dev/null 2>&1 && fail "check passed an unfinished spec"
pass "fm-spec.sh check refuses TODO markers"

printf '# Add a thing\n\nWhat, why, acceptance.\n' >"$DIR/spec.md"
spec issue demo-task https://github.com/acme/alpha/issues/1 >/dev/null || fail "issue refused an https url"
spec check demo-task >/dev/null 2>&1 && fail "check passed drawings that still carry the starter text"
scene "$(box a 0 App)" >"$DIR/architecture.excalidraw"
spec check demo-task >/dev/null 2>&1 && fail "check passed a program drawing that is still the starter"
printf 'not a drawing\n' >"$DIR/program.excalidraw"
spec check demo-task >/dev/null 2>&1 && fail "check passed a program drawing that is not an Excalidraw scene"
scene '{"type":"rectangle","id":"x","isDeleted":true}' >"$DIR/program.excalidraw"
spec check demo-task >/dev/null 2>&1 && fail "check passed a program drawing with nothing left on it"
rm "$DIR/program.excalidraw"
spec check demo-task >/dev/null 2>&1 && fail "check passed a spec with no program drawing"
pass "fm-spec.sh check refuses a missing, empty or malformed required drawing"

# Skeleton elements an agent writes by hand: boxes with labels and an arrow bound between them.
scene "$(box c 0 Client)" "$(box s 320 Server)" \
  '{"type":"arrow","x":0,"y":0,"width":1,"height":1,"start":{"id":"c"},"end":{"id":"s"},"label":{"text":"HTTPS"}}' >"$DIR/program.excalidraw"
spec check demo-task >/dev/null 2>&1 || fail "check refused a finished spec"
out=$(spec comment demo-task 2>"$TMP_ROOT/hint") || fail "comment failed"
case "$out" in "<!-- qm-spec:demo-task -->"*) ;; *) fail "comment lacks its marker" ;; esac
printf '%s' "$out" | grep -q 'mermaid' && fail "comment still carries Mermaid"
for d in architecture program; do
  head -c 5 "$DIR/post/$d.svg" | grep -q '<?xml\|<svg' || fail "comment did not render $d to an SVG"
  printf '%s' "$out" | grep -qF "![" || fail "comment has no image reference"
  printf '%s' "$out" | grep -qF "(./$d.svg)" || fail "comment does not reference $d.svg"
  grep -qF -- "--attach ./$d.svg" "$TMP_ROOT/hint" || fail "the posting command does not attach $d.svg"
done
assert_grep "Server" "$DIR/post/program.svg" "the rendered drawing lost its label text"
assert_grep "HTTPS" "$DIR/post/program.svg" "the rendered drawing lost the arrow label"
assert_grep "gh-axi issue comment 1 -R acme/alpha --body-file comment.md" "$TMP_ROOT/hint" "the posting command names the issue"
pass "fm-spec.sh check passes a finished spec and comment attaches every drawing as an image"

# Several drawings: page order is diagrams.json first, then architecture, program, A-Z; a drawing with nothing on it is skipped; a rename shows in the heading.
scene "$(box z 0 Zed)" >"$DIR/zeta.excalidraw"
scene "$(box a 0 Alpha)" >"$DIR/alpha-flow.excalidraw"
scene >"$DIR/blank.excalidraw"
sections() { spec comment demo-task 2>/dev/null | grep '^### ' | paste -sd'|'; }
[ "$(sections)" = "### Architecture|### Program design|### Alpha flow|### Zeta" ] || fail "default page order is wrong: $(sections)"
printf '{"order":["zeta","architecture"],"titles":{"zeta":"The big picture","program":"  Program  "}}\n' >"$DIR/diagrams.json"
[ "$(sections)" = "### The big picture|### Architecture|### Program|### Alpha flow" ] || fail "diagrams.json order and titles ignored: $(sections)"
[ -e "$DIR/post/blank.svg" ] && fail "comment rendered a drawing with nothing on it"
[ -s "$DIR/post/alpha-flow.svg" ] || fail "comment did not render the extra drawing"
printf 'not json\n' >"$DIR/zeta.excalidraw"
spec check demo-task >/dev/null 2>&1 && fail "check passed an extra drawing that is not an Excalidraw scene"
rm -f "$DIR/zeta.excalidraw" "$DIR/alpha-flow.excalidraw" "$DIR/blank.excalidraw" "$DIR/diagrams.json"
pass "fm-spec.sh orders, names and checks any number of drawings"

# The deck link, without the deck's access token.
mkdir -p "$HOME_DIR/state/deck" && printf 'http://127.0.0.1:4390/?token=secret\n' >"$HOME_DIR/state/deck/url"
out=$(spec comment demo-task 2>/dev/null) || fail "comment failed with the deck running"
printf '%s' "$out" | grep -q 'http://127.0.0.1:4390/spec/demo-task' || fail "comment lacks the deck link"
printf '%s' "$out" | grep -q 'secret' && fail "comment leaked the deck token"
rm -f "$HOME_DIR/state/deck/url"
pass "fm-spec.sh comment links the deck's Spec page without its token"

# A spec from before freehand diagrams: the .mmd files are history, not a requirement, and the Sketch is just another drawing.
OLD="$HOME_DIR/data/old-task/spec"
mkdir -p "$OLD"
printf '# Old\n\nWords.\n' >"$OLD/spec.md"
printf 'flowchart LR\n  A --> B\n' >"$OLD/architecture.mmd"
printf 'sequenceDiagram\n  A->>B: hi\n' >"$OLD/program.mmd"
printf '{"schema":"qm-spec.v1","task":"old-task","title":"Old","project":"alpha","issue":"https://github.com/acme/alpha/issues/2","decision":null}\n' >"$OLD/spec.json"
msg=$(spec check old-task 2>&1) && fail "check passed a legacy spec that has no freehand drawings"
case "$msg" in *architecture.excalidraw*) ;; *) fail "check does not say to draw the architecture: $msg" ;; esac
scene "$(box a 0 Old)" >"$OLD/architecture.excalidraw"
scene "$(box p 0 Old)" >"$OLD/program.excalidraw"
scene "$(box k 0 Sketch)" >"$OLD/canvas.excalidraw"
spec check old-task >/dev/null 2>&1 || fail "check refused a legacy spec once drawn"
out=$(spec comment old-task 2>/dev/null) || fail "comment failed on a legacy spec"
printf '%s' "$out" | grep -q 'mermaid\|A --> B' && fail "comment carried a legacy Mermaid file"
printf '%s' "$out" | grep -q '^### Sketch' || fail "comment dropped the legacy Sketch drawing"
pass "fm-spec.sh handles a legacy spec: .mmd ignored, Sketch kept as a drawing"

spec issue demo-task ftp://nope >/dev/null 2>&1 && fail "issue accepted a non-https url"
spec issue demo-task none >/dev/null || fail "issue refused none"
spec check demo-task >/dev/null 2>&1 || fail "check refused a spec for a project with no issue tracker"
spec comment demo-task 2>&1 >/dev/null | grep -q 'attach the SVG files' || fail "comment gave no manual hint for a project with no issue tracker"
pass "fm-spec.sh issue takes an https url or none"

# A draft the captain started in the deck: draft writes the files and marks it, init adopts it and keeps the captain's work.
DD="$HOME_DIR/data/deck-idea/spec"
spec draft deck-idea --title "Idea" --project alpha --description "Make exports faster" >/dev/null || fail "draft failed"
assert_grep '"draft": true' "$DD/spec.json" "draft did not mark spec.json"
assert_grep "Make exports faster" "$DD/spec.md" "draft lost the description"
spec draft deck-idea --title "Again" >/dev/null 2>&1 && fail "draft overwrote an existing draft"
printf '# Idea\n\nMy own words.\n' >"$DD/spec.md"
scene "$(box m 0 Mine)" >"$DD/architecture.excalidraw"
scene "$(box e 0 Extra)" >"$DD/extra.excalidraw"
spec init deck-idea --title "Worker title" --project beta >/dev/null || fail "init refused a deck draft"
assert_grep "My own words." "$DD/spec.md" "init replaced the captain's spec text"
assert_grep "Mine" "$DD/architecture.excalidraw" "init replaced the captain's drawing"
assert_grep "Extra" "$DD/extra.excalidraw" "init replaced the captain's extra drawing"
assert_grep "TODO(spec)" "$DD/program.excalidraw" "init did not fill the drawing the captain left empty"
assert_grep '"title": "Idea"' "$DD/spec.json" "init replaced the captain's title"
assert_grep '"project": "alpha"' "$DD/spec.json" "init replaced the captain's project"
grep -q '"draft"' "$DD/spec.json" && fail "init left the draft flag on"
spec init deck-idea --title "Third" >/dev/null 2>&1 && fail "init adopted a spec twice"
pass "fm-spec.sh draft + init carries the captain's draft over to the worker"

# The renderer on its own: a scene it cannot read is refused with a reason, never an empty image.
printf '{"hello":1}\n' >"$TMP_ROOT/bad.excalidraw"
python3 "$ROOT/bin/fm-spec-render.py" "$TMP_ROOT/bad.excalidraw" "$TMP_ROOT/bad.svg" 2>"$TMP_ROOT/err" && fail "the renderer accepted a file that is not a scene"
grep -q 'not an Excalidraw scene' "$TMP_ROOT/err" || fail "the renderer gave no reason"
[ -e "$TMP_ROOT/bad.svg" ] && fail "the renderer left an image behind for a bad scene"
pass "fm-spec-render.py refuses what is not a scene"
