# Test review: Coupon codes (coupon)

## Summary

**Well covered:** AC1 (`total 100 SAVE10` prints 90). `tests/discount.test` checks the exact output and fails now for the right reason: `src/total.sh` doesn't exist yet, so `total` prints nothing (`FAIL: expected 90, got ''`).

**Not covered:** AC2 (an unknown code is refused). `tests/bogus.test` can't catch a broken implementation. Its second line is `total 100 BOGUS >/dev/null 2>&1; true`, so once `src/total.sh` exists the test always exits 0. It throws away stderr, ignores the exit status, and checks nothing. It fails today only because the source file is missing (`FAIL: total is not implemented`), which is a setup failure, not a test of the behavior. An implementation that accepts BOGUS, prints 100 and exits 0 would pass.

**What I would change:** Rewrite `tests/bogus.test` so it asserts both parts of AC2. Capture stderr and require it to be non-empty, and require a non-zero exit status, e.g. `if err=$(total 100 BOGUS 2>&1 >/dev/null); then echo "FAIL: exit 0"; exit 1; fi; [ -n "$err" ] || { echo "FAIL: no stderr"; exit 1; }`. Then record it again. Also consider checking that `total 100 SAVE10` writes nothing to stderr, which is optional.

**Promised vs recorded:** `testing.md` promises one test per criterion, and `test-report.md` names `tests/discount.test` and `tests/bogus.test`. Both exist and both are listed in `spec.json`, and their git blob hashes match the recorded ones. No test is promised but missing, and no recorded test is unpromised. However, `test-report.md`'s claim that `tests/bogus.test` "proves an unknown code is refused" is false.

**Mockups:** None. The spec folder has two drawings, `architecture.excalidraw` and `program.excalidraw`. Each is a single box labelled `total.sh`, so neither is a UI mockup and there are no M rows.

**Tests the owner should read:**
1. `tests/bogus.test`: the `; true` makes it unable to fail.
2. `tests/discount.test`

## Coverage

| Item | Status | Test | Why |
|---|---|---|---|
| AC1 `total 100 SAVE10` prints 90 | covered | `tests/discount.test` | Compares stdout to `90` exactly. Run now, it fails because the behavior is missing (`FAIL: expected 90, got ''`), not because of a typo or a setup error. A wrong discount or a missing function would also fail it. |
| AC2 `total 100 BOGUS` prints an error to stderr and exits non-zero | missing | `tests/bogus.test` (does not count) | The assertion line ends in `; true` and sends stdout and stderr to /dev/null, so it can't fail once `src/total.sh` exists. It fails now only because sourcing the missing file fails, which is a setup failure. Nothing checks stderr or the exit code. |
