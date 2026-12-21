#!/usr/bin/env bash
# tests/fm-conformance-status.test.sh - bin/fm-conformance-status.sh posts the quartermaster/conformance commit status.
set -euo pipefail

# shellcheck source=tests/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

TMP_ROOT=$(fm_test_tmproot fm-conformance-status)
trap fm_test_cleanup EXIT
FAKE="$TMP_ROOT/gh"
cat >"$FAKE" <<'GH'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$GH_LOG"
[ -z "${GH_FAIL:-}" ]
GH
chmod +x "$FAKE"
export GH_LOG="$TMP_ROOT/gh.log" FM_SPEC_GH="$FAKE"
S="$ROOT/bin/fm-conformance-status.sh"
for st in pending failure success; do
  "$S" acme/alpha abc123 "$st" "some words" || fail "$st not posted"
  grep -q "repos/acme/alpha/statuses/abc123" "$GH_LOG" || fail "wrong endpoint for $st"
  grep -q "state=$st" "$GH_LOG" || fail "state $st missing"
  grep -q "context=quartermaster/conformance" "$GH_LOG" || fail "context missing"
done
"$S" acme/alpha abc123 bogus x >/dev/null 2>&1 && fail "an unknown state was posted"
GH_FAIL=1 "$S" acme/alpha abc123 failure x 2>/dev/null || fail "a failed post must not fail the caller"
pass "fm-conformance-status.sh posts the three states and never fails the caller"
echo FM_TEST_COMPLETE
