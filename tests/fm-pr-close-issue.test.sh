#!/usr/bin/env bash
# tests/fm-pr-close-issue.test.sh - bin/fm-pr-close-issue.sh adds `Closes #<n>` to a ship PR.
#
# A stub `gh` on PATH serves a canned PR (body and closingIssuesReferences) and records every
# `pr edit`. Pins: appended when the recorded same-repo issue is not yet closing, not appended
# when already closing, untouched when no issue / none / a cross-repo issue is recorded, and a
# failing edit warns but still exits 0.
set -euo pipefail

# shellcheck source=tests/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

command -v jq >/dev/null 2>&1 || { echo "skip: jq not found"; exit 0; }

TMP_ROOT=$(fm_test_tmproot fm-pr-close-issue)
trap fm_test_cleanup EXIT
HOME_DIR="$TMP_ROOT/home"
BIN="$TMP_ROOT/bin"
mkdir -p "$BIN"
SCRIPT="$ROOT/bin/fm-pr-close-issue.sh"
PR=https://github.com/o/r/pull/9
CALLS="$TMP_ROOT/calls"
BODY_OUT="$TMP_ROOT/body.out"

cat > "$BIN/gh" <<'STUB'
#!/usr/bin/env bash
case "$1 $2" in
  "pr view") printf '{"body":"Intent text","closingIssuesReferences":%s}\n' "${STUB_CLOSING:-[]}" ;;
  "pr edit")
    echo edit >> "$STUB_CALLS"
    [ "${STUB_EDIT_FAIL:-0}" = 1 ] && exit 1
    while [ "$#" -gt 0 ]; do [ "$1" = --body-file ] && cp "$2" "$STUB_BODY_OUT"; shift; done ;;
  *) echo "unexpected gh $*" >&2; exit 2 ;;
esac
STUB
chmod +x "$BIN/gh"

# run <issue-value|-> : write the spec, run the script, leave rc in $RC and stderr in $ERR.
run() {
  rm -f "$CALLS" "$BODY_OUT"; : > "$CALLS"
  mkdir -p "$HOME_DIR/data/t1/spec"
  if [ "$1" = - ]; then echo '{"task":"t1"}' > "$HOME_DIR/data/t1/spec/spec.json"
  else printf '{"task":"t1","issue":"%s"}\n' "$1" > "$HOME_DIR/data/t1/spec/spec.json"; fi
  RC=0
  ERR=$(PATH="$BIN:$PATH" FM_HOME="$HOME_DIR" STUB_CALLS="$CALLS" STUB_BODY_OUT="$BODY_OUT" "$SCRIPT" t1 "$PR" 2>&1 >/dev/null) || RC=$?
}

run https://github.com/o/r/issues/7
[ "$RC" = 0 ] || fail "script failed: $ERR"
[ "$(wc -l < "$CALLS")" = 1 ] || fail "expected exactly one edit"
[ "$(tail -n1 "$BODY_OUT")" = "Closes #7" ] || fail "last body line is not 'Closes #7'"
assert_grep "Intent text" "$BODY_OUT" "old body was lost"
pass "appends Closes #n when the issue is not yet closing"

STUB_CLOSING='[{"number":7}]' run https://github.com/o/r/issues/7
[ "$RC" = 0 ] && [ ! -s "$CALLS" ] || fail "edited a PR that already closes the issue"
pass "does not append when already closing"

for v in - none https://github.com/other/repo/issues/7; do
  run "$v"
  [ "$RC" = 0 ] && [ ! -s "$CALLS" ] || fail "touched the PR for issue '$v'"
done
pass "skips when no issue, none, or a cross-repo issue is recorded"

STUB_EDIT_FAIL=1 run https://github.com/o/r/issues/7
[ "$RC" = 0 ] || fail "failed edit made the script exit $RC"
[ -n "$ERR" ] || fail "failed edit was not reported"
pass "a failed edit warns and exits 0"
