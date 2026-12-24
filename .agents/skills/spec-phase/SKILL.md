---
name: spec-phase
description: >-
  Agent-only procedure for the spec phase every ship task runs before implementing.
  Load as the worker before changing project code on a ship task (your brief's "Spec phase" section says so), and as the supervisor on a `needs-decision` keyed `spec-approval`, `tests-approval` or `test-change`, on any note beginning "Spec feedback for task", "Critique requested for spec" or "The owner started a new spec", on a contributions wake for a spec's review pull request, and when a spec approval is answered.
user-invocable: false
metadata:
  internal: true
---

# Spec phase

Every ship task gets a written spec, a unit-testing section, an architecture diagram and a program diagram approved by the captain before any implementation, even a small fix.
Once the spec is approved the worker builds the unit tests first, and the captain approves those too before any implementation.
Scouts produce knowledge, not builds, so they skip it.
`docs/specs.md` owns the files and the deck page, `bin/fm-spec.sh` owns the mechanics, and this skill owns the order of steps and who does each.

## Worker steps

Run `fm-spec.sh` from the firstmate root as `FM_HOME=<home that holds your steering inbox> <root>/bin/fm-spec.sh ...`; the files land in `<home>/data/<task-id>/spec/`.

1. After setup and any investigation, run `fm-spec.sh init <task-id> --title "<title>" --project <project>`.
   When the captain started the spec in the deck, `data/<task-id>/spec/` already exists and `init` adopts it, keeping the captain's title, project and files; the next step then completes it instead of starting blank.
2. Replace every `TODO(spec)` in the spec and the two drawings, keeping any text and drawing the captain already wrote.
   `spec.md` says what changes, why, the acceptance criteria and what stays out of scope.
   `testing.md` is required: the unit tests this change needs and what each one proves, so the captain can judge them before they exist.
   When unit tests genuinely do not apply (a docs-only or content change), its first line is `N/A: <reason>`; the captain approves that like any other content, and a bare `N/A` is refused.
   `architecture.excalidraw` shows the parts of the system the change touches and how they connect.
   `program.excalidraw` shows the modules, functions or calls inside the change.
   Diagrams are freehand Excalidraw scenes, never Mermaid: write the few hand-written fields `docs/specs.md` lists under "Diagrams", and the page fills in the rest.
   When another picture helps, add any number of further `<id>.excalidraw` files in the same folder, naming and ordering them in `diagrams.json`.
   The captain may edit any file in the deck while you work, so re-read a file before you rewrite it.
3. Find the task's issue (a GitHub issue, or an Azure DevOps work item for an Azure DevOps project), or create one first when the task has none, using `gh-axi` or `az boards` (read current help for flags).
   A GitHub filing names its repository with `--repo`, with `FM_UPSTREAM_ISSUE=1` in front when that is quartermaster itself (`docs/issue-guard.md`).
   Record it with `fm-spec.sh issue <task-id> <url>`, or `none` when the project has no issue tracker.
4. Run `fm-spec.sh check <task-id>`, then, when `fm-spec.sh repo <project>` prints a repository, run `fm-spec.sh publish <task-id>` to open or update the spec's review pull request (it prints the URL; a spec marked local, or a project with no repository, prints that and does nothing).
   Then run `fm-spec.sh comment <task-id>` and run the posting command it prints on stderr, which attaches every drawing to the issue comment as an image.
   Re-post it as a new comment after a revision.
5. Append `needs-decision [at=<epoch>] [key=spec-approval]: spec ready for approval in the deck's Spec page` and end your turn.
6. Do not touch project code until a steering message says the spec is approved.
   A message carrying an owner edit or comment means: re-read the spec and every drawing, revise them, repeat steps 3-5 (the same `spec-approval` key is fine), and wait again.

## Worker steps: with an external spec tool

When `fm-spec.sh init` writes `tool-instructions.md` in the spec folder, the project names an external spec tool (`docs/specs.md` "External spec tools").
Replace step 2's `spec.md` writing with that file's steps; `testing.md`, the two drawings and the issue (step 3) stay yours as written.
Send every question the tool would ask its human partner through `needs-decision`, and treat its own sign-off as replaced by the owner's approval in the deck.
Commit the tool's files in your worktree and run `fm-spec.sh adopt <task-id>` before step 4's `check`; run `adopt` again after every revision, because `request` refuses a covered file that differs from the adopted one.
A `check` that stops after three passes means: report `needs-decision` keyed `spec-approval` naming what remains, and stop revising; the supervisor's `fm-spec.sh request <task-id>` then holds the approval naming the failing checks.
After the build run `fm-spec.sh check-build <task-id>` and fix what its command checks report; a covered file listed as changed after approval is reported, not blocked.

## Worker steps: tests first

When the spec says `N/A`, skip this section and implement.
Otherwise, once approval arrives, write only the unit tests `testing.md` promised, before any implementation, and expect them to fail (red).

1. Commit the tests in your worktree, then write `data/<task-id>/spec/test-report.md`: the list of tests, the file each is in, and what each one proves.
   Say plainly which are expected to fail and why.
2. Run `fm-spec.sh tests <task-id> <test-file>...`.
   It records each file's committed content (a git blob id) in `spec.json` and refuses an uncommitted or modified file, a missing report, or a spec that says N/A.
3. Run `fm-spec.sh comment <task-id>` and post it again; it now carries a "Tests built" section with the report and the recorded files.
4. Append `needs-decision [at=<epoch>] [key=tests-approval]: unit tests ready for approval in the deck's Spec page` and end your turn.
   A steering message carrying an owner comment means: revise the tests and report, run `fm-spec.sh tests` again (free until the owner approves), post again, and wait again.
5. Implement only after a steering message says the tests are approved.

## Worker rules: approved tests are the owner's

- Never weaken, delete, skip or rewrite an approved test, or change what it asserts, to make it pass.
  A failing approved test means the code is wrong, until the owner says otherwise.
- When an approved test really is wrong or must change, stop: append `needs-decision [at=<epoch>] [key=test-change]:` naming the test and why, and wait for the owner's answer through Quartermaster.
  Only after a steer that carries the owner's OK, change the test, commit it, and run `fm-spec.sh tests <task-id> --amend "<why, in the owner's words>" <test-file>...`; the amendment is logged in `spec.json`.
  An amend keeps every approved test it does not name; to retire one the owner agreed to drop, add `--drop <test-file>` (repeatable).
- New tests beyond the approved ones are fine; they are not locked until you record them.
- Run `fm-spec.sh verify-tests <task-id>` before reporting done and after every no-mistakes round.
  It exits non-zero and names each approved test file that changed or vanished.
  The `done:` gate (`fm_dod_accept_ship_done`) runs it too, so a changed approved test blocks the report whatever you intended.
- No-mistakes fix rounds: its fix agent edits whatever a finding points at, tests included, and the project's `protected_paths` is static and cannot name this task's files.
  So pass `--instructions` on every `respond --action fix` naming the recorded test files as read-only and saying a failing approved test is the code's fault, run `verify-tests` after each round before answering the next gate, and treat a changed approved test as the `test-change` decision above, never as something to approve through.

## Supervisor steps

- On a note beginning "The owner started a new spec", the captain began a spec in the deck's Spec page and wants a worker on it; the draft already sits in `data/<task-id>/spec/`.
  File the backlog item with exactly that task id as the ship item for the named project (`fm-tasks-axi.sh add <task-id> "<title>" --kind ship --repo <project>`), and create the issue from the draft with `gh-axi` or `az boards`, using the description and spec text.
  A GitHub filing names its repository with `--repo`, with `FM_UPSTREAM_ISSUE=1` in front when that is quartermaster itself (`docs/issue-guard.md`).
  Then dispatch as for any ship task, with the draft's description and any spec text in the brief's `## Captain's intent` and a note that the spec phase adopts the draft.
  The worker records the issue itself, so do not run `fm-spec.sh issue`; the captain may keep editing the draft meanwhile.

- On a `needs-decision` keyed `spec-approval`, run `fm-spec.sh request <task-id>` (with this home's `FM_HOME`).
  It holds one captain task with an Approve spec button, which the deck's Spec page and Waiting page both answer.
  Tell the captain the spec is ready, naming the project and the issue link, then follow `captain-hold-lifecycle`; the worker stays parked.
  A revised spec re-uses the open hold, so tell the captain it was revised instead of requesting again.
- When the approval answer arrives (a deck note beginning "The owner answered the decision held on backlog item <task>-spec-approval"), steer the worker with `fm-send` and `--resolve-key spec-approval`: the spec is approved.
  When `testing.md` says N/A, start implementing; otherwise tell it to write, record and publish only the unit tests, with no implementation until the tests are approved.
  Never start or steer implementation before that answer.
- On a `needs-decision` keyed `tests-approval`, run `fm-spec.sh request <task-id> --tests`.
  It holds `<task-id>-tests-approval` with an Approve tests button on the same deck pages; tell the captain the tests are ready, then follow `captain-hold-lifecycle`.
  When the previous tests hold closed without Approve tests (a reply asking for changes, a drop), the same command opens a fresh hold (`<task-id>-tests-approval-2`, and so on) for the revised tests; once the tests are approved it refuses.
  When the answer arrives (a note about that hold), steer with `fm-send` and `--resolve-key tests-approval`: on Approve tests the tests are approved, implement; on any other answer relay the captain's words and have the worker revise the tests.
- On a `needs-decision` keyed `test-change`, run `fm-spec.sh request <task-id> --test-change --reason "<plain words>"`, with the reason written by you in the captain's terms and never the worker's raw text.
  It holds `<task-id>-test-change` with Allow and Show me first buttons, and the deck then hides the worker's raw question; follow `captain-hold-lifecycle`.
  Steer the worker to change the test only after the captain says yes, and quote their words so the worker can pass them to `--amend`.
- On a note beginning "Spec feedback for task <task-id> (unit tests", relay it the same way: revise the tests, record again, wait again.
- Before reporting a PR ready, read `tests.amendments` in `spec.json`; when approved tests were amended, say so with the reasons.
- On a note beginning "Critique requested for spec <task-id>", the captain wants an independent, advisory critique before approving (`docs/specs.md` "Critique").
  Create the marker `data/<task-id>/spec/critique.working`, then dispatch a short read-only scout-style worker on a different model from the spec's own worker where available, otherwise Sonnet, never Opus.
  Its brief names the spec folder, asks it to read `spec.md`, `testing.md` and the drawings and write concise findings (gaps, risks, missing acceptance criteria, each with why) to `critique.md`, delete `critique.working` last, and change nothing else.
  The critique never approves, blocks or answers anything; do not relay it to the spec's worker unless the captain asks for changes.
- On a note beginning "Spec feedback for task <task-id>", relay its text to the worker as a steer: revise, re-publish, wait again.
  The hold stays open; do not answer it for the captain.
- With a tool, the same note means the worker edits the tool's files and runs `adopt` again; the Critique's scout reads the covered files its note names, and the proof strip on the Spec page only shows that a step ran.
- A spec with a review pull request (`review` in `spec.json`, `docs/specs.md` "Spec repository") is registered with the contributions check under its task id.
  On a contributions wake for that URL, a reviewer's comment is spec feedback: relay it to the worker as "Spec feedback for task" does, and never treat the pull request as the ship's own.
  When it was merged, run `fm-spec.sh settle <task-id>`; it closes the spec-approval hold once (the merge is the approval), then continue as for any answered approval.
  Closed without merging is not an approval; leave the hold open.
- A spec hold that was answered another way, or dropped, is the captain's call: read the recorded words, and steer the worker accordingly rather than requesting a new hold.
  A tests hold closed without Approve tests is the exception: once the worker revises the tests and asks again, `request --tests` opens a fresh hold.

## Reviews: supervisor steps

`docs/specs.md` "Reviews" owns what the test review and conformance review are; these are the dispatch steps.
Reviewers are read-only scout-style workers on a different model from the builder, dispatched like the Critique; give each its skill by name and its spec folder.
Check the switch first with `fm-spec.sh test-review <task-id> status` (or `conformance`); a review that is off is never dispatched.

- `fm-spec.sh request <task-id> --tests` exiting 4 means the test review has not run: run `fm-spec.sh test-review <task-id> start`, dispatch a reviewer with the `spec-test-review` skill, record its report with `fm-spec.sh review <task-id> test --reviewer <its task id> --file <report>` (add `--session`), then request again.
  When no reviewer can run, record `--unavailable "<reason>"` and request again; the page says Not reviewed.
  Exit 4 while the review is working means wait.
- At most one builder revision follows a test review.
  At a cap, run `fm-spec.sh request <task-id> --review-cap test` and follow `captain-hold-lifecycle`; run `fm-spec.sh grant <task-id> test` only after the captain allows one more round.
- When a ship reports a pull request and the conformance review is on, run `fm-spec.sh conformance <task-id> start --head <sha> --status-repo <owner/repo>`, dispatch a reviewer with the `spec-conformance-review` skill, and record its table with `fm-spec.sh review <task-id> conformance --reviewer <its task id> --head <sha> --file <report> --status-repo <owner/repo>`.
  Publish the report to the captain through `review-publishing` with one question per High item: fix it, accept it, or defer it.
  After a fix, re-review only what changed: the same command with the new `--head`, `--since <previously reviewed sha>` and `--repo <worker copy holding both>` (this counts a fix round).
  `--since` must be the last reviewed head, and every item whose files changed since then needs a fresh row.
  Each Medium item is also fixed or listed as a difference with `as-built`.
  Fix means steer the worker; accept or defer means `fm-spec.sh as-built <task-id> <item> accepted|deferred --note "<their words>"` (a deferral also needs `--issue <url>`), which clears the block.
  Put `as-built.md` in the pull request description.
- Conformance caps work the same way (`--review-cap conformance`, then `grant`).
- When the answer to a cap is Accept as they stand or Stop, run `fm-spec.sh cap-choice <task-id> test|conformance accept|stop`.
