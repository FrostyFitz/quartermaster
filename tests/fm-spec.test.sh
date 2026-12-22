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
for f in spec.md testing.md architecture.excalidraw program.excalidraw spec.json; do
  [ -s "$DIR/$f" ] || fail "init did not write $f"
done
[ -e "$DIR/architecture.mmd" ] && fail "init wrote a Mermaid file"
assert_grep "TODO(spec)" "$DIR/spec.md" "init left no TODO marker in the spec"
assert_grep "TODO(spec)" "$DIR/architecture.excalidraw" "init left no TODO marker in the architecture drawing"
assert_grep "TODO(spec)" "$DIR/testing.md" "init left no TODO marker in the unit-testing section"
[ "$(head -n1 "$DIR/spec.md")" = "# Add a thing" ] || fail "init did not write the title as the spec heading: $(head -n1 "$DIR/spec.md")"
assert_grep "qm-spec.v1" "$DIR/spec.json" "init did not stamp the schema"
pass "fm-spec.sh init writes the spec, both drawings and the record"

spec init demo-task --title "Again" >/dev/null 2>&1 && fail "init overwrote an existing spec"
pass "fm-spec.sh init refuses to overwrite"

spec check demo-task >/dev/null 2>&1 && fail "check passed an unfinished spec"
pass "fm-spec.sh check refuses TODO markers"

printf '# Add a thing\n\nWhat, why, acceptance.\n' >"$DIR/spec.md"
printf 'A test per branch of the new parser.\n' >"$DIR/testing.md"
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

# The unit-testing section is required: missing, empty, still a starter, or a bare N/A is refused; text or N/A with a reason passes.
cp "$DIR/testing.md" "$TMP_ROOT/testing.keep"
rm "$DIR/testing.md"
msg=$(spec check demo-task 2>&1) && fail "check passed a spec with no unit-testing section"
case "$msg" in *testing.md*) ;; *) fail "check does not name testing.md: $msg" ;; esac
: >"$DIR/testing.md"
spec check demo-task >/dev/null 2>&1 && fail "check passed an empty unit-testing section"
printf 'TODO(spec) write the tests\n' >"$DIR/testing.md"
spec check demo-task >/dev/null 2>&1 && fail "check passed a unit-testing starter"
printf 'N/A\n' >"$DIR/testing.md"
spec check demo-task >/dev/null 2>&1 && fail "check passed N/A without a reason"
printf 'N/A: docs-only change, nothing to unit test\n' >"$DIR/testing.md"
spec check demo-task >/dev/null 2>&1 || fail "check refused N/A with a reason"
cp "$TMP_ROOT/testing.keep" "$DIR/testing.md"
pass "fm-spec.sh check requires the unit-testing section, or N/A with a reason"

# Several drawings: page order is diagrams.json first, then architecture, program, A-Z; a drawing with nothing on it is skipped; a rename shows in the heading.
scene "$(box z 0 Zed)" >"$DIR/zeta.excalidraw"
scene "$(box a 0 Alpha)" >"$DIR/alpha-flow.excalidraw"
scene >"$DIR/blank.excalidraw"
sections() { spec comment demo-task 2>/dev/null | grep '^### ' | paste -sd'|' -; }
[ "$(sections)" = "### Architecture|### Program design|### Alpha flow|### Zeta" ] || fail "default page order is wrong: $(sections)"
printf '{"order":["zeta","architecture"],"titles":{"zeta":"The big picture","program":"  Program  "}}\n' >"$DIR/diagrams.json"
[ "$(sections)" = "### The big picture|### Architecture|### Program|### Alpha flow" ] || fail "diagrams.json order and titles ignored: $(sections)"
[ -e "$DIR/post/blank.svg" ] && fail "comment rendered a drawing with nothing on it"
[ -s "$DIR/post/alpha-flow.svg" ] || fail "comment did not render the extra drawing"
printf 'not json\n' >"$DIR/zeta.excalidraw"
spec check demo-task >/dev/null 2>&1 && fail "check passed an extra drawing that is not an Excalidraw scene"
rm -f "$DIR/zeta.excalidraw" "$DIR/alpha-flow.excalidraw" "$DIR/blank.excalidraw" "$DIR/diagrams.json"
pass "fm-spec.sh orders, names and checks any number of drawings"

# The deck listens only on loopback, so a link to it helps no reader and leaks the local setup onto the issue.
mkdir -p "$HOME_DIR/state/deck" && printf 'http://127.0.0.1:4390/?token=secret\n' >"$HOME_DIR/state/deck/url"
out=$(spec comment demo-task 2>/dev/null) || fail "comment failed with the deck running"
printf '%s' "$out" | grep -Eq '127\.0\.0\.1|4390|secret|/spec/demo-task|Live drawings' && fail "comment carries the local deck link: $out"
rm -f "$HOME_DIR/state/deck/url"
pass "fm-spec.sh comment leaves the local deck link out"

# A spec from before freehand diagrams: the .mmd files are history, not a requirement, and the Sketch is just another drawing.
OLD="$HOME_DIR/data/old-task/spec"
mkdir -p "$OLD"
printf '# Old\n\nWords.\n' >"$OLD/spec.md"
printf 'flowchart LR\n  A --> B\n' >"$OLD/architecture.mmd"
printf 'sequenceDiagram\n  A->>B: hi\n' >"$OLD/program.mmd"
printf '{"schema":"qm-spec.v1","task":"old-task","title":"Old","project":"alpha","issue":"https://github.com/acme/alpha/issues/2","decision":null}\n' >"$OLD/spec.json"
msg=$(spec check old-task 2>&1) && fail "check passed a legacy spec with no unit-testing section"
case "$msg" in *testing.md*) ;; *) fail "check does not ask a legacy spec for testing.md: $msg" ;; esac
printf 'N/A: legacy\n' >"$OLD/testing.md"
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
[ "$(head -n1 "$DD/spec.md")" = "# Idea" ] || fail "draft wrote the wrong spec heading: $(head -n1 "$DD/spec.md")"
spec draft deck-idea --title "Again" >/dev/null 2>&1 && fail "draft overwrote an existing draft"
# A draft written before the heading fix: adopting it replaces the placeholder line and nothing else.
OLDD="$HOME_DIR/data/old-draft/spec"
spec draft old-draft --title "Older" --project alpha >/dev/null || fail "draft failed"
{ printf '# TODO(spec) title\n'; tail -n +2 "$OLDD/spec.md"; } >"$OLDD/spec.tmp" && mv "$OLDD/spec.tmp" "$OLDD/spec.md"
spec init old-draft --title "Ignored" >/dev/null || fail "init refused an old draft"
[ "$(head -n1 "$OLDD/spec.md")" = "# Older" ] || fail "init kept the placeholder heading: $(head -n1 "$OLDD/spec.md")"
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
pass "fm-spec.sh draft + init carries the captain's draft over to the worker and writes the real title"

# Approved tests: record, request, verify, lock, amend. A stand-in for fm-captain-hold.sh keeps the hold open or closed by file.
STUB="$TMP_ROOT/hold-stub.sh"
cat >"$STUB" <<'EOF'
#!/usr/bin/env bash
case "$1" in
  hold) printf '%s\n' "$*" >>"$HOLD_LOG"; : >"$HOLD_STATE/$2" ;;
  open) [ -e "$HOLD_STATE/$2.gone" ] && exit 3; [ -e "$HOLD_STATE/$2" ] ;;
  # A hold that aged out of the live backlog: its archive entry is "$2.archived" (0), "$2.archived.other" means archived another way (1), none is 3.
  archived) [ -e "$HOLD_STATE/$2.archived" ] || exit 3; [ -e "$HOLD_STATE/$2.archived.other" ] && exit 1; cat "$HOLD_STATE/$2.archived" ;;
esac
EOF
chmod +x "$STUB"
# A stand-in tasks-axi shows a closed hold with the answer label in "$HOLD_STATE/<id>.label".
FAKEBIN=$(fm_fakebin "$TMP_ROOT")
cat >"$FAKEBIN/tasks-axi" <<'EOF'
#!/usr/bin/env bash
[ "$1" = show ] && [ -e "$HOLD_STATE/$2.label" ] || exit 1
printf 'task:\n  id: %s\n  body: "Resolution recorded by fm-captain-hold.\\nCaptain decision:\\nAnswer: ok\\nAnswer as shown to the captain: %s"\n' "$2" "$(cat "$HOLD_STATE/$2.label")"
EOF
chmod +x "$FAKEBIN/tasks-axi"
export PATH="$FAKEBIN:$PATH"
approve() { rm -f "$HOLD_STATE/$1"; printf '%s' "$2" >"$HOLD_STATE/$1.label"; }
export HOLD_LOG="$TMP_ROOT/hold.log" HOLD_STATE="$TMP_ROOT/hold-state"
mkdir -p "$HOLD_STATE"
tspec() { FM_CAPTAIN_HOLD_OVERRIDE="$STUB" spec "$@"; }
REPO="$TMP_ROOT/repo"
git init -q "$REPO" && git -C "$REPO" config user.email t@example.com && git -C "$REPO" config user.name t
mkdir -p "$REPO/tests"
printf 'assert 1 == 1\n' >"$REPO/tests/a.test"
printf 'assert 2 == 2\n' >"$REPO/tests/b.test"
git -C "$REPO" add . && git -C "$REPO" commit -qm tests
in_repo() { (cd "$REPO" && FM_CAPTAIN_HOLD_OVERRIDE="$STUB" "$@"); }
tspec issue demo-task https://github.com/acme/alpha/issues/1 >/dev/null

in_repo env FM_HOME="$HOME_DIR" "$SPEC" tests demo-task tests/a.test >/dev/null 2>&1 && fail "tests recorded files with no test report"
printf '## Tests\n- tests/a.test proves the parser rejects empty input\n' >"$DIR/test-report.md"
in_repo env FM_HOME="$HOME_DIR" "$SPEC" tests demo-task tests/missing.test >/dev/null 2>&1 && fail "tests recorded a file that does not exist"
printf 'assert 3 == 3\n' >"$REPO/tests/c.test"
in_repo env FM_HOME="$HOME_DIR" "$SPEC" tests demo-task tests/c.test >/dev/null 2>&1 && fail "tests recorded a file that is not committed"
rm "$REPO/tests/c.test"
in_repo env FM_HOME="$HOME_DIR" "$SPEC" tests demo-task tests/a.test tests/b.test >/dev/null || fail "tests refused committed files"
assert_grep "tests/a.test" "$DIR/spec.json" "tests did not record the file"
spec comment demo-task 2>/dev/null | grep -q '^## Tests built' || fail "comment does not post the test report"
mkdir -p "$HOME_DIR/state/deck" && printf 'http://127.0.0.1:4390/?token=secret\n' >"$HOME_DIR/state/deck/url"
spec comment demo-task 2>/dev/null | grep -Eq '127\.0\.0\.1|4390|secret|/spec/demo-task|Live drawings' && fail "the Tests built post carries the local deck link"
rm -f "$HOME_DIR/state/deck/url"
spec comment demo-task 2>/dev/null | grep -q '^## Unit testing' || fail "comment does not post the unit-testing section"
spec comment demo-task 2>/dev/null | grep -q -- '- tests/b.test' || fail "comment does not list the recorded files"
in_repo env FM_HOME="$HOME_DIR" "$SPEC" verify-tests demo-task >/dev/null 2>&1 && fail "verify-tests passed tests the owner never saw"
msg=$(in_repo env FM_HOME="$HOME_DIR" "$SPEC" verify-tests demo-task 2>&1) || true
case "$msg" in *"never put to the owner"*) ;; *) fail "verify-tests does not say the tests were not requested: $msg" ;; esac
pass "fm-spec.sh tests records committed files and comment posts the report; verify-tests refuses unrequested tests"

tspec test-review demo-task off >/dev/null   # these tests pin the hold itself; the review wait is pinned in fm-spec-review.test.sh
tspec request demo-task --tests >/dev/null || fail "request --tests failed"
grep -q 'tests-approval' "$HOLD_LOG" || fail "request --tests did not hold <task>-tests-approval"
grep -q 'Approve tests' "$HOLD_LOG" || fail "request --tests has no Approve tests button"
tspec request demo-task --tests | grep -q 'already awaiting' || fail "a repeat request --tests did not reuse the open hold"
in_repo env FM_HOME="$HOME_DIR" "$SPEC" verify-tests demo-task >/dev/null 2>&1 && fail "verify-tests passed while the owner has not approved"
# Revised before approval: re-recording is free while the hold is open.
in_repo env FM_HOME="$HOME_DIR" "$SPEC" tests demo-task tests/a.test tests/b.test >/dev/null || fail "tests refused a re-record before approval"
pass "fm-spec.sh request --tests holds one Approve tests decision and allows revision until it closes"

# A worker's test-change question is put to the owner in Quartermaster's words, with Allow / Show me first buttons.
tspec request demo-task --test-change >/dev/null 2>&1 && fail "request --test-change ran without --reason"
[ ! -e "$HOLD_STATE/demo-task-test-change" ] || fail "request --test-change without --reason still held a decision"
tspec request demo-task --test-change --reason "The worker wants to fix a wrong expected value in one approved test." >/dev/null || fail "request --test-change failed"
[ -e "$HOLD_STATE/demo-task-test-change" ] || fail "request --test-change did not hold <task>-test-change"
grep 'test-change' "$HOLD_LOG" | grep -q -- '--reason The worker wants to fix a wrong expected value in one approved test.' || fail "request --test-change did not pass Quartermaster's reason"
grep 'test-change' "$HOLD_LOG" | grep -q -- '--option Allow=' || fail "request --test-change has no Allow button"
grep 'test-change' "$HOLD_LOG" | grep -q -- '--option Show me first=' || fail "request --test-change has no Show me first button"
pass "fm-spec.sh request --test-change holds one decision with Allow and Show me first, and needs --reason"

vt() { in_repo env FM_HOME="$HOME_DIR" "$SPEC" verify-tests demo-task "$@"; }
# Closed without the Approve tests answer (a drop, no label, a reply asking for changes) is not an approval.
for label in 'Dropped' '' 'Replied'; do
  approve demo-task-tests-approval "$label"
  msg=$(vt 2>&1) && fail "verify-tests accepted tests whose hold closed as '${label:-unlabelled}'"
  case "$msg" in *"never approved"*) ;; *) fail "verify-tests does not say the tests were never approved: $msg" ;; esac
done
# After a reply asking for changes the worker revises, and asking again opens a fresh hold.
in_repo env FM_HOME="$HOME_DIR" "$SPEC" tests demo-task tests/a.test tests/b.test >/dev/null || fail "tests locked tests the owner replied to without approving"
tspec request demo-task --tests >/dev/null || fail "request --tests refused to re-ask after a reply asking for changes"
[ -e "$HOLD_STATE/demo-task-tests-approval-2" ] || fail "request --tests did not open a fresh hold after a reply"
assert_grep '"tests_decision": "demo-task-tests-approval-2"' "$DIR/spec.json" "request --tests did not record the fresh hold"
vt >/dev/null 2>&1 && fail "verify-tests passed while the fresh hold is open"
approve demo-task-tests-approval-2 'Chose “Approve tests”'
vt >/dev/null 2>&1 || fail "verify-tests refused tests approved on the Waiting page"
tspec request demo-task --tests >/dev/null 2>&1 && fail "request --tests re-asked about tests the owner approved"
# A hold whose record cannot be read is not unlocked: re-recording refuses and verify-tests asks to try again.
rm "$HOLD_STATE/demo-task-tests-approval-2.label"
in_repo env FM_HOME="$HOME_DIR" "$SPEC" tests demo-task tests/a.test tests/b.test >/dev/null 2>&1 && fail "tests re-recorded approved tests when the hold could not be read"
msg=$(vt 2>&1) && fail "verify-tests passed when the hold could not be read"
case "$msg" in *"try again"*) ;; *) fail "verify-tests does not ask to try again on an unreadable hold: $msg" ;; esac
approve demo-task-tests-approval-2 'Approve tests'   # the owner approved on the Spec page
vt >/dev/null 2>&1 || fail "verify-tests refused approved, unchanged tests"
printf 'assert True\n' >"$REPO/tests/a.test"
vt >/dev/null 2>&1 || fail "verify-tests read the working tree, not the commit"
git -C "$REPO" commit -qam "weaken a test"
msg=$(vt 2>&1) && fail "verify-tests passed a weakened approved test"
case "$msg" in *tests/a.test*) ;; *) fail "verify-tests does not name the changed file: $msg" ;; esac
case "$msg" in *tests/b.test*) fail "verify-tests blamed an unchanged file: $msg" ;; esac
vt --ref HEAD~1 >/dev/null 2>&1 || fail "verify-tests --ref did not read the earlier commit"
git -C "$REPO" revert --no-edit HEAD >/dev/null 2>&1
vt >/dev/null 2>&1 || fail "verify-tests refused tests restored to what the owner approved"
git -C "$REPO" rm -q tests/b.test && git -C "$REPO" commit -qm "delete a test"
msg=$(vt 2>&1) && fail "verify-tests passed a deleted approved test"
case "$msg" in *"tests/b.test is missing"*) ;; *) fail "verify-tests does not say the file is missing: $msg" ;; esac
git -C "$REPO" revert --no-edit HEAD >/dev/null 2>&1
pass "fm-spec.sh verify-tests fails on a changed or deleted approved test and names it"

# Approved tests are locked: changing them needs --amend (the owner's OK), which is logged.
printf 'assert 9 == 9\n' >"$REPO/tests/a.test" && git -C "$REPO" commit -qam "owner-approved change"
in_repo env FM_HOME="$HOME_DIR" "$SPEC" tests demo-task tests/a.test tests/b.test >/dev/null 2>&1 && fail "tests re-recorded approved tests without --amend"
in_repo env FM_HOME="$HOME_DIR" "$SPEC" tests demo-task --amend "owner agreed to fix the expected value" tests/a.test tests/b.test >/dev/null || fail "tests --amend refused"
vt | grep -q 'owner agreed to fix the expected value' || fail "verify-tests does not report the amendment"
tspec tests demo-task --amend x >/dev/null 2>&1 && fail "tests --amend accepted no files"
pass "fm-spec.sh locks approved tests behind a logged --amend"

# --amend merges into the approved record: naming one file keeps every other approved test, and only --drop removes one.
files_of() { python3 -c 'import json,sys; print(" ".join(sorted(json.load(open(sys.argv[1]))["tests"]["files"])))' "$DIR/spec.json"; }
blob_of() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["tests"]["files"][sys.argv[2]])' "$DIR/spec.json" "$1"; }
amend() { local why=$1; shift; in_repo env FM_HOME="$HOME_DIR" "$SPEC" tests demo-task --amend "$why" "$@"; }
printf 'assert 3 == 3\n' >"$REPO/tests/c.test" && git -C "$REPO" add . && git -C "$REPO" commit -qm "third test"
amend "owner added a third test" tests/c.test >/dev/null || fail "tests --amend refused a new file"
[ "$(files_of)" = "tests/a.test tests/b.test tests/c.test" ] || fail "amending a new file dropped the others: $(files_of)"
b_before=$(blob_of tests/b.test)
printf 'assert 10 == 10\n' >"$REPO/tests/a.test" && git -C "$REPO" commit -qam "change a"
amend "owner agreed to change a" tests/a.test >/dev/null || fail "single-file amend refused"
printf 'assert 11 == 11\n' >"$REPO/tests/c.test" && git -C "$REPO" commit -qam "change c"
amend "owner agreed to change c" tests/c.test >/dev/null || fail "second single-file amend refused"
[ "$(files_of)" = "tests/a.test tests/b.test tests/c.test" ] || fail "two single-file amends left only: $(files_of)"
[ "$(blob_of tests/b.test)" = "$b_before" ] || fail "an untouched approved test changed its recorded blob"
[ "$(blob_of tests/a.test)" = "$(git -C "$REPO" rev-parse HEAD~1:tests/a.test)" ] || fail "an amended file was not re-recorded at its new blob"
vt >/dev/null 2>&1 || fail "verify-tests failed after single-file amends"
printf 'assert 99 == 99\n' >"$REPO/tests/b.test" && git -C "$REPO" commit -qam "sneak change b"
vt >/dev/null 2>&1 && fail "verify-tests stopped checking an untouched approved test after single-file amends"
git -C "$REPO" revert --no-edit HEAD >/dev/null 2>&1
before=$(cat "$DIR/spec.json")
amend "x" --drop tests/nope.test tests/a.test >/dev/null 2>&1 && fail "--drop accepted a file that is not recorded"
tspec tests demo-task --drop tests/a.test tests/b.test >/dev/null 2>&1 && fail "--drop worked without --amend"
amend "x" --drop tests/a.test --drop tests/b.test --drop tests/c.test >/dev/null 2>&1 && fail "an amend emptied the record"
[ "$before" = "$(cat "$DIR/spec.json")" ] || fail "a refused amend changed spec.json"
amend "owner retired the b test" --drop tests/b.test >/dev/null || fail "drop-only amend refused"
[ "$(files_of)" = "tests/a.test tests/c.test" ] || fail "--drop removed the wrong files: $(files_of)"
grep -q 'tests/b.test' <<<"$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["tests"]["amendments"][-1])' "$DIR/spec.json")" || fail "the amendment does not name the dropped file"
pass "fm-spec.sh --amend merges into the approved record and only --drop removes a test"

# A spec that says unit tests do not apply records and verifies nothing.
printf 'N/A: docs-only change\n' >"$DIR/testing.md"
vt | grep -q 'do not apply' || fail "verify-tests did not pass an N/A spec"
in_repo env FM_HOME="$HOME_DIR" "$SPEC" tests demo-task tests/a.test >/dev/null 2>&1 && fail "tests recorded files for an N/A spec"
LEG=$(spec verify-tests old-task) || fail "verify-tests refused a spec from before the section"
case "$LEG" in *"N/A"*|*"do not apply"*) ;; *) fail "unexpected legacy answer: $LEG" ;; esac
printf 'A test per branch.\n' >"$DIR/testing.md"
rm -f "$HOLD_STATE"/*
pass "fm-spec.sh verify-tests passes an N/A spec and a legacy one"

# A missing hold is not an approval, and a caller that only sets FM_ROOT_OVERRIDE must still find the spec.
approve demo-task-tests-approval-2 'Approve tests'
msg=$(vt) || fail "verify-tests refused tests whose hold closed as approved"
touch "$HOLD_STATE/demo-task-tests-approval-2.gone"
vt >/dev/null 2>&1 && fail "verify-tests accepted tests whose approval hold is missing"
rm -f "$HOLD_STATE"/*.gone
# An approval that aged out of the live backlog is still an approval when the archive records the Approve tests answer.
archive_entry() { printf -- '- [x] %s - Approve tests: Demo (kind: captain)\n  Resolution recorded by fm-captain-hold.\n  Resolution mode: answered\n\n  Captain decision:\n  Answer: ok\n  Answer as shown to the captain: %s\n' "$1" "$2" >"$HOLD_STATE/$1.archived"; }
touch "$HOLD_STATE/demo-task-tests-approval-2.gone"
archive_entry demo-task-tests-approval-2 'Chose “Approve tests”'
vt >/dev/null 2>&1 || fail "verify-tests refused tests whose approval is archived as answered with Approve tests"
in_repo env FM_HOME="$HOME_DIR" "$SPEC" tests demo-task --amend "archived approval still allows an amendment" tests/a.test tests/b.test >/dev/null 2>&1 || fail "tests --amend refused tests whose approval is archived as answered with Approve tests"
archive_entry demo-task-tests-approval-2 'Approve spec'
vt >/dev/null 2>&1 && fail "verify-tests accepted an archived answer that was not Approve tests"
archive_entry demo-task-tests-approval-2 'Approve tests'
touch "$HOLD_STATE/demo-task-tests-approval-2.archived.other"
vt >/dev/null 2>&1 && fail "verify-tests accepted an approval archived another way"
rm -f "$HOLD_STATE"/*.gone "$HOLD_STATE"/*.archived "$HOLD_STATE"/*.archived.other
pass "fm-spec.sh reads an archived approval through fm-captain-hold: answered with Approve tests counts, anything else does not"

msg=$(cd "$REPO" && env -u FM_HOME FM_ROOT_OVERRIDE="$HOME_DIR" FM_CAPTAIN_HOLD_OVERRIDE="$STUB" "$SPEC" verify-tests demo-task --if-spec 2>&1) || fail "verify-tests --if-spec failed under FM_ROOT_OVERRIDE: $msg"
case "$msg" in *"no spec"*) fail "verify-tests --if-spec ignored FM_ROOT_OVERRIDE and found no spec: $msg" ;; esac
pass "fm-spec.sh treats a missing approval hold as unapproved and honours FM_ROOT_OVERRIDE"

# The renderer on its own: a scene it cannot read is refused with a reason, never an empty image.
printf '{"hello":1}\n' >"$TMP_ROOT/bad.excalidraw"
python3 "$ROOT/bin/fm-spec-render.py" "$TMP_ROOT/bad.excalidraw" "$TMP_ROOT/bad.svg" 2>"$TMP_ROOT/err" && fail "the renderer accepted a file that is not a scene"
grep -q 'not an Excalidraw scene' "$TMP_ROOT/err" || fail "the renderer gave no reason"
[ -e "$TMP_ROOT/bad.svg" ] && fail "the renderer left an image behind for a bad scene"
pass "fm-spec-render.py refuses what is not a scene"

# fm-captain-hold.sh archived (the real script) reads a task's archive entry: 0 with the entry when answered, 1 when archived another way, 3 when absent.
AH="$TMP_ROOT/archive-home"
mkdir -p "$AH/data"
cat >"$AH/data/done-archive.md" <<'ARCH'
# Archive

## Archived 2026-12-11
- [x] arch-answered - Approve tests: Sample (kind: captain) (hold-kind: captain)
  Resolution recorded by fm-captain-hold.
  Resolution mode: answered

  Captain decision:
  Answer as shown to the captain: Approve tests

- [x] arch-released - Approve tests: Other (kind: captain) (hold-kind: captain)
  Resolution recorded by fm-captain-hold.
  Resolution mode: released

  Captain decision:
  Answer as shown to the captain: Approve tests

ARCH
arc() { FM_HOME="$AH" "$ROOT/bin/fm-captain-hold.sh" archived "$1"; }
out=$(arc arch-answered) || fail "archived refused an entry archived as answered"
case "$out" in *"Answer as shown to the captain: Approve tests"*) ;; *) fail "archived did not print the answered entry: $out" ;; esac
case "$out" in *arch-released*|*"Other"*) fail "archived leaked the neighbouring entry: $out" ;; esac
rc=0; arc arch-released >/dev/null 2>&1 || rc=$?
[ "$rc" = 1 ] || fail "archived exit $rc for an entry archived as released (wanted 1)"
rc=0; arc arch-missing >/dev/null 2>&1 || rc=$?
[ "$rc" = 3 ] || fail "archived exit $rc for a task the archive does not hold (wanted 3)"
mkdir -p "$TMP_ROOT/no-archive-home/data"
rc=0; FM_HOME="$TMP_ROOT/no-archive-home" "$ROOT/bin/fm-captain-hold.sh" archived arch-answered >/dev/null 2>&1 || rc=$?
[ "$rc" = 3 ] || fail "archived exit $rc with no archive file at all (wanted 3)"
pass "fm-captain-hold.sh archived answers 0 for an answered entry, 1 for another resolution, 3 for none"

# --- Specs reviewed as pull requests in a separate repository -------------------------------------
# A stand-in gh serves a local bare repository as the specs repo and keeps one PR's state in files.
PH="$TMP_ROOT/pubhome"
GH_DIR="$TMP_ROOT/gh"
REMOTE="$GH_DIR/remote.git"
mkdir -p "$PH/data" "$PH/config" "$GH_DIR"
git init -q --bare -b main "$REMOTE"
git clone -q "$REMOTE" "$GH_DIR/seed" 2>/dev/null
git -C "$GH_DIR/seed" -c user.email=t@example.com -c user.name=t commit -q --allow-empty -m seed
git -C "$GH_DIR/seed" push -q origin HEAD:main
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
printf 'OPEN\n' >"$GH_DIR/state"
printf 'squash\n' >"$GH_DIR/allowed"
cat >"$FAKEBIN/gh" <<'EOF2'
#!/usr/bin/env bash
# Stand-in gh: clones the local bare repo, opens numbered PRs, reports $GH_DIR/state, merges or refuses.
printf '%s\n' "$*" >>"$GH_DIR/log"
repo=""; jqx=""; prev=""
for a in "$@"; do
  case "$prev" in --repo|-R) repo=$a ;; --jq) jqx=$a ;; esac
  prev=$a
done
emit() { if [ -n "$jqx" ]; then printf '%s' "$1" | jq -r "$jqx"; else printf '%s\n' "$1"; fi; }
case "$1 $2" in
  "repo clone") git clone -q "$GH_DIR/remote.git" "$4" ;;
  "repo view")
    a=$(cat "$GH_DIR/allowed")
    emit "{\"squashMergeAllowed\":$([ "$a" = squash ] && echo true || echo false),\"mergeCommitAllowed\":$([ "$a" = merge ] && echo true || echo false),\"rebaseMergeAllowed\":false,\"defaultBranchRef\":{\"name\":\"main\"}}" ;;
  "pr create")
    n=$(( $(cat "$GH_DIR/count" 2>/dev/null || echo 0) + 1 )); printf '%s\n' "$n" >"$GH_DIR/count"; printf 'OPEN\n' >"$GH_DIR/state"
    printf 'https://github.com/%s/pull/%s\n' "$repo" "$n" ;;
  "pr view")
    n=$(cat "$GH_DIR/count"); s=$(cat "$GH_DIR/state")
    emit "{\"number\":$n,\"url\":\"https://github.com/$repo/pull/$n\",\"state\":\"$s\",\"mergedAt\":$([ "$s" = MERGED ] && echo '"2026-12-16T00:00:00Z"' || echo null),\"headRefName\":\"spec/pub-task\"}" ;;
  "pr merge")
    [ -e "$GH_DIR/merge-refuse" ] && { echo "Pull request is not mergeable: required review is missing" >&2; exit 1; }
    printf 'MERGED\n' >"$GH_DIR/state" ;;
esac
exit 0
EOF2
chmod +x "$FAKEBIN/gh"
export GH_DIR
# A stand-in for fm-captain-hold.sh: a hold is open while its file exists, and an answer closes it and is logged.
STUB2="$TMP_ROOT/hold-stub2.sh"
cat >"$STUB2" <<'EOF2'
#!/usr/bin/env bash
case "$1" in
  open) [ -e "$HOLD_STATE/$2" ] ;;
  answers) IFS= read -r line; printf '%s\n' "$line" >>"$ANSWER_LOG"; id=${line%%$'\t'*}; if [ -e "$HOLD_STATE/refuse" ]; then printf 'skipped: %s (refused)\n' "$id"; exit 1; fi
    rm -f "$HOLD_STATE/$id"; printf 'closed: %s\n' "$id"
    # The real recorder writes its summary after this line, so a reader that stops at the match breaks its pipe.
    sleep 0.2; printf 'answers: closed=1 skipped=0\n' ;;
esac
EOF2
chmod +x "$STUB2"
export ANSWER_LOG="$TMP_ROOT/answers.log"
pspec() { FM_CAPTAIN_HOLD_OVERRIDE="$STUB2" FM_HOME="$PH" "$SPEC" "$@"; }
PD="$PH/data/pub-task/spec"
pr_creates() { grep -c '^pr create' "$GH_DIR/log" 2>/dev/null || true; }
branch_files() { git -C "$REMOTE" ls-tree -r --name-only spec/pub-task 2>/dev/null; }
branch_commits() { git -C "$REMOTE" rev-list --count main..spec/pub-task; }
hold_open() { : >"$HOLD_STATE/pub-task-spec-approval"; }

# Which repository a project's specs go to: the project's token, else the home setting, else nowhere.
repo_of() { pspec repo "$1" 2>"$TMP_ROOT/repo.err"; }
[ -z "$(repo_of alpha)" ] || fail "repo resolved a repository with nothing configured"
printf '# the specs repository\n\nacme/specs\nignored/second-line\n' >"$PH/config/spec-repo"
[ "$(repo_of alpha)" = "acme/specs" ] || fail "repo ignored config/spec-repo: $(repo_of alpha)"
printf -- '- alpha [no-mistakes specs=other/team-specs] - the alpha app\n- alphabet [no-mistakes specs=none] - another\n- beta [no-mistakes specs=none] - local only\n- gamma [no-mistakes] - plain\n' >"$PH/data/projects.md"
[ "$(repo_of alpha)" = "other/team-specs" ] || fail "a project's specs= token did not beat the home setting"
[ -z "$(repo_of beta)" ] || fail "specs=none still resolved the home repository"
[ "$(repo_of gamma)" = "acme/specs" ] || fail "a project with no token did not use the home setting"
[ -z "$(repo_of alphabet)" ] && [ "$(repo_of alpha)" = "other/team-specs" ] || fail "alpha and alphabet shared a token"
printf -- '- alpha [no-mistakes specs=notarepo] - the alpha app\n' >"$PH/data/projects.md"
pspec repo alpha >/dev/null 2>"$TMP_ROOT/repo.err" && fail "repo accepted a malformed specs= token"
grep -q 'specs=' "$TMP_ROOT/repo.err" || fail "the malformed token error does not name specs=: $(cat "$TMP_ROOT/repo.err")"
printf -- '- alpha [no-mistakes] - the alpha app\n' >"$PH/data/projects.md"
printf 'not a repo\n' >"$PH/config/spec-repo"
pspec repo alpha >/dev/null 2>"$TMP_ROOT/repo.err" && fail "repo accepted a malformed config/spec-repo"
grep -q 'config/spec-repo' "$TMP_ROOT/repo.err" || fail "the malformed setting error does not name config/spec-repo: $(cat "$TMP_ROOT/repo.err")"
pass "fm-spec.sh repo resolves project token, then home setting, then local, and refuses malformed values"

# First publish: one PR, the folder under <project>/<task>/ on spec/<task>, the PR recorded and registered with the contributions check.
printf 'acme/specs\n' >"$PH/config/spec-repo"
pspec init pub-task --title "Pub thing" --project alpha >/dev/null || fail "init failed for the publish spec"
pspec publish pub-task >/dev/null 2>&1 && fail "publish opened a PR for an unfinished spec"
[ "$(pr_creates)" = 0 ] || fail "publish opened a PR for an unfinished spec"
printf '# Pub thing\n\n## What changes\nA thing.\n' >"$PD/spec.md"
printf 'One test per branch.\n' >"$PD/testing.md"
scene "$(box a 0 Browser)" "$(box b 300 App)" >"$PD/architecture.excalidraw"
scene "$(box r 0 redirect)" >"$PD/program.excalidraw"
pspec issue pub-task https://github.com/acme/alpha/issues/3 >/dev/null
out=$(pspec publish pub-task 2>&1) || fail "publish failed for a finished spec: $out"
[ "$(pr_creates)" = 1 ] || fail "the first publish did not open exactly one PR"
for f in spec.md testing.md architecture.excalidraw program.excalidraw architecture.svg program.svg; do
  branch_files | grep -qx "alpha/pub-task/$f" || fail "the branch does not hold alpha/pub-task/$f: $(branch_files)"
done
branch_files | grep -q 'spec.json' && fail "publish pushed the local spec.json"
[ "$(branch_commits)" = 1 ] || fail "the first publish is not one commit"
[ "$(jq -r .review.url "$PD/spec.json")" = "https://github.com/acme/specs/pull/1" ] || fail "spec.json does not record the PR: $(cat "$PD/spec.json")"
[ "$(jq -r .review.repo "$PD/spec.json")" = "acme/specs" ] && [ "$(jq -r .review.branch "$PD/spec.json")" = "spec/pub-task" ] && [ "$(jq -r .review.number "$PD/spec.json")" = 1 ] || fail "spec.json review record is incomplete"
[ "$(jq -r '.records[0].url' "$PH/data/pub-task/contributions.json")" = "https://github.com/acme/specs/pull/1" ] || fail "publish did not register the PR with the contributions check"
pass "fm-spec.sh publish opens one PR with the spec folder, records it and registers it for the contributions check"

# Later publishes update the branch: one commit per change, none for no change, removed drawings leave the branch, and no second PR.
printf '\nAn edit from the Deck.\n' >>"$PD/spec.md"
pspec publish pub-task >/dev/null 2>&1 || fail "update publish failed"
[ "$(branch_commits)" = 2 ] || fail "an edit did not become one new commit: $(branch_commits)"
pspec publish pub-task >/dev/null 2>&1 || fail "no-change publish failed"
[ "$(branch_commits)" = 2 ] || fail "publishing with no change pushed a commit"
scene "$(box x 0 Extra)" >"$PD/extra.excalidraw"
pspec publish pub-task >/dev/null 2>&1 || fail "publish with an extra drawing failed"
branch_files | grep -qx 'alpha/pub-task/extra.svg' || fail "the new drawing's render is not on the branch"
rm -f "$PD/extra.excalidraw"
pspec publish pub-task >/dev/null 2>&1 || fail "publish after removing a drawing failed"
branch_files | grep -q 'extra' && fail "a drawing removed locally is still on the branch: $(branch_files)"
[ "$(pr_creates)" = 1 ] || fail "an update opened a second PR"
git -C "$REMOTE" show spec/pub-task:alpha/pub-task/spec.md | grep -q 'An edit from the Deck' || fail "the branch does not carry the local edit"
pass "fm-spec.sh publish updates the same PR, skips no-change, and mirrors removed drawings"

# A spec kept local, a project with specs=none, and a home with no repository publish nothing and say why.
calls=$(wc -l <"$GH_DIR/log")
pspec init loc-task --title "Local thing" --project alpha >/dev/null
pspec local loc-task on >/dev/null || fail "local on failed"
grep -q '"local": true' "$PH/data/loc-task/spec/spec.json" || fail "local on did not record the choice"
msg=$(pspec publish loc-task 2>&1) || fail "publish of a local spec failed instead of saying it stays local"
case "$msg" in *local*) ;; *) fail "publish does not say the spec stays local: $msg" ;; esac
[ "$(wc -l <"$GH_DIR/log")" = "$calls" ] || fail "publish of a local spec called gh"
pspec local loc-task off >/dev/null || fail "local off failed"
grep -q '"local": true' "$PH/data/loc-task/spec/spec.json" && fail "local off left the choice on"
pspec draft loc-draft --title "Draft" --project alpha --local >/dev/null || fail "draft --local failed"
grep -q '"local": true' "$PH/data/loc-draft/spec/spec.json" || fail "draft --local did not record the choice"
printf -- '- alpha [no-mistakes specs=none] - the alpha app\n' >"$PH/data/projects.md"
msg=$(pspec publish pub-task 2>&1) || fail "publish for a specs=none project failed instead of saying so"
case "$msg" in *local*|*"no spec repository"*) ;; *) fail "publish does not say there is no repository: $msg" ;; esac
printf -- '- alpha [no-mistakes] - the alpha app\n' >"$PH/data/projects.md"
pass "fm-spec.sh publish does nothing, and says why, for a local spec or a project with no repository"

# Settle: merging the PR is the approval, once; open and closed-unmerged PRs are not.
hold_open
: >"$ANSWER_LOG"
printf 'OPEN\n' >"$GH_DIR/state"
pspec settle pub-task >/dev/null 2>&1 || fail "settle failed on an open PR"
[ -e "$HOLD_STATE/pub-task-spec-approval" ] && [ ! -s "$ANSWER_LOG" ] || fail "settle closed the hold for a PR that is still open"
printf 'CLOSED\n' >"$GH_DIR/state"
msg=$(pspec settle pub-task 2>&1) || fail "settle failed on a closed PR"
[ ! -s "$ANSWER_LOG" ] || fail "settle approved a PR closed without merging"
case "$msg" in *"not an approval"*) ;; *) fail "settle does not say a closed PR is not an approval: $msg" ;; esac
printf 'MERGED\n' >"$GH_DIR/state"
: >"$HOLD_STATE/refuse"
msg=$(pspec settle pub-task 2>&1) && fail "settle succeeded though the recorder skipped the approval"
case "$msg" in *"could not be recorded"*) ;; *) fail "settle does not say the approval could not be recorded: $msg" ;; esac
rm -f "$HOLD_STATE/refuse"
: >"$ANSWER_LOG"
pspec settle pub-task >/dev/null 2>&1 || fail "settle failed on a merged PR"
[ "$(grep -c '^pub-task-spec-approval' "$ANSWER_LOG")" = 1 ] || fail "settle did not close the hold exactly once: $(cat "$ANSWER_LOG")"
[ ! -e "$HOLD_STATE/pub-task-spec-approval" ] || fail "the spec-approval hold is still open after the merge"
pspec settle pub-task >/dev/null 2>&1 || fail "second settle failed"
[ "$(wc -l <"$ANSWER_LOG")" = 1 ] || fail "a second settle answered again"
pspec settle loc-task >/dev/null 2>&1 || fail "settle failed for a spec with no review"
[ "$(wc -l <"$ANSWER_LOG")" = 1 ] || fail "settle answered a spec with no review"
pspec publish pub-task >/dev/null 2>&1 && fail "publish updated a spec whose PR is merged"
pass "fm-spec.sh settle closes the approval once on a merge and never on an open or closed PR"

# A PR closed unmerged gets a fresh PR on the same branch when published again.
printf 'CLOSED\n' >"$GH_DIR/state"
printf '\nAnother edit.\n' >>"$PD/spec.md"
pspec publish pub-task >/dev/null 2>&1 || fail "publish after a closed PR failed"
[ "$(pr_creates)" = 2 ] || fail "publish did not open a new PR after the old one was closed"
[ "$(jq -r .review.number "$PD/spec.json")" = 2 ] || fail "spec.json still records the closed PR"
pass "fm-spec.sh publish opens a new PR on the same branch after one was closed unmerged"

# Approve: push pending edits, merge with the repository's allowed method, settle; a refused merge leaves the hold open.
hold_open
: >"$ANSWER_LOG"
printf '\nLast edit before approval.\n' >>"$PD/spec.md"
before=$(branch_commits)
: >"$GH_DIR/merge-refuse"
msg=$(pspec approve pub-task 2>&1) && fail "approve succeeded though the merge was refused"
case "$msg" in *"required review is missing"*) ;; *) fail "approve does not show gh's own message: $msg" ;; esac
[ -e "$HOLD_STATE/pub-task-spec-approval" ] || fail "a refused merge closed the hold"
rm -f "$GH_DIR/merge-refuse"
pspec approve pub-task >/dev/null 2>&1 || fail "approve failed"
[ "$(branch_commits)" = "$((before + 1))" ] || fail "approve did not push the pending edit first (before $before, now $(branch_commits))"
git -C "$REMOTE" show spec/pub-task:alpha/pub-task/spec.md | grep -q 'Last edit before approval' || fail "the merged branch lacks the last edit"
grep '^pr merge' "$GH_DIR/log" | tail -1 | grep -q -- '--squash' || fail "approve did not use the merge method the repository allows: $(grep '^pr merge' "$GH_DIR/log" | tail -1)"
[ "$(grep -c '^pub-task-spec-approval' "$ANSWER_LOG")" = 1 ] || fail "approve did not close the hold exactly once"
pass "fm-spec.sh approve pushes edits, merges with the allowed method and closes the hold; a refused merge leaves it open"

# --- outdate: earlier spec comments on the issue are minimized as OUTDATED -----------------
# A fake gh serves canned comments for the fetch and records the id of every minimize call.
OUT_DIR="$TMP_ROOT/outdate"
mkdir -p "$OUT_DIR"
cat >"$OUT_DIR/gh" <<'SH'
#!/usr/bin/env bash
case "$*" in
  *minimizeComment*)
    [ ! -e "$OUT_DIR/mutation-fails" ] || { echo "Resource not accessible" >&2; exit 1; }
    for a in "$@"; do case "$a" in id=*) echo "${a#id=}" >>"$OUT_DIR/minimized" ;; esac; done ;;
  *) cat "$OUT_DIR/comments.json" ;;
esac
SH
chmod +x "$OUT_DIR/gh"
# c <id> <author> <minimized> <body>: one comment node, createdAt rising with the call order.
n=0
c() { n=$((n + 1)); printf '{"id":"%s","author":{"login":"%s"},"isMinimized":%s,"createdAt":"2026-01-01T00:00:%02dZ","body":"%s"}' "$1" "$2" "$3" "$n" "$4"; }
comments() { local IFS=,; printf '{"data":{"repository":{"issue":{"comments":{"nodes":[%s]}}}}}\n' "$*"; }
outdate() ( export OUT_DIR FM_SPEC_GH="$OUT_DIR/gh"; spec outdate demo-task; )
minimized() { [ -s "$OUT_DIR/minimized" ] && sort "$OUT_DIR/minimized" | paste -sd, - || echo none; }

mk='<!-- qm-spec:demo-task -->'
comments "$(c note bob false 'looks good')" "$(c v1 me false "$mk v1")" "$(c v2 me false "$mk v2")" \
  "$(c other me false '<!-- qm-spec:other-task --> x')" "$(c theirs bob false "$mk fake")" "$(c v3 me false "$mk v3")" >"$OUT_DIR/comments.json"
: >"$OUT_DIR/minimized"
outdate >/dev/null 2>&1 || fail "outdate failed"
[ "$(minimized)" = "v1,v2" ] || fail "outdate minimized the wrong comments: $(minimized)"
pass "fm-spec.sh outdate minimizes every earlier spec comment and nothing else"

comments "$(c v1 me true "$mk v1")" "$(c v2 me false "$mk v2")" >"$OUT_DIR/comments.json"
: >"$OUT_DIR/minimized"
outdate >/dev/null 2>&1 || fail "outdate failed"
[ "$(minimized)" = none ] || fail "outdate re-minimized an already minimized comment: $(minimized)"
comments "$(c v1 me false "$mk v1")" >"$OUT_DIR/comments.json"
outdate >/dev/null 2>&1 || fail "outdate failed on a single spec comment"
[ "$(minimized)" = none ] || fail "outdate minimized the only spec comment: $(minimized)"
pass "fm-spec.sh outdate skips minimized comments and a lone spec comment"

comments "$(c v1 me false "$mk v1")" "$(c v2 me false "$mk v2")" >"$OUT_DIR/comments.json"
: >"$OUT_DIR/mutation-fails"
msg=$(outdate 2>&1) || fail "a failed minimize made outdate fail"
[ -n "$msg" ] || fail "a failed minimize was not reported"
rm "$OUT_DIR/mutation-fails"
pass "fm-spec.sh outdate reports a failed minimize without failing"

spec issue demo-task none >/dev/null
msg=$(outdate 2>&1) || fail "outdate failed for a project with no issue tracker"
[ "$(minimized)" = none ] || fail "outdate acted with no GitHub issue"
spec issue demo-task https://github.com/acme/alpha/issues/1 >/dev/null
spec comment demo-task 2>&1 >/dev/null | grep -q 'issue comment 1 .*&& .*fm-spec.sh outdate demo-task' || fail "the posting command does not end with outdate"
pass "fm-spec.sh outdate does nothing off GitHub, and comment's posting command runs it"

# --- external spec tools (issue 132) ---------------------------------------------------------
CFG="$HOME_DIR/config"
PROJ="$TMP_ROOT/toolrepo"
TDIR="$HOME_DIR/data/tool-task/spec"
mkdir -p "$CFG/spec-tools" "$PROJ/feat"
git init -q "$PROJ" && git -C "$PROJ" config user.email t@example.com && git -C "$PROJ" config user.name t
printf -- '- toolproj [no-mistakes spec-tool=mini] - a project\n- plainproj [no-mistakes spec-tool=none] - another\n- openproj [no-mistakes] - third\n' >"$HOME_DIR/data/projects.md"
decl() { cat >"$CFG/spec-tools/mini.json"; }
decl <<'JSON'
{"name":"mini","skills":[{"id":"specify","run":"mini-specify","produces":"feat/spec.md"}],"locate":"echo feat","spec_files":["spec.md","plan.md"],"approval_covers":["spec.md"],"checks":{"before_approval":[{"name":"lint","command":"test -s feat/spec.md"}],"after_build":[{"name":"conv","command":"echo converged-ok"}]}}
JSON

[ -z "$(spec tool openproj)" ] || fail "tool printed a tool for a project with no setting"
[ "$(spec tool toolproj)" = mini ] || fail "tool did not resolve the registry token"
[ -z "$(spec tool plainproj)" ] || fail "spec-tool=none did not keep the built-in format"
printf '# default\nother\n' >"$CFG/spec-tool"
[ "$(spec tool openproj)" = other ] || fail "tool did not fall back to config/spec-tool"
[ "$(spec tool toolproj)" = mini ] || fail "the registry token did not beat config/spec-tool"
[ -z "$(spec tool plainproj)" ] || fail "none did not beat config/spec-tool"
rm "$CFG/spec-tool"
pass "fm-spec.sh tool resolves the registry token over the home default, honours none, and prints nothing when unset"

msg=$(spec adopt tool-task --repo "$PROJ" 2>&1) && fail "adopt ran with no spec"
printf 'not json' >"$CFG/spec-tools/mini.json"
msg=$(spec init tool-task --title "Tooled" --project toolproj 2>&1) && fail "init accepted a malformed declaration"
printf '%s' "$msg" | grep -q 'spec-tools/mini.json' || fail "a malformed declaration did not name its file: $msg"
rm "$CFG/spec-tools/mini.json"
msg=$(spec init tool-task --title "Tooled" --project toolproj 2>&1) && fail "init accepted a missing declaration"
printf '%s' "$msg" | grep -q 'spec-tools/mini.json' || fail "a missing declaration did not name its file: $msg"
decl <<'JSON'
{"name":"mini","skills":[{"id":"specify","run":"mini-specify","produces":"feat/spec.md"}],"locate":"echo feat","spec_files":["spec.md","plan.md"],"approval_covers":["spec.md"],"checks":{"before_approval":[{"name":"lint","command":"test -s feat/spec.md"}],"after_build":[{"name":"conv","command":"echo converged-ok"}]}}
JSON
[ ! -e "$TDIR" ] || fail "a refused init left a spec behind"
pass "fm-spec.sh refuses a malformed or missing declaration, naming the file, with no fallback"

spec init tool-task --title "Tooled" --project toolproj >/dev/null || fail "init failed with a tool set"
grep -q 'mini-specify' "$TDIR"/*.md || fail "init did not put the declared step in the worker's instructions"
grep -q 'needs-decision' "$TDIR"/*.md || fail "the tool instructions do not route the tool's questions through needs-decision"
printf 'The thing.\n' >"$TDIR/testing.md"
scene "$(box a 0 App)" >"$TDIR/architecture.excalidraw"
scene "$(box p 0 Prog)" >"$TDIR/program.excalidraw"
spec issue tool-task https://github.com/acme/alpha/issues/2 >/dev/null
spec check tool-task --repo "$PROJ" >/dev/null 2>&1 && fail "check passed a tool spec that was never adopted"
pass "fm-spec.sh init writes the declared steps, and check needs the tool's files adopted"

printf 'spec body\n\n## Acceptance criteria\n- It works\n' >"$PROJ/feat/spec.md"; printf 'plan body\n' >"$PROJ/feat/plan.md"
spec adopt tool-task --repo "$PROJ" >/dev/null 2>&1 && fail "adopt took uncommitted files"
git -C "$PROJ" add . && git -C "$PROJ" commit -qm spec
spec adopt tool-task --repo "$PROJ" >/dev/null || fail "adopt failed on committed files"
cmp -s "$TDIR/tool/feat/spec.md" "$PROJ/feat/spec.md" || fail "adopt did not copy the covered file"
grep -q "$(git -C "$PROJ" rev-parse HEAD:feat/spec.md)" "$TDIR/spec.json" || fail "adopt did not record the committed blob id"
printf 'dirty\n' >>"$PROJ/feat/spec.md"
spec adopt tool-task --repo "$PROJ" >/dev/null 2>&1 && fail "adopt took a modified file"
git -C "$PROJ" checkout -q feat/spec.md
pass "fm-spec.sh adopt copies the covered files one way and records committed blob ids, refusing uncommitted ones"

spec check tool-task --repo "$PROJ" >/dev/null || fail "check refused an adopted, passing tool spec"
printf 'spec body\n' >"$PROJ/feat/spec.md"; git -C "$PROJ" commit -qam no-criteria
spec adopt tool-task --repo "$PROJ" >/dev/null
out=$(spec check tool-task --repo "$PROJ" 2>&1) && fail "check passed a tool spec with no acceptance criteria"
printf '%s' "$out" | grep -q "'Acceptance criteria'" || fail "the refusal did not name the heading it looks for: $out"
git -C "$PROJ" reset -q --hard HEAD~1
spec adopt tool-task --repo "$PROJ" >/dev/null
git -C "$PROJ" mv feat/spec.md feat/spec.old && git -C "$PROJ" commit -qm mv
out=$(spec check tool-task --repo "$PROJ" 2>&1) && fail "check passed with a failing before_approval command"
printf '%s' "$out" | grep -q lint || fail "the failing check's name was not shown: $out"
spec check tool-task --repo "$PROJ" >/dev/null 2>&1 && fail "second failing pass was accepted"
spec check tool-task --repo "$PROJ" >/dev/null 2>&1 && fail "third failing pass was accepted"
out=$(spec check tool-task --repo "$PROJ" 2>&1) && fail "fourth pass was accepted"
printf '%s' "$out" | grep -qi 'three passes' || fail "the fourth pass did not stop with the three-pass cap: $out"
git -C "$PROJ" reset -q --hard HEAD~1
pass "fm-spec.sh check refuses a failing command check, shows it, and stops revising after three passes"

spec adopt tool-task --repo "$PROJ" >/dev/null
tspec request tool-task --repo "$PROJ" >/dev/null || fail "request refused an adopted spec"
grep -q 'tool-task-spec-approval' "$HOLD_LOG" || fail "request did not hold the approval"
printf 'changed\n' >>"$PROJ/feat/spec.md"; git -C "$PROJ" commit -qam edit
rm -f "$HOLD_STATE/tool-task-spec-approval"
tspec request tool-task --repo "$PROJ" >/dev/null 2>&1 && fail "request passed a covered file that differs from the adopted blob"
pass "fm-spec.sh request refuses a covered file that differs from the adopted revision"

out=$(spec check-build tool-task --repo "$PROJ" 2>&1) || fail "check-build failed on a passing after_build command or a file changed after approval: $out"
printf '%s' "$out" | grep -q 'converged-ok' || fail "check-build did not show the command's output"
printf '%s' "$out" | grep -q 'changed after approval' || fail "check-build did not list the covered file changed after approval"
pass "fm-spec.sh check-build runs after_build and lists a file changed after approval without failing"

# publish against a local bare repository standing in for the specs repository.
BARE="$TMP_ROOT/specs-origin.git"
git init -q --bare -b main "$BARE"
SEED="$TMP_ROOT/specs-seed"
git init -q -b main "$SEED" && git -C "$SEED" config user.email t@example.com && git -C "$SEED" config user.name t
printf 'specs\n' >"$SEED/README.md" && git -C "$SEED" add . && git -C "$SEED" commit -qm seed && git -C "$SEED" push -q "$BARE" main
git -C "$BARE" symbolic-ref HEAD refs/heads/main
SPECS_STUB="$TMP_ROOT/specs-bin"
mkdir -p "$SPECS_STUB"
cat >"$SPECS_STUB/gh" <<STUB
#!/usr/bin/env bash
case "\$1 \$2" in
  "auth status") exit 0 ;;
  "repo clone") git clone -q "$BARE" "\$4" && git -C "\$4" remote set-head origin main >/dev/null; exit \$? ;;
  "pr create") echo https://github.com/acme/specs/pull/9; exit 0 ;;
  "pr view") echo OPEN; exit 0 ;;
esac
exit 0
STUB
chmod +x "$SPECS_STUB/gh"
printf -- '- toolproj [no-mistakes spec-tool=mini specs=acme/specs] - a project\n- plainproj [no-mistakes spec-tool=none] - another\n- openproj [no-mistakes] - third\n' >"$HOME_DIR/data/projects.md"
spec adopt tool-task --repo "$PROJ" >/dev/null
out=$(PATH="$SPECS_STUB:$PATH" spec publish tool-task 2>&1) || fail "publish failed for a tool spec: $out"
git -C "$BARE" show spec/tool-task:toolproj/tool-task/tool/feat/spec.md >/dev/null 2>&1 || fail "publish did not put the covered file under <project>/<task-id>/tool/"
pass "fm-spec.sh publish copies the covered files under <project>/<task-id>/tool/"
printf '# Feature\n\n**Acceptance Scenarios**:\n\n1. It works\n' >"$PROJ/feat/spec.md"
git -C "$PROJ" commit -qam criteria
spec adopt tool-task --repo "$PROJ" >/dev/null || fail "adopt refused the spec with criteria"
printf '| AC1 | met | low | feat/spec.md | ok |\n' >"$TDIR/report.md"
spec conformance tool-task on >/dev/null
spec review tool-task conformance --reviewer other --head aaa --file "$TDIR/report.md" >/dev/null || fail "a tool spec's conformance review was not recorded"
spec verify-conformance tool-task --head aaa >/dev/null || fail "a reviewed tool spec did not pass"
spec cap-choice tool-task conformance stop >/dev/null
spec verify-conformance tool-task --head bbb >/dev/null || fail "the cap choice did not stand for a later head"
spec conformance tool-task off >/dev/null
pass "a tool spec is reviewed against its adopted files' criteria, and a cap choice is final for the task"
