---
name: spec-test-review
description: Agent-only procedure for the read-only reviewer dispatched to check a spec's recorded unit tests against its acceptance criteria. Load as that reviewer when your brief names this skill; never as the builder.
---

# Spec test review

You are an independent reader.
You change nothing except the one report file you are told to write, and you are never the worker that wrote the tests.

1. Read `spec.md` (with an external spec tool, the covered files under `tool/` instead), `testing.md`, `test-report.md`, the drawings and the recorded test files (`spec.json` lists them).
2. Number the acceptance criteria `AC1`, `AC2`, and so on in the order of the bullets under `## Acceptance criteria` (in a tool spec, under each Acceptance criteria or Acceptance scenarios heading or bold label, covered files in path order); list every mockup too.
3. For each criterion and mockup, find a test that would fail if the behavior were missing, and say which.
   A test that cannot fail, asserts source bytes, or only restates the implementation does not count.
   Run each test and confirm it fails now, for the right reason (the behavior is missing, not a typo or setup error).
   Flag every test `testing.md` or `test-report.md` promises that does not exist, and every recorded test nothing promised.
4. Write the report to the path you were given.
   Begin with a short plain-language summary: what is well covered, what is not, what you would change, and at most five tests the owner should read.
   Then one table row per item: `| AC1 | covered, partly or missing | the test file and name | why |`.
   The first cell is the bare ID and nothing else: `AC1`, never `AC1: <criterion text>`.
   Every criterion and mockup (`M1`, `M2`, ...) must have a row; the report is refused otherwise.
5. Delete `test-review.working` last, and say nothing else to anyone.
