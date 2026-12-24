# Review items

A review item is something Quartermaster hands you to read, question and decide on: a scout report, a plan, a PR description, email copy, or screenshots of UI work.
The deck's Review page shows it with an overall read, what is working, and findings ranked by severity.
Each finding names the rule behind it and is pinned by a number to the exact lines of the document, or to the spot on a screenshot.

This page owns the on-disk format.
[`bin/fm-review-publish.sh`](../bin/fm-review-publish.sh) writes it and enforces everything below, and [`schemas/review.v1.schema.json`](schemas/review.v1.schema.json) is the schema.
[`deck/README.md`](../deck/README.md) owns the page itself.
The agent-only `review-publishing` skill owns when Quartermaster publishes one.

## Publish an item

```sh
bin/fm-review-publish.sh uploads-plan \
  --title "Plan: move uploads to the storage service" --kind plan --project webapp \
  --document plan.md --findings findings.json
```

`--document` takes a markdown or plain-text file, and `--screen <image>[=<caption>]` (repeatable) takes screenshots.
At least one of the two is required, and both may be given.
The id is lowercase letters, digits, `.`, `_` and `-`.
Publishing the same id again replaces the report, document and screens and keeps the questions asked and answers given.
To retire an item, delete its directory.

`findings.json` holds Quartermaster's own reading of the material, and nothing in the deck generates it:

```json
{
  "summary": "A sound plan, but the last step cannot be undone.",
  "working": ["The goal is one sentence and easy to test"],
  "findings": [
    {
      "severity": "high",
      "title": "Deleting the old directory cannot be undone",
      "detail": "If the storage service has a bad day there is nothing to fall back to.",
      "rule": "Make the irreversible step the last one, and gate it",
      "location": { "kind": "lines", "start": 21, "end": 24 }
    },
    {
      "severity": "medium",
      "title": "Save button blends into the page",
      "rule": "One obvious primary action per screen",
      "location": { "kind": "spot", "screen": 0, "x": 0.82, "y": 0.9 }
    }
  ],
  "hold": "design-questions",
  "questions": [
    {
      "id": "retention",
      "question": "How long do we keep the old directory?",
      "options": [
        { "label": "30 days", "answer": "Keep it for 30 days, then delete it.", "recommended": true },
        { "label": "Delete now", "answer": "Delete it as soon as the copy check passes." }
      ]
    }
  ],
  "decisions": [
    {
      "task": "old-dir-policy",
      "question": "How should we handle the old directory after the move?",
      "options": [
        { "label": "Keep it for 30 days", "answer": "Keep the old directory for 30 days, then delete it." },
        { "label": "Ask me again later", "answer": "Come back to this once the copy check exists.", "mode": "release" }
      ]
    }
  ]
}
```

- A finding has a `severity` of `high`, `medium` or `low`, a `title`, and the `rule` it rests on; `detail`, `location` and `id` are optional.
  The deck lists findings most serious first and numbers them in that order, so the number on a pin is the number on its card.
- A `lines` location counts the lines of the document as published, from 1, and a trailing newline does not add a line.
- A `spot` location names a screen by its position in `--screen` order (from 0) and a point as a fraction of its width and height from the top-left corner.
- A decision's `task` must already be a backlog task held for the captain (`bin/fm-captain-hold.sh hold`).
  Each option's `answer` is the captain's words that get recorded, `label` is the button text, and `mode` is `done` (the default, closes a question; on an In flight task it only lifts the hold, so running work is never marked done) or `release` (lifts the hold so held work resumes).

### Many questions, one held task

A `decisions` entry is one question under its own held task.
A review with many questions, such as a design report with twenty, lists them under `questions` instead, all answered under the single task named by `hold` (required together, and not the task of any decision).
Each question has a unique `id`, the `question`, and 2 to 6 `options` of `label`, `answer` (defaults to the label) and optionally `recommended`, of which at most one per question may be true.
The 6-option cap is per question, there are at most 60 questions, and the held task's own `--option` cap is not involved.

The deck shows each question with its own buttons and a Recommended badge.
A click records that question's answer in `responses.json` and changes nothing else, so answers can be given in several sittings and changed until the task closes.
The held task closes through the keyed-answer path when the last question is answered, or when the captain presses Done for now (at least one answered); an In flight task is released instead.
Its recorded answer is the short line `Answered N of M review questions`, naming the unanswered ids, because a recorded answer is capped at 512 characters.
Quartermaster receives one note with the answered questions and their words, kept under the inbox note limit: when the answers are too long, the note says how many it left out and points to `responses.json`, which always holds every answer.
If the note cannot be sent, the hold is still closed and the page says Quartermaster was not notified.
The Waiting on you page shows the same per-question buttons on the card of that held task, in place of its whole-task quick answers.
A whole-task button request for such a task is refused, so no single click can close the task with questions left.
Reply and Drop it stay on the card, since they are the captain closing the task in their own words.
Publishing again keeps recorded answers for questions whose `id` is unchanged.

## What is on disk

```text
data/reviews/<id>/
  review.json       the item (schema qm-review.v1)
  document.md       the document, with LF line ends
  screens/01-*.png  the screenshots, in order
  responses.json    written by the deck: questions asked, and which buttons were pressed
```

`review.json` is the only file the publisher writes besides the attachments, and `responses.json` is the only file the deck writes.
The deck creates no store of its own for what you do on the page:

- A question is an ordinary inbox note, sent with `bin/fm-inbox.sh note`, that quotes the selected text and says where it sits.
  Quartermaster's answer, published with `bin/fm-inbox.sh reply`, is copied into `responses.json` when the deck first sees it, so the thread stays with the item.
- A button on a `questions` entry is kept per question under `questionAnswers` until the one held task closes, as described above.
- A decision button is recorded by `bin/fm-captain-hold.sh answers`, the same keyed-answer path every other channel uses.
  The deck offers the buttons only while that hold is open, and `responses.json` remembers which button was pressed, for display only.
