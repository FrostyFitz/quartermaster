---
name: review-publishing
description: >-
  Agent-only policy for handing the captain something to read, question and decide on in the deck's Review page.
  Load before relaying a scout report, plan, PR description, email draft, or UI screenshots the captain must judge and that carries findings or a decision, and when a note arrives that begins "Question about the review".
user-invocable: false
metadata:
  internal: true
---

# Publishing a review item

The deck's Review page shows a report with an overall read, what is working, and findings ranked by severity, each pinned to the lines or the screenshot spot it describes and naming the rule behind it.
The captain selects any text, asks about it, and your reply appears under that text; an open captain decision shows its options as buttons.
`docs/reviews.md` owns the on-disk format and `bin/fm-review-publish.sh` owns publishing; this skill owns only when to use them.

## When to publish

Publish when the deliverable is a written thing the captain must judge, you have already formed a reading of it, and the deck is how this captain reads (a deck is running, or they asked for it):

- a scout report, plan or design with problems you can point at;
- a PR description or email copy that needs their approval;
- screenshots of UI work you have reviewed.

Do not publish a status update, a PR link (the Waiting page already lists ready PRs), or work whose findings you have not written.
Publishing never replaces telling the captain in chat: the chat summary still leads with the outcome, and names the review item as where the detail lives.
The deck is generating nothing: the summary, working notes and every finding are your own reading, written into the findings file.

## Decisions

A decision button needs a task already held for the captain.
Hold it first through `fm-captain-hold.sh hold` as `captain-hold-lifecycle` requires, then name that task in the item's `decisions`.
Each option's `answer` is the captain's words that get recorded, so write it as a complete answer.
The deck records a click through the keyed-answer intake; never close that task yourself afterwards.

For a review with many questions, hold one task and list them as `questions` with `hold`, marking a `recommended` option where you have one, instead of one hold per question or typing options into chat (`docs/reviews.md` owns the contract).
The captain may answer only some; the one held task closes when they finish or answer the last, and one note carries every answer, so act on the answered ones and ask again about the rest.

## Answering a question from the deck

A deck question arrives as an inbox note beginning `Question about the review "<title>" (<id>)`, then the quoted text and the question.
Answer it from the quoted text and the item itself, then publish the answer with `fm-inbox.sh reply <note-id>`; that reply, and nothing else, is what appears in the deck.
If the answer changes your findings, publish the item again under the same id; the captain's questions and recorded answers are kept.
