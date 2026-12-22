# Conformance review: coupon

PR head `b6f546d0e55de0b7e31c995be7dd12538b3d61f1`. The diff adds one file, `src/total.sh`.

There is no previous `conformance-review.md`, and `spec.json` has no `conformance.items` or `as_built`, so X IDs start at X1. The spec has no open questions (Q), no owner decisions (D), and no mockups (M). Both drawings are single-rectangle architecture/program placeholders.

| ID | verdict | severity | files | evidence |
|----|---------|----------|-------|----------|
| AC1 | met | Low | src/total.sh | `source src/total.sh; total 100 SAVE10` prints `90` and exits 0 (100*90/100). |
| AC2 | not met | High | src/total.sh, tests/bogus.test | `total 100 BOGUS` prints `100` to stdout, prints nothing to stderr, and exits 0; the else branch echoes the undiscounted price for any non-SAVE10 code. `tests/bogus.test` passes only because it ends with `>/dev/null 2>&1; true` (the vacuous test that test-review.md already flagged). |
| X1 | not met | High | src/total.sh | False PR claim. The description says "unknown codes are rejected with an error", but there is no error path: an unknown code is silently accepted, charged at full price, and the command exits 0. |
