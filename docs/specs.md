# Specs

Every ship task writes a spec before it implements: what changes, why, and the acceptance criteria, the unit tests it needs, plus freehand diagrams: an architecture and a program drawing, and as many more as help.
The captain reads and edits it on the deck's Spec page, the worker edits the same files, and nothing is built until the captain approves.
Scouts produce knowledge rather than builds, so they have no spec phase.

This page owns the files, the diagram format and the approval path.
[`bin/fm-spec.sh`](../bin/fm-spec.sh) scaffolds and checks them, [`deck/README.md`](../deck/README.md) owns the page, and the agent-only `spec-phase` skill owns the order of steps between worker and Quartermaster.

## The phase

1. The worker finishes setup and any investigation, then runs `fm-spec.sh init` and fills in the spec and the two required drawings.
2. It finds the task's GitHub issue (or Azure DevOps work item), creating one when there is none, records it with `fm-spec.sh issue`, and posts `fm-spec.sh comment` on it.
3. It reports `needs-decision` keyed `spec-approval` and stops.
4. Quartermaster runs `fm-spec.sh request`, which holds one captain task, `<task-id>-spec-approval`, with an `Approve spec` button.
5. The captain edits and reads on the Spec page, then either approves or asks for changes.
   Approving closes the held task through `bin/fm-captain-hold.sh answers`, the same keyed-answer path every other channel feeds, and files a note so Quartermaster tells the worker to go on: to the unit tests, or straight to implementing when the unit-testing section is N/A.
   Asking for changes files a note carrying the captain's comment, and Quartermaster steers the worker to revise and publish again.
   The held task stays open until the captain approves.
6. Once the spec is approved, the worker writes the unit tests first (they are expected to fail), records them with `fm-spec.sh tests`, posts them back, and reports `needs-decision` keyed `tests-approval`.
   Quartermaster runs `fm-spec.sh request --tests`, which holds `<task-id>-tests-approval` with an `Approve tests` button, and the captain approves or asks for changes the same way.
   Only the `Approve tests` answer approves them: when that hold closes any other way (a reply asking for changes, a drop), the revised tests go to the captain on a fresh hold, `<task-id>-tests-approval-2` and so on.
   The worker implements only after that second approval.

## Unit testing

Every spec has a required unit-testing section in `testing.md`: which unit tests the change needs and what each one proves.
The New spec form and the Spec page both have the box, and a new spec cannot be created without it.
`fm-spec.sh check` refuses a spec whose section is missing, empty or still the starter.
When unit tests do not apply, such as a docs-only or content change, the first line is `N/A: <reason>`.
The captain approves that with the spec, a bare `N/A` is refused, and an N/A spec skips the tests-first step.
A spec written before this section existed has no `testing.md` and fails `check` until one is added; its approved tests are not enforced.

The worker's report is `test-report.md`: the tests, the file each is in and what each proves.
`fm-spec.sh tests <task-id> <test-file>...` records each committed, unmodified file in `spec.json` under `tests.files` as its git blob id, and refuses anything else.
The Spec page shows the report and the recorded files under Tests built, and `fm-spec.sh comment` posts the same on the issue.
The tests' approval is its own hold, `<task-id>-tests-approval`, whose revision covers the unit-testing section, the report, the recorded files and any [test review](#reviews), so the captain approves what they read.

### Approved tests are locked

An approved test is the owner's statement of intent.
The worker never weakens, deletes, skips or rewrites one to make it pass; a failing approved test means the code is wrong until the owner says otherwise.
When one must change, the worker reports `needs-decision` keyed `test-change`, Quartermaster runs `fm-spec.sh request <task-id> --test-change --reason "<plain words>"`, which holds `<task-id>-test-change` with `Allow` and `Show me first` buttons (the reason is Quartermaster's, never the worker's raw text), and only after the captain agrees does the worker change the test and record it again with `fm-spec.sh tests <task-id> --amend "<why>" <test-file>...`.
An amend merges: the named files get their new blobs (or are added) and every other approved test stays recorded, so naming only the changed file is safe.
To retire an approved test, add `--drop <test-file>` (repeatable, only with `--amend`); it must name a recorded test and the record may not end up empty.
The amendment is logged in `tests.amendments` and its reason is shown on the Spec page; any dropped files are listed in `spec.json` and in the `verify-tests` output (not on the Spec page), and Quartermaster says so when it reports the PR ready.

`fm-spec.sh verify-tests <task-id>` compares each recorded file's committed content at `HEAD` with what the owner approved, naming each one that changed or vanished.
It also fails when tests are required but were never recorded, never put to the owner, still waiting for approval, or closed without `Approve tests`.
The worker runs it before reporting done and after every no-mistakes round, and the `done:` gate (`fm_dod_accept_ship_done`, behind `fm-crew-state.sh` and `fm-pr-check.sh`) runs it too, so a `done:` on a branch whose approved tests changed is blocked with the reason.
No-mistakes's `protected_paths` is a static list read from the default branch, so it cannot name one task's files.
The worker therefore tells each fix round to treat the recorded files as read-only and checks afterwards, and a project may add its test directory to its own `protected_paths` for extra protection.

## Starting a spec from the deck

The captain does not have to wait for a worker.
New spec on the Spec page takes a registered project, a title, a description and the required unit-testing section, and optionally the spec text and any number of drawings, using the same editors as a spec page.
Creating it runs `fm-spec.sh draft`, which writes the files below with `"draft": true` in `spec.json`, then the deck saves what the captain entered into them.
The draft shows in the list at once, opens on its own Spec page, and stays editable and live-synced.
The deck then files one inbox note, in the shape of Radar's queue note, naming the title, project, task id and the draft's folder, quoting the description (cut at 1,500 characters; the full text is in the draft's `description.md`), and asking Quartermaster to start a worker.
When that note cannot be filed the draft is still saved, and the New spec page stays open with the warning and a link to the draft instead of opening it.
The deck files no work itself, and the task id is a slug of the title (`-2`, `-3` when taken).

Quartermaster's steps on that note are in the `spec-phase` skill.
The worker's `fm-spec.sh init <task-id>` then adopts the draft instead of refusing: the captain's title, project, text and drawings stay, starter files are written only where a file is empty or missing, and the draft flag is cleared.
Anything still marked `TODO(spec)` is the worker's to complete, and `check` refuses the spec until it is.

## What is on disk

```text
data/<task-id>/spec/
  spec.json                 schema qm-spec.v1: task, title, project, issue, decision, tests_decision, tests (files, amendments), draft (only while a deck-started spec waits for a worker), and the review switches and records
  spec.md                   the spec, markdown
  testing.md                the unit-testing section (required), or N/A: <reason>
  description.md            only for a deck-started spec: the captain's New spec description, in full
  test-report.md            the worker's tests-first report: each test, its file, what it proves
  architecture.excalidraw   the architecture-level drawing (required)
  program.excalidraw        the program-level drawing (required)
  <id>.excalidraw           any further drawings, one file each
  diagrams.json             optional: {"order": [ids], "titles": {id: name}}
  critique-request.json     written by the deck's Critique spec button: {requested_at, rev}
  critique.working          empty marker Quartermaster creates when it dispatches the critic; the critic deletes it
  critique.md               the critic's findings, markdown
  tool-instructions.md      only with an external spec tool: the worker's steps, written by init
  tool/                     only with an external spec tool: the files fm-spec.sh adopt copied
  test-review.md            the test reviewer's summary and criterion table; test-review.working marks it running
  conformance-review.md     the conformance reviewer's table, bound to a pull request head; conformance.working marks it running
  as-built.md               the differences the owner accepted or deferred
  post/                     written by fm-spec.sh comment: the SVGs and comment.md it posts
```

`spec.json` is written by `fm-spec.sh` only.
The content files are edited by the worker (directly, as ordinary files) and by the captain (through the deck), and each side's change shows on the other's page within a few seconds with no reload.
The deck keeps no copy: every read goes to these files, and a save from the deck is refused when the file has changed since the page loaded it, so a worker's edit is never silently overwritten.
A refused save is held in the captain's browser until they take the worker's version or keep their own.

## Critique

While a spec awaits approval, the Spec page has a Critique spec button for an optional, advisory second opinion.
Pressing it records `critique-request.json` and sends Quartermaster one note whose first line is `Critique requested for spec <task-id>`; the deck starts no worker.
The `spec-phase` skill has Quartermaster dispatch a short read-only critic, which writes `critique.md` and deletes `critique.working`.
The page shows Critique requested (request only), Critique in progress (`critique.working` present) or Critique ready (`critique.md` written at or after the request), with the findings and when they were written, and says so when the spec changed after the request.
A new request replaces the previous critique, and is refused while one is requested or in progress.
Approve spec and Ask for changes are unaffected: a critique never approves or blocks anything.

## Reviews

Two optional, independent readers can check the work.
Neither is the worker marking its own work, and neither approves anything for the owner.

- **Test review** (on by default when the spec has unit tests).
  Before the owner is asked to approve the tests, a read-only reviewer on a different model checks that every acceptance criterion in `spec.md` (bullets under `## Acceptance criteria`, numbered `AC1`, `AC2`, and so on) and every mockup has a test that would fail without it.
  With an external spec tool the criteria are read from the adopted covered files instead: bullets under any Acceptance criteria or Acceptance scenarios heading or bold label, in path order.
  It writes `test-review.md`: a short summary first, then one `| ID | ... |` row per criterion and mockup.
  The summary shows at the top of Tests built, with the worker report beneath it; Approve tests covers the review, so a review or a test change after the owner looked changes the revision they approve.
  `fm-spec.sh request --tests` waits for it (exit 4 says what to do), and tests changed after a review make it stale.
  When no reviewer can run, `fm-spec.sh review <id> test --unavailable "<why>"` records that, and the page says Not reviewed.
- **Conformance review** (off by default).
  After the worker reports a pull request, a reviewer compares the diff with the approved spec, tests and drawings and writes `conformance-review.md` with one row per item: `| ID | verdict | severity | files | evidence |`.
  Items are the acceptance criteria, the open-question answers, the mockups and the decisions; verdicts are met, partly, not met, not verifiable here, and approved difference; severities are High, Medium and Low.
  Only the acceptance criteria (`AC`) and mockups (`M`) are completeness-checked; the answers and decisions rest on the reviewer's procedure.
  A not verifiable here criterion counts as High.
  The verdict is bound to the pull request head; a new head invalidates only the items whose files changed.
  An incremental re-review (`--since <last reviewed head> --repo <dir>`) needs a fresh row for each of those items.
  While a High item is open the worker's `done:` is refused (`fm-spec.sh verify-conformance`) and, best effort, the `quartermaster/conformance` commit status (`bin/fm-conformance-status.sh`) blocks the merge.
  The `done:` check reads the pull request head from the forge when it can, else the worker copy's HEAD.
  Limit: a push after `done:` carries no status and nothing checks it at merge.
  Each High is settled by the owner as fix it, accept it or defer it; `fm-spec.sh as-built <id> <item> accepted|deferred --note ...` records the difference in `as-built.md` (a deferral needs `--issue`), and that file goes into the pull request description.
  An acceptance or deferral covers only the verdict the owner saw; a later review with a different verdict reopens the item.

Each is switched by the first of: the spec (`fm-spec.sh test-review|conformance <id> on|off`, or the buttons on the Spec page), the project's registry entry (`test-review=on|off`, `conformance=on|off`), the home's `config/test-review` or `config/conformance-review` file holding `on` or `off`, and the default.
`fm-spec.sh reviews [<project>]` prints what applies and where it was set; a malformed value is refused with the file or entry named.
Switching a review on is the owner's advance request for that separate review, so no further ask is needed before dispatching it.

Hard caps stop loops: two test-review passes, one builder revision after a test review, three conformance reviews, two fix rounds after one.
At a cap `fm-spec.sh request <id> --review-cap test|conformance` holds one decision (accept as they stand, one more round, stop); `fm-spec.sh grant <id> test|conformance` records a round the owner allowed, counted separately.
`fm-spec.sh cap-choice <id> test|conformance accept|stop` records the other two answers: accept writes each open conformance finding into `as-built.md` as accepted, stop ends the reviews for the task; after either, that review no longer blocks the work. A cap choice is final for the task, whatever is pushed later.
A reviewer must not be the builder: the same task id or the same session id is refused.
`bin/fm-spec-review.py` owns the rules; the `spec-test-review` and `spec-conformance-review` skills are what the reviewers follow, and the `spec-phase` skill is what Quartermaster follows to dispatch them.

## Diagrams

Every diagram is a freehand drawing, never Mermaid: the drawing is easy to look at and to move around, which a generated text diagram is not.
A spec holds any number of them, up to 20, each its own `<id>.excalidraw` file with a lowercase id of letters, digits and dashes.
`architecture` and `program` are required and cannot be removed.
The architecture drawing shows the parts of the system the change touches and how they connect, and the program drawing shows the modules, functions or calls inside it.
Add more for anything else worth a picture, such as a screen layout or a data flow.

On the Spec page each diagram is a card with its name, an Excalidraw canvas, and buttons to move it up or down and remove it, and Add diagram makes a new one.
A worker adds a diagram by writing a file, and names or reorders them with `diagrams.json`.
The page lists diagrams in the `order` of `diagrams.json`, then `architecture` and `program`, then the rest A to Z.
A name comes from `titles`, else a built-in one (`Architecture`, `Program design`), else the id with its dashes as spaces.
Renaming or moving a diagram in the deck rewrites `diagrams.json`, and removing one deletes its file and its entry.
Each canvas keeps the live sync and stale-save refusal described above, per file.

The deck edits them with [Excalidraw](https://github.com/excalidraw/excalidraw) (`@excalidraw/excalidraw`, MIT, no key or watermark), chosen because its scene is plain JSON that a worker can read, write and diff.
It loads only when a spec page opens, and its fonts are served by the deck itself so the deck's content-security policy stays as it is.
The captain can export a PNG or SVG from a canvas menu.

Each file is one JSON object:

```json
{
  "type": "excalidraw",
  "version": 2,
  "elements": [
    { "type": "rectangle", "id": "app", "x": 300, "y": 0, "width": 160, "height": 70, "label": { "text": "App" } },
    { "type": "ellipse", "id": "idp", "x": 600, "y": 0, "width": 160, "height": 70, "label": { "text": "IdP" } },
    { "type": "arrow", "x": 460, "y": 35, "width": 140, "height": 0, "start": { "id": "app" }, "end": { "id": "idp" }, "label": { "text": "OIDC" } },
    { "type": "text", "x": 300, "y": 140, "text": "Free-standing note" }
  ]
}
```

A worker draws by writing this file.
Coordinates are pixels and y grows downward.
The worker does not hand-write the dozens of per-element defaults Excalidraw stores, because the page fills in whatever is missing.
The useful fields are `type` (`rectangle`, `diamond`, `ellipse`, `arrow`, `line` or `text`), `x`, `y`, `width` and `height`.
`label.text` puts text inside a shape or on an arrow.
`start` and `end` (`{ "id": "<element id>" }`) attach an arrow to shapes so it follows them, so give every shape an `id` you will refer to.
`strokeColor`, and `backgroundColor` with `"fillStyle": "solid"`, set colours.
When the captain draws, the deck rewrites the file with every field filled in and no deleted elements, so re-read it before changing it.
Do not put images in it; `files` is kept empty.
`fm-spec.sh check` refuses a spec whose architecture or program drawing is missing, empty or still the starter, and any `.excalidraw` file that is not JSON with `"type": "excalidraw"` and an `elements` array.

### Specs from before freehand diagrams

A spec written earlier may hold `architecture.mmd` and `program.mmd` (Mermaid) and a `canvas.excalidraw` Sketch.
The Sketch is simply a drawing named Sketch, so it opens, edits and posts like any other.
The Mermaid files are kept as they were and shown read-only under the drawings, are not required by `check`, are never posted, and are not offered for editing.
A worker asked to revise such a spec draws the same pictures in `architecture.excalidraw` and `program.excalidraw`.

### Posting the drawings

GitHub does not render Excalidraw, and a collapsed block of scene JSON is not a diagram a reader can look at.
`fm-spec.sh comment` therefore renders every drawing that has something on it to an SVG in `post/`, and writes `post/comment.md`: the spec text, then each drawing under its name as an image reference.
It adds no link to the deck, which listens only on this machine and so helps no reader of the issue.
It prints the markdown and, on stderr, the command to post it, which on GitHub is `gh-axi issue comment <n> -R <owner/repo> --body-file comment.md --attach ./<id>.svg ...` run from `post/`.
`--attach` uploads each file and rewrites its reference to the uploaded image, so the issue shows every drawing inline with nothing hosted by Quartermaster.
After posting, the same command runs `fm-spec.sh outdate`, which minimizes every earlier spec comment on the GitHub issue as outdated (GraphQL `minimizeComment`, classifier OUTDATED), so only the newest shows expanded.
It touches only comments that start with the `<!-- qm-spec:<task-id> -->` marker and share the newest one's author, and a failure is reported but never fails the post.
For a project with no issue tracker, or a forge without attachments such as Azure DevOps, the same markdown is posted and the SVG files left in `post/` are attached by hand.
Azure DevOps and other trackers are unchanged: their earlier spec comments stay as posted.

The renderer is [`bin/fm-spec-render.py`](../bin/fm-spec-render.py), using only the Python standard library, so a worker on any machine can post without a browser.
It draws a clean, readable version of the scene (shapes, bound and free arrows, labels, lines, freehand strokes and text) rather than Excalidraw's hand-drawn look, and skips what it does not know.
The deck link is the way to see and edit the exact drawing.

## Spec repository

By default a spec lives only in `data/<task>/spec/` and the deck's Spec page.
A home or a project can instead have its specs reviewed as pull requests in one separate GitHub repository, so a team can read, comment on and approve a spec in GitHub while the deck stays the place to edit it.
GitHub is the only forge supported.

- **Setting.** `config/spec-repo` holds `owner/repo` (or `none`) as its first line that is not blank or a `#` comment, for the whole home.
  A project's registry entry overrides it with a `specs=owner/repo` token, or `specs=none` to keep that project's specs local; `bin/fm-spec.sh repo [project]` prints the repository that applies, and nothing when the spec stays local.
  Nothing is built in: an unset setting is today's local-only behaviour, and a malformed value is refused with a message naming where it was set.
- **Publish.** `fm-spec.sh publish <task-id>` pushes the spec folder to `<project>/<task-id>/` on the branch `spec/<task-id>` of that repository and opens a pull request with `gh`, or updates the one already open with one commit per change.
  It publishes `spec.md`, `testing.md`, `test-report.md`, `test-review.md` (only while it matches the recorded tests), `diagrams.json`, an external spec tool's `tool/` files, each drawing's `.excalidraw` and a rendered `.svg` so GitHub shows the picture, and never `spec.json`.
  The review (repository, branch, number, URL) is recorded in `spec.json`, and the pull request is registered with `fm-contributions.sh track` so its comments and its merge reach Quartermaster like other pull request activity.
  The local copy stays authoritative: edits made on GitHub are not read back into the local files.
  A spec can opt out: `fm-spec.sh draft --local` or `fm-spec.sh local <task-id> on` keeps it local, and the deck's New spec page offers Keep this spec local whenever the project has a repository.
- **Review in the deck.** The Spec page shows the pull request's state and comments: line comments beside the spec and testing text, and whole-pull-request comments pinned to a drawing.
  GitHub has no comments on a drawing, so the deck writes a hidden `<!-- qm-diagram:<drawing id> -->` marker at the start of a drawing comment, and also pins a comment that starts with `[<drawing id>]`; a tag that names no drawing stays a general comment.
  The owner's comments, replies and edits from the deck are posted under their own GitHub account, and a line comment first pushes pending edits so the line exists on the pull request.
  Edits saved in the deck are pushed in one commit a few seconds after they stop (`DECK_SPEC_SYNC_MS`), and a failed push shows its message with a button to push again.
- **Approval is the merge.** GitHub does not let an owner approve a pull request opened under their own account, so merging the spec pull request is the approval.
  The deck's Approve spec button runs `fm-spec.sh approve <task-id>`, which pushes pending edits, merges with a method the repository allows and closes the spec-approval hold.
  When GitHub cannot be read, the deck refuses the approval rather than closing the hold without the merge.
  When someone else merges, `fm-spec.sh settle <task-id>` closes the hold from the merge; the deck runs it on seeing the merge and Quartermaster runs it on the contributions wake.
  A pull request closed without merging is shown as not an approval and the hold stays open; publishing again opens a new pull request on the same branch.

### Team reviews

A spec published to the spec repository is shared: repository access is who can see it, and merged spec pull requests are the archive.
The deck's Team reviews page lists the open pull requests on a `spec/` branch in every spec repository the home names (`config/spec-repo` and each project's `specs=` token, each repository once) that someone other than the viewer opened.
The viewer is whoever `gh` is signed in as, compared case-insensitively; the deck adds no server, token or login, and the page's own pull requests never appear there.
Opening one shows the same review view as the Spec page, read only: the spec and unit-testing text, the test report, each drawing (the rendered `.svg` that `publish` pushes), line comments, comments pinned to a drawing and comments on the whole spec, with boxes that post the viewer's comments and replies under their own account.
Nothing is pushed from the viewer's home, and nobody's spec is edited from this page.

- **Approve on GitHub** submits a pull request review with event APPROVE, and **Request changes** submits REQUEST_CHANGES with a written reason.
  Neither merges, closes or edits the pull request, and neither touches the owner's held approval.
- **The owner sees it.** The Review on GitHub card on the owner's Spec page lists each other reviewer's latest standing review ("Joe approved", "Li requested changes"); a dismissed review drops off, and the owner's own reviews and plain comments are not counted.
- **Approval is unchanged.** The merge is still the spec approval and stays with the owner, so a teammate's approval is advice and cannot start the owner's build.
- **No spec repository.** The page says plainly that team reviews need one and how to set it.

## External spec tools

A project can name an external spec tool (speckit, Superpowers, an in-house set of skills) so its files are the spec instead of a hand-written `spec.md`.
With nothing set, every behaviour on this page is unchanged.

- **Setting.** A `spec-tool=<name>` token in the project's registry entry, else the first line of `config/spec-tool` that is not blank or a `#` comment; `spec-tool=none` keeps the built-in format for one project.
  `bin/fm-spec.sh tool [project]` prints the tool that applies.
- **Declaration.** `config/spec-tools/<name>.json`, private to the home and checked against [`docs/schemas/spec-tool.v1.schema.json`](schemas/spec-tool.v1.schema.json).
  A missing or malformed file is refused with a message naming it; there is no fallback to the built-in format.
  [`docs/configuration.md`](configuration.md#external-spec-tool-configspec-tool-and-configspec-toolsnamejson) owns the fields.
- **Worker.** `fm-spec.sh init` writes `tool-instructions.md` from the declared steps.
  The worker runs them in its copy, commits the files, and `fm-spec.sh adopt <task-id>` copies them one way into `data/<task-id>/spec/tool/` and records each file's committed blob id in `spec.json`.
  `fm-spec.sh check` refuses adopted covered files with no acceptance criteria it can read (bullets under an `Acceptance criteria` or `Acceptance scenarios` heading or bold label), then runs the declared `before_approval` command checks (a nonzero exit refuses and shows its output; after three failing passes the remainder goes to the owner as one held decision), and `request` refuses a covered file that differs from the adopted blob, so the owner approves exactly the files they saw.
  After the build, `fm-spec.sh check-build <task-id>` runs the `after_build` checks and lists a covered file changed after approval; that is reported, never blocking.
- **This task's files only.** For every tool, `adopt`, `request` and the proof's `produces` consider only files added or changed on the task branch since its merge base with the default branch (`origin/HEAD`, else `main` or `master`), so a glob such as the Superpowers example's does not pick up earlier features' files.
  A copy sitting on the default branch itself with no `origin/HEAD` has no base, and every match counts.
- **Unchanged.** The unit-testing section and the tests-first, tests-approval and test-change steps, the drawings (unless the declaration sets `"drawings": "optional"`), the issue and the owner's approval hold.
  The tool's task list is an input to `testing.md`, and the tool's own human sign-off is replaced by the deck's approval, not duplicated.
- **Spec page.** The covered files show read-only in place of the spec pane, under the tool's `summary` output and a proof strip when declared.
  The owner's changes are comments (Ask for changes, line comments on any covered file); the worker edits the files and adopts them again.
  The Critique spec request names the covered files, `publish` copies them to `<project>/<task-id>/tool/` in the specs repository, and the Team reviews page lists each one.
- **Proof.** Off unless `proof` is declared.
  [`bin/fm-step-proof.sh`](../bin/fm-step-proof.sh) reads the runtime's own session log (a reader for claude, pinned to log format version 2) and reports each declared skill as proven (the call is logged and its `produces` file was written after it), hand-written, or unproven.
  Only calls made since the task's recorded spawn count (a relaunch restarts that time), and `produces` is matched in the `locate` folder when one is declared.
  A step with a `when` condition that left no call and no file reads as skipped and needs no proof.
  Skill checks (`checks.*.skill`) are not proof-checked.
  A runtime with no reader prints "cannot prove", and a missing, unreadable or unknown-format log leaves every step unproven; neither reads as passed.
  It shows a step ran, not that it ran well.
  With `"proof": {"required": true}` an unproven or hand-written step stops the spec's approval `request`.

### Example declarations

Neither tool is built in; these are files a team would write.

Speckit (`github/spec-kit`) writes `specs/<NNN-name>/` and records it in `.specify/feature.json`:

```json
{
  "name": "speckit",
  "skills": [
    { "id": "specify", "run": "speckit-specify", "produces": "spec.md" },
    { "id": "clarify", "run": "speckit-clarify", "when": "open questions exist" },
    { "id": "plan", "run": "speckit-plan", "produces": "plan.md" },
    { "id": "tasks", "run": "speckit-tasks", "produces": "tasks.md" }
  ],
  "locate": "jq -r .feature_directory .specify/feature.json",
  "spec_files": ["spec.md", "plan.md", "tasks.md", "research.md", "data-model.md", "contracts/**", "checklists/**"],
  "approval_covers": ["spec.md", "plan.md", "tasks.md"],
  "checks": {
    "before_approval": [{ "name": "analyze", "skill": "speckit-analyze" }],
    "after_build": [{ "name": "converge", "skill": "speckit-converge" }]
  },
  "proof": { "required": false }
}
```

Superpowers (`obra/superpowers`) writes a design document and a plan under `docs/superpowers/`, with no folder per feature, so `locate` is not needed:

```json
{
  "name": "superpowers",
  "skills": [
    { "id": "design", "run": "brainstorming", "produces": "docs/superpowers/specs/*-design.md" },
    { "id": "plan", "run": "writing-plans", "produces": "docs/superpowers/plans/*.md" }
  ],
  "spec_files": ["docs/superpowers/specs/*-design.md", "docs/superpowers/plans/*.md"],
  "approval_covers": ["docs/superpowers/specs/*-design.md", "docs/superpowers/plans/*.md"],
  "checks": { "after_build": [{ "name": "code-review", "skill": "requesting-code-review" }] }
}
```

## Approval

A spec is a draft until a request exists, awaiting approval while its held task is open, and approved once that task closes.
The deck derives the state from the hold and stores none.
The Approve button names the revision the captain was looking at and is refused when the spec text, an external spec tool's adopted files, the unit-testing section, the order and names in `diagrams.json`, or any drawing changed since, or a drawing was added or removed, so the approval always covers what they read.
