#!/usr/bin/env bash
# tests/fm-step-proof.test.sh - bin/fm-step-proof.sh shows which declared spec skills the runtime's own session log proves ran.
#
# Pins the contract through the command with saved sample logs: a recorded skill call plus a later-written
# `produces` file is proven; a file written before the call is hand-written; a missing, garbled or
# unknown-version log, and a runtime with no reader, never read as passed; transcript text is never printed.
set -euo pipefail

# shellcheck source=tests/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

TMP_ROOT=$(fm_test_tmproot fm-step-proof)
trap fm_test_cleanup EXIT
PROOF="$ROOT/bin/fm-step-proof.sh"
FIX="$ROOT/tests/fixtures/step-proof"
REPO="$TMP_ROOT/repo"
mkdir -p "$REPO/feat"
DECL="$TMP_ROOT/decl.json"
cat >"$DECL" <<'JSON'
{"name":"mini","skills":[{"id":"specify","run":"mini-specify","produces":"feat/spec.md"},{"id":"plan","run":"mini-plan","produces":"feat/plan.md"}],"spec_files":["feat/*.md"]}
JSON
proof() { "$PROOF" --runtime "$1" --log "$2" --declaration "$DECL" --repo "$REPO"; }

printf 'spec\n' >"$REPO/feat/spec.md"; touch -d 2026-01-01T10:01:00Z "$REPO/feat/spec.md"
printf 'plan\n' >"$REPO/feat/plan.md"; touch -d 2026-01-01T10:06:00Z "$REPO/feat/plan.md"
out=$(proof claude "$FIX/claude-ok.jsonl") || fail "proof failed on a good log"
printf '%s\n' "$out" | grep -Eq '^specify[[:space:]]+proven' || fail "specify not proven: $out"
printf '%s\n' "$out" | grep -Eq '^plan[[:space:]]+proven' || fail "plan not proven: $out"
pass "fm-step-proof.sh proves a skill call followed by its produced file"

touch -d 2026-01-01T09:00:00Z "$REPO/feat/plan.md"
out=$(proof claude "$FIX/claude-ok.jsonl") || fail "proof failed with a hand-written file"
printf '%s\n' "$out" | grep -Eq '^plan[[:space:]]+hand-written' || fail "a file written before its skill call was not hand-written: $out"
printf '%s\n' "$out" | grep -Eq '^specify[[:space:]]+proven' || fail "the proven step was lost: $out"
pass "fm-step-proof.sh reports a file written before the call as hand-written"

rm "$REPO/feat/spec.md"
proof claude "$FIX/claude-ok.jsonl" | grep -Eq '^specify[[:space:]]+unproven' || fail "a missing produced file read as proven"
printf 'spec\n' >"$REPO/feat/spec.md"; touch -d 2026-01-01T10:01:00Z "$REPO/feat/spec.md"
pass "fm-step-proof.sh does not prove a step whose file is missing"

for log in "$FIX/claude-unknown-version.jsonl" "$FIX/claude-garbled.jsonl" "$TMP_ROOT/absent.jsonl"; do
  out=$(proof claude "$log") || fail "proof failed on an unusable log: $log"
  printf '%s\n' "$out" | grep -q proven && ! printf '%s\n' "$out" | grep -q unproven && fail "an unusable log read as proven: $log"
  [ "$(printf '%s\n' "$out" | grep -c unproven)" = 2 ] || fail "an unusable log did not leave both steps unproven: $log ($out)"
done
pass "fm-step-proof.sh shows every step unproven for a missing, garbled or unknown-version log"

out=$(proof nonesuch "$FIX/claude-ok.jsonl") || fail "proof failed for a runtime with no reader"
printf '%s\n' "$out" | grep -qi 'cannot prove' || fail "a runtime with no reader did not say cannot prove: $out"
printf '%s\n' "$out" | grep -Eq '[[:space:]]proven' && fail "a runtime with no reader read as proven"
pass "fm-step-proof.sh says cannot prove for a runtime with no reader"

printf '{"type":"user","version":"2.1.0","timestamp":"2026-01-01T09:00:00Z","message":{"content":"SECRET-TRANSCRIPT-TEXT"}}\n' | cat - "$FIX/claude-ok.jsonl" >"$TMP_ROOT/with-text.jsonl"
proof claude "$TMP_ROOT/with-text.jsonl" | grep -q SECRET-TRANSCRIPT-TEXT && fail "fm-step-proof.sh printed transcript text"
pass "fm-step-proof.sh never prints transcript text"
