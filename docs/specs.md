# Specs

Every ship task writes a spec before it implements: what changes, why, and the acceptance criteria, plus two diagrams.
The captain reads and edits it on the deck's Spec page, the worker edits the same files, and nothing is built until the captain approves.
Scouts produce knowledge rather than builds, so they have no spec phase.

This page owns the files, the diagram format and the approval path.
[`bin/fm-spec.sh`](../bin/fm-spec.sh) scaffolds and checks them, [`deck/README.md`](../deck/README.md) owns the page, and the agent-only `spec-phase` skill owns the order of steps between worker and Quartermaster.

## The phase

1. The worker finishes setup and any investigation, then runs `fm-spec.sh init` and fills in the three files.
2. It finds the task's GitHub issue (or Azure DevOps work item), creating one when there is none, records it with `fm-spec.sh issue`, and posts `fm-spec.sh comment` on it.
3. It reports `needs-decision` keyed `spec-approval` and stops.
4. Quartermaster runs `fm-spec.sh request`, which holds one captain task, `<task-id>-spec-approval`, with an `Approve spec` button.
5. The captain edits and reads on the Spec page, then either approves or asks for changes.
   Approving closes the held task through `bin/fm-captain-hold.sh answers`, the same keyed-answer path every other channel feeds, and files a note so Quartermaster tells the worker to start.
   Asking for changes files a note carrying the captain's comment, and Quartermaster steers the worker to revise and publish again.
   The held task stays open until the captain approves.

## What is on disk

```text
data/<task-id>/spec/
  spec.json         schema qm-spec.v1: task, title, project, issue, decision
  spec.md           the spec, markdown
  architecture.mmd  the architecture-level diagram, Mermaid
  program.mmd       the program-level diagram, Mermaid
```

`spec.json` is written by `fm-spec.sh` only.
The three content files are edited by the worker (directly, as ordinary files) and by the captain (through the deck), and each side's change shows on the other's page within a few seconds with no reload.
The deck keeps no copy: every read goes to these files, and a save from the deck is refused when the file has changed since the page loaded it, so a worker's edit is never silently overwritten.
A refused save is held in the captain's browser until they take the worker's version or keep their own.

## Diagram format

Diagrams are [Mermaid](https://mermaid.js.org/) text: an agent writes and diffs it like code, GitHub renders it in issue comments, and the deck renders it from the same text with its `mermaid` package (MIT, loaded only when a spec page opens, in strict security mode).
`fm-spec.sh check` accepts any Mermaid diagram type and refuses a file that does not open with a diagram keyword.
There is no drawing canvas: the captain edits the text beside a live preview.

## Approval

A spec is a draft until a request exists, awaiting approval while its held task is open, and approved once that task closes.
The deck derives the state from the hold and stores none.
The Approve button names the revision the captain was looking at and is refused when the files changed since, so the approval always covers what they read.
