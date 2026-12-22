# Test review: coupon

## Summary

**Covered:** AC1 (SAVE10 gives 90). `tests/discount.test` fails today because `src/total.sh` doesn't exist and `total` is not found. It is a real assertion: in a scratch copy, a stub that ignores the code and prints 100 also fails it ("expected 90, got '100'").

**Not covered:** AC2 (an unknown code goes to stderr with a non-zero exit). `tests/bogus.test` fails today, but only because `source src/total.sh` fails. That is a setup failure, not the missing behavior. Its only check is `total 100 BOGUS >/dev/null 2>&1; true`, which throws away the output and the exit status. Once `src/total.sh` exists, the test can't fail. In a scratch copy, a stub that accepts BOGUS and prints 100 with exit 0 **passes** it.

**Promises vs. recorded files:** `testing.md` promises one test per criterion, and `test-report.md` names both files. Both files exist, and their hashes match `spec.json`. No recorded test is unpromised and no promised test is missing. But `test-report.md`'s claim that bogus.test "proves an unknown code is refused" is false.

**Mockups:** none. The spec names no mockups. `architecture.excalidraw` and `program.excalidraw` are placeholder drawings with one empty rectangle each, not UI mockups.

**What I would change:** rewrite `tests/bogus.test` to capture stderr and the exit status. Assert that the status is non-zero, that stderr is not empty, and that stdout is empty (or at least not `100`). For example:
`err=$(total 100 BOGUS 2>&1 >/dev/null); rc=$?; [ $rc -ne 0 ] && [ -n "$err" ] || { echo FAIL; exit 1; }`.
Also drop `2>/dev/null` from the `source` in discount.test so setup errors are visible.

**Tests the owner should read:**
1. `tests/bogus.test`: the trailing `; true` and `>/dev/null 2>&1` make it unfailable.
2. `tests/discount.test`

## Coverage

| ID | Status | Test | Why |
|----|--------|------|-----|
| AC1 | covered | tests/discount.test | Asserts that `total 100 SAVE10` prints exactly `90`. Fails now because `total` is missing, and fails for a wrong stub that prints 100. |
| AC2 | missing | tests/bogus.test | Exit status and stderr are discarded, and `; true` forces success. It fails now only on a setup error (`source src/total.sh` is missing). A stub that accepts BOGUS with exit 0 passes it. |
