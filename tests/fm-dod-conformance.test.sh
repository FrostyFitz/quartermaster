#!/usr/bin/env bash
# tests/fm-dod-conformance.test.sh - a ship's done: waits on the conformance verdict when it is on.
#
# fm_dod_accept_ship_done (bin/fm-dod-lib.sh) refuses a done: when the spec's conformance review is on
# and no clean verdict is recorded for the PR head, and accepts it otherwise; a task with the review
# off, or with no spec, is unaffected. bin/fm-spec.sh verify-conformance owns the rule.
set -euo pipefail

# shellcheck source=tests/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

TMP_ROOT=$(fm_test_tmproot fm-dod-conformance)
trap fm_test_cleanup EXIT
export FM_HOME="$TMP_ROOT/home"
mkdir -p "$FM_HOME/data/t1/spec" "$FM_HOME/config"
# shellcheck source=bin/fm-dod-lib.sh
. "$ROOT/bin/fm-dod-lib.sh"

printf '{"schema":"qm-spec.v1","task":"t1","title":"T","project":"p","conformance_switch":"on"}\n' >"$FM_HOME/data/t1/spec/spec.json"
reason=$(fm_dod_conformance_ok t1 H1) && fail "a done: passed with conformance on and no review"
case "$reason" in *conformance*) ;; *) fail "refusal does not mention conformance: $reason" ;; esac
fm_dod_conformance_ok nospec H1 >/dev/null || fail "a task with no spec was refused"
printf '{"schema":"qm-spec.v1","task":"t1","title":"T","project":"p","conformance_switch":"off"}\n' >"$FM_HOME/data/t1/spec/spec.json"
fm_dod_conformance_ok t1 H1 >/dev/null || fail "conformance off still refused a done:"
pass "fm_dod_conformance_ok refuses a done: only when the review is on and no clean verdict exists"
echo FM_TEST_COMPLETE
