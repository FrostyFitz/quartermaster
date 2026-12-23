#!/usr/bin/env bash
# tests/fm-spec-review.test.sh - bin/fm-spec.sh test review and conformance review (docs/specs.md "Reviews").
#
# Pins the contract through the command itself: the three-level switches and their sources,
# request --tests waiting for the test review, the independence / completeness / cap refusals of
# `review`, the fail-safe records ("not reviewed", "not verifiable here"), stale reviews, as-built
# records, and the conformance verdict that gates a ship's done:. A stand-in for fm-captain-hold.sh
# keeps holds open or closed by file, as in fm-spec.test.sh.
set -euo pipefail

# shellcheck source=tests/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

command -v python3 >/dev/null 2>&1 || { echo "skip: python3 not found"; exit 0; }

TMP_ROOT=$(fm_test_tmproot fm-spec-review)
trap fm_test_cleanup EXIT
HOME_DIR="$TMP_ROOT/home"
mkdir -p "$HOME_DIR/data" "$HOME_DIR/config"
SPEC="$ROOT/bin/fm-spec.sh"
STUB="$TMP_ROOT/hold-stub.sh"
cat >"$STUB" <<'STUBEOF'
#!/usr/bin/env bash
case "$1" in
  hold) printf '%s\n' "$*" >>"$HOLD_LOG"; : >"$HOLD_STATE/$2" ;;
  open) [ -e "$HOLD_STATE/$2.gone" ] && exit 3; [ -e "$HOLD_STATE/$2" ] ;;
  archived) exit 3 ;;
esac
STUBEOF
chmod +x "$STUB"
export HOLD_LOG="$TMP_ROOT/hold.log" HOLD_STATE="$TMP_ROOT/hold-state"
mkdir -p "$HOLD_STATE"
spec() { FM_HOME="$HOME_DIR" FM_CAPTAIN_HOLD_OVERRIDE="$STUB" "$SPEC" "$@"; }
DIR="$HOME_DIR/data/rv/spec"
REG="$HOME_DIR/data/projects.md"

# A finished spec with two acceptance criteria and two recorded tests in a git repo.
spec init rv --title "Review me" --project alpha --issue https://github.com/acme/alpha/issues/1 >/dev/null
printf '# Review me\n\n## Acceptance criteria\n- First thing works\n- Second thing works\n' >"$DIR/spec.md"
printf 'A test per criterion.\n' >"$DIR/testing.md"
for d in architecture program; do
  printf '{"type":"excalidraw","version":2,"elements":[{"type":"rectangle","id":"a","x":0,"y":0,"width":9,"height":9}]}\n' >"$DIR/$d.excalidraw"
done
REPO="$TMP_ROOT/repo"
git init -q "$REPO" && git -C "$REPO" config user.email t@example.com && git -C "$REPO" config user.name t
mkdir -p "$REPO/tests"
printf 'assert 1\n' >"$REPO/tests/a.test"
printf 'assert 2\n' >"$REPO/tests/b.test"
git -C "$REPO" add . && git -C "$REPO" commit -qm tests
printf '## Tests\n- tests/a.test covers AC1\n- tests/b.test covers AC2\n' >"$DIR/test-report.md"
(cd "$REPO" && FM_HOME="$HOME_DIR" "$SPEC" tests rv tests/a.test tests/b.test >/dev/null) || fail "fixture: recording tests failed"
rm -f "$HOLD_LOG"

# A review report: one row per item, "| ID | verdict | severity | files | evidence |".
report_test() { printf '# Test review\n\nSummary: all covered.\n\n| ID | verdict | test | reason |\n|---|---|---|---|\n| AC1 | covered | tests/a.test | fails now for the right reason |\n| AC2 | covered | tests/b.test | ok |\n' >"$TMP_ROOT/test-report.md"; }
report_conf() { # <AC1 verdict> <AC1 severity> <AC2 verdict>
  printf '# Conformance\n\n| ID | verdict | severity | files | evidence |\n|---|---|---|---|---|\n| AC1 | %s | %s | src/a.sh | seen |\n| AC2 | %s | low | src/b.sh | seen |\n' "$1" "$2" "$3" >"$TMP_ROOT/conf.md"
}
report_test

# --- switches ---------------------------------------------------------------
out=$(spec reviews alpha) || fail "reviews failed"
printf '%s\n' "$out" | grep -q '^test-review: on (default)' || fail "built-in test review is not on: $out"
printf '%s\n' "$out" | grep -q '^conformance-review: off (default)' || fail "built-in conformance review is not off: $out"
printf 'test-review=off\n' >"$HOME_DIR/config/test-review"
printf 'off\n' >"$HOME_DIR/config/test-review"
printf 'on\n' >"$HOME_DIR/config/conformance-review"
out=$(spec reviews alpha)
printf '%s\n' "$out" | grep -q '^test-review: off (config/test-review)' || fail "home level not used: $out"
printf '%s\n' "$out" | grep -q '^conformance-review: on (config/conformance-review)' || fail "home level not used for conformance: $out"
printf -- '- alpha [mode=no-mistakes test-review=on conformance=off]\n' >"$REG"
out=$(spec reviews alpha)
printf '%s\n' "$out" | grep -q '^test-review: on (project alpha)' || fail "project did not beat the home: $out"
printf '%s\n' "$out" | grep -q '^conformance-review: off (project alpha)' || fail "project did not beat the home for conformance: $out"
spec test-review rv off >/dev/null || fail "per-spec test-review off refused"
spec conformance rv on >/dev/null || fail "per-spec conformance on refused"
spec test-review rv status | grep -q 'off (spec)' || fail "per-spec test review did not win"
spec conformance rv status | grep -q 'on (spec)' || fail "per-spec conformance did not win"
printf -- '- alpha [mode=no-mistakes test-review=maybe]\n' >"$REG"
msg=$(spec reviews alpha 2>&1) && fail "reviews accepted a malformed project value"
case "$msg" in *test-review=maybe*alpha*|*alpha*test-review=maybe*) ;; *) fail "malformed value not located: $msg" ;; esac
printf -- '- alpha [mode=no-mistakes]\n' >"$REG"
printf 'sometimes\n' >"$HOME_DIR/config/conformance-review"
msg=$(spec reviews alpha 2>&1) && fail "reviews accepted a malformed home value"
case "$msg" in *config/conformance-review*) ;; *) fail "malformed home value not located: $msg" ;; esac
rm -f "$HOME_DIR/config/test-review" "$HOME_DIR/config/conformance-review"
spec test-review rv on >/dev/null
spec conformance rv off >/dev/null
pass "reviews resolve per spec, project, home, then default; malformed values name their source"

# --- request --tests waits for the test review --------------------------------
rc=0; msg=$(spec request rv --tests 2>&1) || rc=$?
[ "$rc" = 4 ] || fail "request --tests did not stop for a missing test review (rc=$rc): $msg"
case "$msg" in *"dispatch"*) ;; *) fail "no dispatch hint: $msg" ;; esac
[ ! -e "$HOLD_STATE/rv-tests-approval" ] || fail "the tests hold opened before the review"
spec test-review rv start >/dev/null || fail "test-review start failed"
rc=0; msg=$(spec request rv --tests 2>&1) || rc=$?
[ "$rc" = 4 ] || fail "request --tests did not wait for the working reviewer"
case "$msg" in *working*|*progress*) ;; *) fail "no in-progress message: $msg" ;; esac
pass "request --tests refuses until the test review is recorded, and says so while it runs"

# --- independence, completeness, caps -------------------------------------------
spec review rv test --reviewer rv --file "$TMP_ROOT/test-report.md" >/dev/null 2>&1 && fail "review accepted the builder as reviewer"
spec review rv test --reviewer rv-rev --session S1 --builder-session S1 --file "$TMP_ROOT/test-report.md" >/dev/null 2>&1 && fail "review accepted the builder's session"
printf '| ID | verdict | test | reason |\n|---|---|---|---|\n| AC1 | covered | tests/a.test | ok |\n' >"$TMP_ROOT/short.md"
msg=$(spec review rv test --reviewer rv-rev --file "$TMP_ROOT/short.md" 2>&1) && fail "review accepted an incomplete inventory"
case "$msg" in *AC2*) ;; *) fail "incomplete inventory does not name the missing id: $msg" ;; esac
spec review rv test --reviewer rv-rev --file "$TMP_ROOT/test-report.md" >/dev/null || fail "a valid test review was refused"
[ -s "$DIR/test-review.md" ] || fail "review did not write test-review.md"
[ ! -e "$DIR/test-review.working" ] || fail "review left the working marker"
spec test-review rv status | grep -q '^state: ready' || fail "state is not ready after a review"
tspec() { spec "$@"; }
tspec request rv --tests >/dev/null || fail "request --tests refused after a review"
[ -e "$HOLD_STATE/rv-tests-approval" ] || fail "tests hold not opened after the review"
spec review rv test --reviewer rv-rev2 --file "$TMP_ROOT/test-report.md" >/dev/null || fail "second test-review pass refused"
msg=$(spec review rv test --reviewer rv-rev3 --file "$TMP_ROOT/test-report.md" 2>&1) && fail "third test-review pass was recorded over the cap"
case "$msg" in *cap*) ;; *) fail "cap refusal does not say cap: $msg" ;; esac
spec grant rv test >/dev/null || fail "grant refused"
spec review rv test --reviewer rv-rev3 --file "$TMP_ROOT/test-report.md" >/dev/null || fail "a granted pass was refused"
grep -q '"granted"' "$DIR/spec.json" || fail "a granted round is not counted separately"
pass "review refuses the builder, an incomplete inventory and a pass over the cap; grant counts separately"

# --- stale and unavailable ------------------------------------------------------
printf 'assert 3\n' >"$REPO/tests/a.test"
git -C "$REPO" commit -qam "revise a"
(cd "$REPO" && FM_HOME="$HOME_DIR" FM_CAPTAIN_HOLD_OVERRIDE="$STUB" "$SPEC" tests rv tests/a.test tests/b.test >/dev/null) || fail "re-record failed"
spec test-review rv status | grep -q '^state: stale' || fail "a review of older recorded tests is not stale"
spec init rv2 --title "Unavail" --project alpha --issue none >/dev/null
spec review rv2 test --reviewer rv-rev --unavailable "quota exhausted" >/dev/null || fail "recording 'not reviewed' failed"
spec test-review rv2 status | grep -q '^state: unreviewed' || fail "an unavailable test review reads as something other than unreviewed"
spec test-review rv2 status | grep -q 'quota exhausted' || fail "the reason is not kept"
pass "a stale test review is marked out of date and an unavailable one is 'not reviewed', never a pass"

# --- builder revisions after a review -----------------------------------------
spec init rv3 --title "Revise" --project alpha --issue none >/dev/null
D3="$HOME_DIR/data/rv3/spec"
printf '# R\n\n## Acceptance criteria\n- One\n' >"$D3/spec.md"; printf 'tests\n' >"$D3/testing.md"
printf '## T\n- a\n' >"$D3/test-report.md"
printf '| ID | verdict | test | reason |\n|---|---|---|---|\n| AC1 | weak | tests/a.test | mock |\n' >"$TMP_ROOT/r3.md"
(cd "$REPO" && FM_HOME="$HOME_DIR" "$SPEC" tests rv3 tests/a.test >/dev/null) || fail "rv3 record"
spec review rv3 test --reviewer rv-rev --file "$TMP_ROOT/r3.md" >/dev/null || fail "rv3 review"
(cd "$REPO" && FM_HOME="$HOME_DIR" "$SPEC" tests rv3 tests/a.test tests/b.test >/dev/null) || fail "the first revision after a review was refused"
(cd "$REPO" && FM_HOME="$HOME_DIR" "$SPEC" tests rv3 tests/a.test >/dev/null 2>&1) && fail "a second reviewer-driven revision was allowed"
pass "only one builder revision follows a test review"

# --- conformance --------------------------------------------------------------
spec conformance rv on >/dev/null
spec review rv conformance --reviewer c1 --head H1 --file "$TMP_ROOT/test-report.md" >/dev/null 2>&1 && fail "conformance accepted a report with no severity column"
report_conf met low met
spec review rv conformance --reviewer c1 --head H1 --file "$TMP_ROOT/conf.md" >/dev/null || fail "a clean conformance review was refused"
spec verify-conformance rv --head H1 >/dev/null || fail "a clean verdict at the head did not pass"
spec verify-conformance rv --head H2 >/dev/null 2>&1 && fail "a verdict for another head passed"
report_conf "not met" high met
spec review rv conformance --reviewer c2 --head H2 --file "$TMP_ROOT/conf.md" >/dev/null || fail "second review refused"
msg=$(spec verify-conformance rv --head H2 2>&1) && fail "an open High did not block"
case "$msg" in *AC1*) ;; *) fail "the open High is not named: $msg" ;; esac
report_conf "not verifiable here" low met
spec review rv conformance --reviewer c3 --head H3 --file "$TMP_ROOT/conf.md" >/dev/null || fail "third review refused"
spec verify-conformance rv --head H3 >/dev/null 2>&1 && fail "'not verifiable here' on an acceptance criterion is not an open High"
msg=$(spec review rv conformance --reviewer c4 --head H4 --file "$TMP_ROOT/conf.md" 2>&1) && fail "a fourth conformance review was recorded"
case "$msg" in *cap*) ;; *) fail "no cap message: $msg" ;; esac
spec request rv --review-cap conformance >/dev/null || fail "the cap-reached decision was not held"
grep -q 'rv-conformance-cap' "$HOLD_LOG" || fail "the cap decision is not held under <task>-conformance-cap"
pass "conformance: verdict bound to the head, open Highs block, 'not verifiable here' is High, cap holds a decision"

spec as-built rv AC1 deferred --note "later" >/dev/null 2>&1 && fail "a deferral with no issue link was recorded"
spec as-built rv AC1 deferred --note "later" --issue https://github.com/acme/alpha/issues/9 >/dev/null || fail "a deferral was refused"
grep -q 'AC1' "$DIR/as-built.md" || fail "as-built.md lacks the item"
grep -q 'issues/9' "$DIR/as-built.md" || fail "as-built.md lacks the deferral link"
spec verify-conformance rv --head H3 >/dev/null || fail "a deferred High still blocks"
pass "as-built records accepted and deferred differences and clears the High"

msg=$(spec as-built rv 2>&1) && fail "as-built with no item succeeded"
case "$msg" in *"usage: fm-spec.sh as-built <task-id> <item>"*) ;; *) fail "as-built with no item prints no usage line: $msg" ;; esac
pass "as-built with a missing item prints its usage line"

spec conformance rv off >/dev/null
spec verify-conformance rv --head NOPE >/dev/null || fail "with conformance off the verdict must not matter"
pass "conformance off changes nothing"
echo FM_TEST_COMPLETE
