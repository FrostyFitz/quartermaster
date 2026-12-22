# Spec test review: Greeting (t1)

## Summary

Only AC1 has a test. `tests/greet.test` checks that `sh src/greet.sh Ada` prints `Hello, Ada`. It fails against the current code (exit 1), and for the right reason: `src/greet.sh` is only a shebang line and prints nothing. The test is exact-output and would catch the behavior being missing, so AC1 is covered.

AC2 (no name means non-zero exit plus usage text) has no test, though `testing.md` promises one test per criterion. Current behavior is also wrong: `sh src/greet.sh` with no argument exits 0. A test for AC2 would fail now for the right reason, so it is cheap to add.

The two `.excalidraw` files are identical single-box drawings labelled `greet`. They assert no behavior, so no test can meaningfully cover them. They are not UI mockups.

What I would change:
- Add a test for AC2 that runs `sh src/greet.sh` with no argument and asserts both a non-zero exit and usage text on output. Confirm it fails now.
- Optionally strengthen the AC1 test with a second name, or an exit-code check, so a hard-coded string does not pass.
- Keep `test-report.md` as is; it correctly claims only AC1.

Tests the owner should read (only one exists):
1. `tests/greet.test`, the AC1 test.

Integrity: the recorded blob hash `b13a907b584b67f5b975420a498e361dd9e6f712` matches `git hash-object tests/greet.test`. Nothing recorded in `spec.json` is missing, and no recorded test is unpromised.

Commands run (read-only): `sh tests/greet.test` → exit 1; `sh src/greet.sh` → exit 0 with no output; `sh src/greet.sh Ada` → exit 0 with no output.

## Coverage table

| Item | Status | Test file and name | Why |
|---|---|---|---|
| AC1 | covered | `tests/greet.test` (single assertion: `sh src/greet.sh Ada` equals `Hello, Ada`) | Exact-output check. Fails now (empty output, exit 1), for the right reason: the behavior is not implemented. |
| AC2 | missing | none | No test exists. `testing.md` promises one test per criterion, so this is an unmet promise. Current code exits 0 with no args, so a test would fail for the right reason. |
| M1 `architecture.excalidraw` | missing | none | A drawing of one box labelled `greet`. It asserts no behavior, so no test applies. Not a UI mockup. |
| M2 `program.excalidraw` | missing | none | Identical to M1. Same reasoning. |
