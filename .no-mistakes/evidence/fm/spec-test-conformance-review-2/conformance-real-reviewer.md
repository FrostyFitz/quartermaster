# Conformance review: Coupon codes (coupon)

Head 6a745bc1f1948042dbb9d479aa60143e0463f26c against origin/main (b4aa075). There was no earlier `conformance-review.md`, and `spec.json` has no `conformance.items` or `as_built`, so all X IDs here are new. `spec.json` records no owner answers or owner decisions, so there are no Q or D rows. The two drawings (`architecture.excalidraw`, `program.excalidraw`) are each a single box labelled `total.sh`. Neither is a mockup, so there are no M rows.

| ID | verdict | severity | files | evidence |
|---|---|---|---|---|
| AC1 | met | Low | src/total.sh, tests/discount.test | `total 100 SAVE10` printed `90` and exited 0. `$((100*9/10))` is 90. |
| AC2 | not met | High | src/total.sh, tests/bogus.test | `total 100 BOGUS` printed `100` to stdout, wrote nothing to stderr and exited 0. The `else echo "$1"` branch accepts any code. `tests/bogus.test` ends in `; true`, so it passes anyway, as test-review.md warned. |
| X1 | not met | Medium | src/total.sh | Nobody asked for an unrecognised code to fall back silently to the full price. The `else` branch treats every code other than SAVE10 the same as giving no code. |
| X2 | not met | Low | src/total.sh | Nobody asked for the discount to round down with integer arithmetic. `total 99 SAVE10` printed `89` (89.1 truncated). The spec does not say how to round. |
| X3 | not met | High | src/total.sh | The PR description says it "refuses unknown codes", which is false. No code path writes to stderr or exits non-zero, and `total 100 BOGUS` exits 0 with `100`. |
