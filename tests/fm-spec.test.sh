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
