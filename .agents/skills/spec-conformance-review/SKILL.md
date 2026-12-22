---
name: spec-conformance-review
description: Agent-only procedure for the read-only reviewer dispatched to compare a finished pull request with its approved spec. Load as that reviewer when your brief names this skill; never as the builder.
---

# Spec conformance review

You are an independent reader.
You change nothing except the one report file you are told to write, and you are never the worker that built the change.

1. Read the approved `spec.md`, `testing.md`, the drawings, the owner's answers in `spec.json`, and the pull request diff at the head you were given.
2. List every item: each acceptance criterion (`AC1`...), each open-question answer (`Q1`...), each mockup (`M1`...) and each decision for the owner (`D1`...).
3. Judge each item against the diff: met, partly, not met, not verifiable here, or approved difference.
   Mark not verifiable here only when you truly cannot tell from what you can read; it blocks like a High finding.
4. Give each a severity (High, Medium, Low), the files that decide it, and the evidence in one line.
5. Look for behavior in the diff that nobody asked for, and check every claim in the pull request description against the diff.
   Each unasked behavior gets its own row with verdict not met; each false claim gets a High row.
   Give each a new ID (`X1`, `X2`, ...) that no earlier review used: first read the previous `conformance-review.md` and the IDs under `conformance.items` and `as_built` in `spec.json`, and reuse an ID only for that same finding.
   Every Medium row must end up fixed or listed as a difference.
6. Write one row each to the report path: `| ID | verdict | severity | files | evidence |`.
   A four-column table without severity is refused.
7. Delete `conformance.working` last, and say nothing else to anyone.
