---
name: spec-phase
description: >-
  Agent-only procedure for the spec phase every ship task runs before implementing.
  Load as the worker before changing project code on a ship task (your brief's "Spec phase" section says so), and as the supervisor on a `needs-decision` keyed `spec-approval`, on any note beginning "Spec feedback for task" or "The owner started a new spec", and when a spec approval is answered.
user-invocable: false
metadata:
  internal: true
---

# Spec phase

Every ship task gets a written spec, an architecture diagram and a program diagram approved by the captain before any implementation, even a small fix.
Scouts produce knowledge, not builds, so they skip it.
`docs/specs.md` owns the files and the deck page, `bin/fm-spec.sh` owns the mechanics, and this skill owns the order of steps and who does each.

## Worker steps

Run `fm-spec.sh` from the firstmate root as `FM_HOME=<home that holds your steering inbox> <root>/bin/fm-spec.sh ...`; the files land in `<home>/data/<task-id>/spec/`.

1. After setup and any investigation, run `fm-spec.sh init <task-id> --title "<title>" --project <project>`.
   When the captain started the spec in the deck, `data/<task-id>/spec/` already exists and `init` adopts it, keeping the captain's title, project and files; the next step then completes it instead of starting blank.
2. Replace every `TODO(spec)` in the spec and the two drawings, keeping any text and drawing the captain already wrote.
   `spec.md` says what changes, why, the acceptance criteria and what stays out of scope.
   `architecture.excalidraw` shows the parts of the system the change touches and how they connect.
   `program.excalidraw` shows the modules, functions or calls inside the change.
   Diagrams are freehand Excalidraw scenes, never Mermaid: write the few hand-written fields `docs/specs.md` lists under "Diagrams", and the page fills in the rest.
   When another picture helps, add any number of further `<id>.excalidraw` files in the same folder, naming and ordering them in `diagrams.json`.
   The captain may edit any file in the deck while you work, so re-read a file before you rewrite it.
3. Find the task's issue (a GitHub issue, or an Azure DevOps work item for an Azure DevOps project), or create one first when the task has none, using `gh-axi` or `az boards` (read current help for flags).
   Record it with `fm-spec.sh issue <task-id> <url>`, or `none` when the project has no issue tracker.
4. Run `fm-spec.sh check <task-id>`, then run `fm-spec.sh comment <task-id>` and run the posting command it prints on stderr, which attaches every drawing to the issue comment as an image.
   Re-post it as a new comment after a revision.
5. Append `needs-decision [at=<epoch>] [key=spec-approval]: spec ready for approval in the deck's Spec page` and end your turn.
6. Do not touch project code until a steering message says the spec is approved.
   A message carrying an owner edit or comment means: re-read the spec and every drawing, revise them, repeat steps 3-5 (the same `spec-approval` key is fine), and wait again.

## Supervisor steps

- On a note beginning "The owner started a new spec", the captain began a spec in the deck's Spec page and wants a worker on it; the draft already sits in `data/<task-id>/spec/`.
  File the backlog item with exactly that task id as the ship item for the named project (`fm-tasks-axi.sh add <task-id> "<title>" --kind ship --repo <project>`), and create the issue from the draft with `gh-axi` or `az boards`, using the description and spec text.
  Then dispatch as for any ship task, with the draft's description and any spec text in the brief's `## Captain's intent` and a note that the spec phase adopts the draft.
  The worker records the issue itself, so do not run `fm-spec.sh issue`; the captain may keep editing the draft meanwhile.

- On a `needs-decision` keyed `spec-approval`, run `fm-spec.sh request <task-id>` (with this home's `FM_HOME`).
  It holds one captain task with an Approve spec button, which the deck's Spec page and Waiting page both answer.
  Tell the captain the spec is ready, naming the project and the issue link, then follow `captain-hold-lifecycle`; the worker stays parked.
  A revised spec re-uses the open hold, so tell the captain it was revised instead of requesting again.
- When the approval answer arrives (a deck note beginning "The owner answered the decision held on backlog item <task>-spec-approval"), steer the worker with `fm-send` and `--resolve-key spec-approval`: the spec is approved, start implementing.
  Never start or steer implementation before that answer.
- On a note beginning "Spec feedback for task <task-id>", relay its text to the worker as a steer: revise, re-publish, wait again.
  The hold stays open; do not answer it for the captain.
- A hold that was answered another way, or dropped, is the captain's call: read the recorded words, and steer the worker accordingly rather than requesting a new hold.
