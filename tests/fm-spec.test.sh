#!/usr/bin/env bash
# tests/fm-spec.test.sh - bin/fm-spec.sh scaffolds, checks and posts a task's spec.
#
# Pins the worker-facing contract through the command itself: init writes the three files
# with TODO markers, check refuses an unfinished spec, a missing issue and a diagram that
# is not Mermaid, a finished spec passes, and comment prints the markdown for the issue.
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

spec init demo-task --title "Add a thing" --project alpha >/dev/null || fail "init failed"
for f in spec.md architecture.mmd program.mmd spec.json; do
  [ -s "$DIR/$f" ] || fail "init did not write $f"
done
assert_grep "TODO(spec)" "$DIR/spec.md" "init left no TODO marker in the spec"
assert_grep "qm-spec.v1" "$DIR/spec.json" "init did not stamp the schema"
pass "fm-spec.sh init writes the three files and the record"

spec init demo-task --title "Again" >/dev/null 2>&1 && fail "init overwrote an existing spec"
pass "fm-spec.sh init refuses to overwrite"

spec check demo-task >/dev/null 2>&1 && fail "check passed an unfinished spec"
pass "fm-spec.sh check refuses TODO markers"

printf '# Add a thing\n\nWhat, why, acceptance.\n' >"$DIR/spec.md"
printf 'flowchart LR\n  A --> B\n' >"$DIR/architecture.mmd"
printf 'not a diagram\n' >"$DIR/program.mmd"
spec issue demo-task https://github.com/acme/alpha/issues/1 >/dev/null || fail "issue refused an https url"
spec check demo-task >/dev/null 2>&1 && fail "check passed a program diagram that is not Mermaid"
pass "fm-spec.sh check refuses a file that is not a Mermaid diagram"

printf 'sequenceDiagram\n  A->>B: hi\n' >"$DIR/program.mmd"
spec check demo-task >/dev/null 2>&1 || fail "check refused a finished spec"
out=$(spec comment demo-task) || fail "comment failed"
case "$out" in "<!-- qm-spec:demo-task -->"*) ;; *) fail "comment lacks its marker" ;; esac
printf '%s' "$out" | grep -c '```mermaid' | grep -qx 2 || fail "comment does not carry both diagrams"
pass "fm-spec.sh check passes a finished spec and comment renders it"

# The optional drawing: a skeleton scene an agent wrote by hand passes, junk does not, and the comment carries the scene.
spec comment demo-task | grep -q 'Sketch' && fail "comment mentioned a sketch when none was drawn"
printf '{"type":"excalidraw","elements":[{"type":"rectangle","id":"a","x":0,"y":0,"width":80,"height":40,"label":{"text":"App"}}]}\n' >"$DIR/canvas.excalidraw"
spec check demo-task >/dev/null 2>&1 || fail "check refused a valid drawing"
mkdir -p "$HOME_DIR/state/deck" && printf 'http://127.0.0.1:4390/?token=secret\n' >"$HOME_DIR/state/deck/url"
out=$(spec comment demo-task) || fail "comment failed with a drawing"
printf '%s' "$out" | grep -q '"label":{"text":"App"}' || fail "comment does not carry the scene JSON"
printf '%s' "$out" | grep -q 'http://127.0.0.1:4390/spec/demo-task' || fail "comment lacks the deck link"
printf '%s' "$out" | grep -q 'secret' && fail "comment leaked the deck token"
printf '{"type":"excalidraw","elements":[{"type":"rectangle","id":"a","isDeleted":true}]}\n' >"$DIR/canvas.excalidraw"
spec comment demo-task | grep -q 'Sketch' && fail "comment attached a drawing with nothing left on it"
printf 'not json\n' >"$DIR/canvas.excalidraw"
spec check demo-task >/dev/null 2>&1 && fail "check passed a drawing that is not an Excalidraw scene"
rm -f "$DIR/canvas.excalidraw"
pass "fm-spec.sh check validates the optional drawing and comment attaches it"

spec issue demo-task ftp://nope >/dev/null 2>&1 && fail "issue accepted a non-https url"
spec issue demo-task none >/dev/null || fail "issue refused none"
spec check demo-task >/dev/null 2>&1 || fail "check refused a spec for a project with no issue tracker"
pass "fm-spec.sh issue takes an https url or none"

# A draft the captain started in the deck: draft writes the files and marks it, init adopts it and keeps the captain's work.
DD="$HOME_DIR/data/deck-idea/spec"
spec draft deck-idea --title "Idea" --project alpha --description "Make exports faster" >/dev/null || fail "draft failed"
assert_grep '"draft": true' "$DD/spec.json" "draft did not mark spec.json"
assert_grep "Make exports faster" "$DD/spec.md" "draft lost the description"
spec draft deck-idea --title "Again" >/dev/null 2>&1 && fail "draft overwrote an existing draft"
printf '# Idea\n\nMy own words.\n' >"$DD/spec.md"
printf 'flowchart LR\n  Mine --> Yours\n' >"$DD/architecture.mmd"
printf '{"type":"excalidraw","elements":[{"type":"ellipse","id":"c"}]}\n' >"$DD/canvas.excalidraw"
spec init deck-idea --title "Worker title" --project beta >/dev/null || fail "init refused a deck draft"
assert_grep "My own words." "$DD/spec.md" "init replaced the captain's spec text"
assert_grep "Mine --> Yours" "$DD/architecture.mmd" "init replaced the captain's diagram"
assert_grep '"id":"c"' "$DD/canvas.excalidraw" "init replaced the captain's drawing"
assert_grep "TODO(spec)" "$DD/program.mmd" "init did not fill the diagram the captain left empty"
assert_grep '"title": "Idea"' "$DD/spec.json" "init replaced the captain's title"
assert_grep '"project": "alpha"' "$DD/spec.json" "init replaced the captain's project"
grep -q '"draft"' "$DD/spec.json" && fail "init left the draft flag on"
spec init deck-idea --title "Third" >/dev/null 2>&1 && fail "init adopted a spec twice"
pass "fm-spec.sh draft + init carries the captain's draft over to the worker"
