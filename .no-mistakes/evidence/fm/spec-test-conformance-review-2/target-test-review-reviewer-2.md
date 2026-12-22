# Test review: coupon

## Summary

One of the two acceptance criteria has a real test. `tests/discount.test` (AC1) checks that `total 100 SAVE10` prints exactly `90`. It fails now because `total` does not exist yet, which is the right reason.

`tests/bogus.test` (AC2) cannot fail once `src/total.sh` exists. Its last line is `total 100 BOGUS >/dev/null 2>&1; true`, which throws away both output streams and forces exit 0. Right now it fails only because `source src/total.sh` cannot find the file, which is a setup failure, not a check of the behavior. I ran it in a scratch copy against a stub where `total 100 BOGUS` prints `100` to stdout and exits 0. It passed, so AC2 is effectively untested.

What I would change: rewrite `bogus.test` to capture stderr and the exit status separately. Assert that the exit status is non-zero and stderr is non-empty. Ideally also assert that stdout carries no total. Drop the trailing `true`.

Other checks:
- Recorded hashes in `spec.json` match both files (`git hash-object`).
- `testing.md` promises one test per criterion and `test-report.md` names both files. Both exist, and nothing was recorded without being promised. The promise behind `bogus.test` ("proves an unknown code is refused") is not kept, because the test proves nothing.
- Drawings: `architecture.excalidraw` and `program.excalidraw` are architecture and program diagrams, each a single placeholder rectangle. Neither is a UI mockup, so there are no `M` rows.

Tests the owner should read:
1. `tests/bogus.test`: the whole file (3 lines). This is the defect.
2. `tests/discount.test`: a sound reference for how the AC2 test should assert.

## Coverage

| ID | Status | Test | Why |
|----|--------|------|-----|
| AC1 | covered | tests/discount.test | Asserts stdout of `total 100 SAVE10` equals `90`. It fails now because `total` is not defined, and it also fails against a stub that ignores the code (`got '100'`). |
| AC2 | missing | tests/bogus.test | Ends with `; true` and sends stdout and stderr to `/dev/null`, so it checks neither the stderr message nor the non-zero exit. It fails today only because `src/total.sh` is missing (a setup error), and it passes against a stub that accepts BOGUS and exits 0. |
