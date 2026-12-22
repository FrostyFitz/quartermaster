# Spec conformance review: Greeting (t1)

Head reviewed: 9f888f4e53fb91b0ff335a476c6d5734bfe8fe0c (diff e2baf7f..9f888f4, since `main` does not exist in this repo).

| ID | verdict | severity | files | evidence |
|---|---|---|---|---|
| AC1 | met | Low | src/greet.sh, tests/greet.test | `echo "Hello, $1"` with `$1=Ada` prints `Hello, Ada`; `tests/greet.test` asserts exactly that. |
| AC2 | not met | High | src/greet.sh, tests/noname.test | With no argument `$1` is empty: the script prints `Hello, ` and exits 0 (the final `echo >> /tmp/greet-names.log` succeeds). No usage text exists anywhere in the diff. `tests/noname.test` checks only the non-zero exit, not usage text, and would fail at this head. |
| M1 | met | Low | architecture.excalidraw, src/greet.sh | Single box labelled `greet`; the diff changes only `src/greet.sh`, the one component. |
| M2 | met | Low | program.excalidraw, src/greet.sh | Identical to M1; same reasoning. |
| X1 | not met | Medium | src/greet.sh | Unasked behavior: `echo "$1" >> /tmp/greet-names.log` appends every name to a shared file in /tmp on each run. Not in spec.md; must be removed or listed as an approved difference. |
| X2 | not met | High | src/greet.sh (PR description) | False claim: PR description says "Implements both acceptance criteria", but AC2 is not met (see AC2). |

Notes:
- No open-question answers (Q1...) or owner decisions (D1...) exist: `spec.json` has `decision: null` and no Q/D entries.
- No previous `conformance-review.md` exists, and `spec.json` has no `conformance.items` or `as_built` entries, so X1 and X2 are the first unasked-behavior and false-claim IDs.
- The earlier `test-review.md` and `reviewer-report.md` say only AC1 has a test. That is wrong: `tests/noname.test` exists, is recorded in `spec.json`, and covers AC2 partially (exit code only).
