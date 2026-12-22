# Test review: Coupon codes

## Summary

**Well covered:** AC1 (SAVE10 → 90). `tests/discount.test` runs `total 100 SAVE10` and checks the output is exactly `90`. Right now it fails for the right reason: `total` does not exist, so the output is empty (`FAIL: expected 90, got ''`).

**Not covered:** AC2 (an unknown code is refused). `tests/bogus.test` cannot fail once `src/total.sh` exists. It runs `total 100 BOGUS >/dev/null 2>&1; true`, so the trailing `true` always makes it exit 0. It never checks the exit status or anything on stderr. Right now it fails only because of a setup problem: the source file is missing (`FAIL: total is not implemented`). That is not the refusal behavior the criterion asks for. An implementation that prints `90` for any code would pass it.

**What I would change:** rewrite `tests/bogus.test` so that it:
- runs `total 100 BOGUS`, capturing stdout and stderr separately;
- fails if the exit status is 0;
- fails if stderr is empty;
- ideally also fails if stdout holds a number, such as a discounted or full price.

Other checks:
- **Promised vs recorded tests:** `testing.md` promises one test per criterion, and `test-report.md` names `tests/discount.test` and `tests/bogus.test`. Both files exist and both are recorded in `spec.json`. No promised test is missing, and no recorded test is unpromised.
- **Recorded hashes:** both match the files on disk (`2f4d566…`, `b529764…`).
- **Mockups:** the spec has none. The two drawings, `architecture.excalidraw` and `program.excalidraw`, are structure diagrams with a single `total.sh` box. They are not UI mockups, so there are no M rows.

**Tests the owner should read:**
1. `tests/bogus.test`: the `; true` on line 2 makes it pass unconditionally.
2. `tests/discount.test`

## Coverage

| Item | Status | Test | Why |
|------|--------|------|-----|
| AC1: `total 100 SAVE10` prints 90 | covered | `tests/discount.test` | Asserts the stdout of `total 100 SAVE10` is exactly `90`. Fails now with `expected 90, got ''` because `total` is missing, which is the right reason. Recorded hash matches. |
| AC2: `total 100 BOGUS` prints an error to stderr and exits non-zero | missing | `tests/bogus.test` (does not count) | `total 100 BOGUS >/dev/null 2>&1; true` discards stderr and forces exit 0, so it checks neither the stderr message nor the non-zero exit. Once `src/total.sh` exists, it passes no matter how `total` handles BOGUS. Its current failure (`total is not implemented`) is a setup error, not the missing behavior. |
