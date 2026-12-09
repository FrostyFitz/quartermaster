# Specs

Every ship task writes a spec before it implements: what changes, why, and the acceptance criteria, plus two diagrams and, when a picture says it better, a freehand sketch.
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

## Starting a spec from the deck

The captain does not have to wait for a worker.
New spec on the Spec page takes a registered project, a title and a description, and optionally the spec text, the two diagrams and a sketch, using the same editors as a spec page.
Creating it runs `fm-spec.sh draft`, which writes the files below with `"draft": true` in `spec.json`, then the deck saves what the captain entered into them.
The draft shows in the list at once, opens on its own Spec page, and stays editable and live-synced.
The deck then files one inbox note, in the shape of Radar's queue note, naming the title, project, task id and the draft's folder, and asking Quartermaster to start a worker.
The deck files no work itself, and the task id is a slug of the title (`-2`, `-3` when taken).

Quartermaster's steps on that note are in the `spec-phase` skill.
The worker's `fm-spec.sh init <task-id>` then adopts the draft instead of refusing: the captain's title, project, text, diagrams and drawing stay, starter files are written only where a file is empty or missing, and the draft flag is cleared.
Anything still marked `TODO(spec)` is the worker's to complete, and `check` refuses the spec until it is.

## What is on disk

```text
data/<task-id>/spec/
  spec.json         schema qm-spec.v1: task, title, project, issue, decision, draft (only while a deck-started spec waits for a worker)
  spec.md           the spec, markdown
  architecture.mmd  the architecture-level diagram, Mermaid
  program.mmd       the program-level diagram, Mermaid
  canvas.excalidraw optional freehand drawing, Excalidraw scene JSON
```

`spec.json` is written by `fm-spec.sh` only.
The content files are edited by the worker (directly, as ordinary files) and by the captain (through the deck), and each side's change shows on the other's page within a few seconds with no reload.
The deck keeps no copy: every read goes to these files, and a save from the deck is refused when the file has changed since the page loaded it, so a worker's edit is never silently overwritten.
A refused save is held in the captain's browser until they take the worker's version or keep their own.

## Diagram format

Diagrams are [Mermaid](https://mermaid.js.org/) text: an agent writes and diffs it like code, GitHub renders it in issue comments, and the deck renders it from the same text with its `mermaid` package (MIT, loaded only when a spec page opens, in strict security mode).
`fm-spec.sh check` accepts any Mermaid diagram type and refuses a file that does not open with a diagram keyword.
The captain edits the text beside a live preview.

## The sketch

`canvas.excalidraw` is the freehand drawing beside the two Mermaid diagrams, for boxes, arrows, text and strokes that text diagrams draw badly.
It is optional: the page shows an empty canvas until someone draws, and the first save creates the file.
The deck edits it with [Excalidraw](https://github.com/excalidraw/excalidraw) (`@excalidraw/excalidraw`, MIT, no key or watermark), chosen because its scene is plain JSON that a worker can read, write and diff.
It loads only when a spec page opens, and its fonts are served by the deck itself so the deck's content-security policy stays as it is.

The file is one JSON object:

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
`fm-spec.sh check` refuses a file that is not JSON with `"type": "excalidraw"` and an `elements` array.

It follows the same live path as the other files.
A worker's write shows on the open page within a few seconds with no reload, and the captain's strokes are saved to the file a moment after they stop.
A captain save based on an older version of the file is refused and held in their browser, with the same take-the-agent's-version or keep-mine choice.
Neither GitHub nor Azure DevOps renders Excalidraw, so `fm-spec.sh comment` attaches the sketch as a collapsed block of the scene JSON, which excalidraw.com opens, plus a link to the deck's Spec page when the deck is running.
The captain can also export a PNG or SVG from the canvas menu.

## Approval

A spec is a draft until a request exists, awaiting approval while its held task is open, and approved once that task closes.
The deck derives the state from the hold and stores none.
The Approve button names the revision the captain was looking at and is refused when any of the four content files, the sketch included, changed since, so the approval always covers what they read.
