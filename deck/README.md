# Quartermaster Deck

The deck is a local browser UI for one Quartermaster home.
It shows what is waiting on you, who is working on what, and what is queued, and it lets you write to Quartermaster.
It reads the home's own records through the existing `bin/` tools and never keeps a task system of its own.

## Run it

You need Node 22.12 or newer and npm.
Radar also needs the GitHub CLI (`gh`) signed in as you, and for projects in Azure DevOps the Azure CLI (`az`) with its `azure-devops` extension signed in as you (`az extension add --name azure-devops`, then `az login`); the deck stores no token.
When `az` is missing or signed out, the Azure DevOps repositories say how to fix it and everything else keeps working.

```sh
bin/fm-deck.sh start      # installs and builds on first use, then prints the address
bin/fm-deck.sh status
bin/fm-deck.sh stop
```

`start` binds `127.0.0.1:4390` and prints the URL; pass `--port N` to change the port.
The first start downloads dependencies once and builds the UI; later starts only rebuild when the sources changed, for example after `/update`.
It runs in the background for the home named by `FM_HOME` (the clone itself when unset), and records its process under that home's `state/deck/`.
Nothing installs a service or starts it for you.

## What it shows

| Page | Shows | Read through |
| --- | --- | --- |
| Waiting on you | Ready pull requests with their full URLs, decisions held for you, and questions workers have raised. A pull request card also shows its Proof: the CI checks (pass, fail or running, each linked to its run) and the screenshots, recordings and test output a worker saved in `data/<task>/proof/` ([`docs/proof.md`](../docs/proof.md)), or says none is attached. A pull request has a Merge button (a Cancel or Merge confirmation, through Radar's guarded merge) and a Dismiss that hides it in this browser only. A decision (newest first) has a reply box and a Drop it button, plus one button per quick answer when the hold was set with `--option "<label>=<answer words>"` (a spec's approval hold shows a link to its Spec page instead, because approving a reviewed spec merges its pull request there); your words, or the button's stored answer words, close the held task. A worker question has a reply box that sends a note to Quartermaster, which relays it | `bin/fm-fleet-snapshot.sh --json`, `bin/fm-captain-hold.sh answers`, `bin/fm-inbox.sh note`, `data/<task>/proof/`, Radar's pull request detail, `bin/fm-spec.sh publish|approve|settle`, `gh` |
| Workers | Every worker's state and pull request, read-only, with three plain lines on each card: Why (the first sentence of its instructions' Captain's intent, else its title), What happened (its last few status reports in plain words) and Next (from its current state: waiting on you, pull request ready, still working). Built from `data/<task>/brief.md` and `state/<task>.status` with no model calls; the task id shows only on hover. For a worker whose harness is `claude`, its current context size (tokens in its latest turn) and total tokens used, read from that worker's own Claude Code transcript under `~/.claude/projects` (`CLAUDE_CONFIG_DIR` is honored); nothing is shown when the transcript cannot be read, and no spend is shown because the deck applies no prices | `bin/fm-fleet-snapshot.sh --json`, the worker's Claude Code transcript |
| Queue | The queued backlog in backlog order, with blockers, read-only | `bin/fm-fleet-snapshot.sh --json` |
| Messages | A message box and an activity feed of your notes, Quartermaster's replies and worker reports | `bin/fm-inbox.sh note`, `receipts` |
| Radar | Issues and pull requests across every remote-backed project in the home, plus this Quartermaster's own repository | your own `gh` and `az` logins |
| Builds | One row per watched release pipeline (a GitHub Actions workflow or an Azure DevOps pipeline): passing, failing or running, the latest run's title, time, trigger, branch and who started it, and a link to the run. A failing row adds the failing job (for Azure DevOps the failing stage) and step, the runner's own failure message (for example "The self-hosted runner lost communication with the server") and the first error lines from the failed step's log. Read-only | your own `gh` and `az` logins, through Radar's repository list |
| Review | Reports, plans and write-ups Quartermaster publishes for you: an overall read, what is working, findings ranked by severity and pinned to the lines or screenshot spot they describe, questions you ask about any selected text with Quartermaster's reply under it, a Lines or Rendered toggle on the document (rendered markdown to read, numbered lines to pin and ask), and answer buttons for an open decision, or for each of many questions answered under one decision with partial answers allowed | `data/reviews/` ([`docs/reviews.md`](../docs/reviews.md)), `bin/fm-inbox.sh note`, `receipts`, `bin/fm-captain-hold.sh` |
| Spec | One page per task, and a New spec button that starts one before any worker exists (pick a project, title and description, optionally begin the text and any drawings; Quartermaster is sent one note to file the task and start a worker, which builds on your draft): the spec text, the required unit-testing box (or N/A and a reason), then any number of freehand diagrams (Excalidraw canvases, the required Architecture and Program design first) where you and the worker both draw boxes, arrows, text and strokes, with Add diagram plus rename, move and remove on each card; an older Mermaid diagram is listed read-only. You and the worker edit the same files and each sees the other's change within a couple of seconds, with no reload; if you both change the same file, yours is held back and you choose a side, and leaving the page asks before discarding any edit not yet saved (waiting, saving, held back or failing to save). When the project names an external spec tool ([`docs/specs.md`](../docs/specs.md) "External spec tools") the spec's covered files show read-only in place of the spec text, under the tool's summary and a proof strip when it declares them, and Ask for changes and line comments carry your edits back to the worker. A Critique spec button (while the spec awaits approval) asks Quartermaster for an independent, advisory read of the spec and shows its findings and when they were written under the spec ([`docs/specs.md`](../docs/specs.md) "Critique"). When the spec has a review pull request in a specs repository ([`docs/specs.md`](../docs/specs.md) "Spec repository") the page also shows a Review on GitHub card with its state, its line comments beside the spec text, its comments pinned under each drawing, boxes to post your own comments and replies, the state of your edits reaching the pull request, and Open the review when there is none yet; Approve spec then merges that pull request, and is refused while GitHub is unavailable. Without a review pull request, an Approve spec button closes the task's held approval through the same answer path as every other decision, and Ask for changes sends your comment and edits back to Quartermaster for the worker to revise; after that the worker's tests-first report shows as Tests built with its own Approve tests button; the tests show as approved only after Approve tests, not after a drop or a reply. Tests built carries the test review's summary, and a Reviews card switches the test and conformance reviews per spec and shows their findings ([`docs/specs.md`](../docs/specs.md) "Reviews") | `data/<task>/spec/` ([`docs/specs.md`](../docs/specs.md)), `bin/fm-spec.sh draft`, `data/projects.md`, `bin/fm-captain-hold.sh answers`, `bin/fm-inbox.sh note`, `bin/fm-spec.sh publish|approve|settle`, `gh` |
| Team reviews | Open spec pull requests that teammates opened in the home's spec repository ([`docs/specs.md`](../docs/specs.md) "Team reviews"), newest first with who has already approved or asked for changes. Opening one shows the spec, unit tests, drawings and comments read only, with boxes to post your own comments under your GitHub account, an Approve on GitHub button (a GitHub review approval, never a merge) and a Request changes button that needs a reason. The owner's Spec page then shows "Joe approved"; merging stays with the owner and is still the spec approval. With no spec repository the page says so and how to set one | the spec repository through your own `gh` login |
| Deliverables | Every file Quartermaster has sent you (builds such as an Android .aab, icons, videos, reports), newest first, with a project filter, a Download button, and an inline preview for images, PDFs and markdown. An entry whose file was moved or deleted is marked and offers no download | `data/deliverables.jsonl`, written by `bin/fm-deliver.sh` |
| Notifications | Turns phone push on or off for this device, sends a test, and says how many devices are subscribed | `/api/push` |

Worker cards and ready pull request cards carry a care label saying how carefully that task is shipped, read from the task's recorded kind, delivery mode and yolo posture and never changed by the deck: **Careful** (no-mistakes: full automated review, tests and CI before the PR), **Default** (direct-PR: a PR without the full pipeline), **Quick** (local-only: a clean local branch, no PR) and **Research** (a scout: a report, never a PR).
A task whose merge posture is yolo also shows an **Auto-merge** marker, and a task with no recorded mode (a secondmate, for example) shows no label.
Hover the label for its meaning (with the auto-merge rule added when it applies), or tap it to show it under the label.
The mapping lives only in `deck/server/care.mjs`; the page renders what `/api/fleet` sends.

Quartermaster registers each file it sends you with `bin/fm-deliver.sh <path> --title "<title>" [--project <name>]` (`--help` has the details).
The deck serves a file only by the id of a registered entry, never by a path in the request, and re-resolves the stored real path on every read, so a file that was moved, deleted or swapped for a link elsewhere is shown as missing and never served.

The side bar also shows your Claude plan usage: each window (for example the 5-hour and 7-day windows, and any per-model window) as percent used with its reset time.
It comes from the installed `quota-axi` CLI (`quota-axi --provider claude --json --max-age 5m`), which owns the credentials; the deck never reads them.
The server keeps one reading for five minutes, so page loads and open tabs share a single read, and the panel says "Usage unavailable" when `quota-axi` is missing or fails.
Tests point `quota-axi` at a fixture with `QUOTA_AXI_SNAPSHOT`.

### Local extensions

A home can add pages of its own without putting them in this repository.
List extension directories in `config/deck-extensions.json` in the home (the `config/` folder is private and gitignored):

```json
{ "extensions": ["/path/to/my-extension"] }
```

Each directory may hold two files:

- `server.mjs` - default export `(ctx) => async (req, res, url) => handled`, called once at start with `{ home, HttpError, run }`.
  It answers its own `/api/...` requests and returns `true`, or returns `false` to pass.
  The deck's host, token and cross-origin checks run first.
- `view.tsx` - default export `{ label, path, icon, Component }`, a nav entry and its page.
  The UI build bundles it; its imports of `react`, `lucide-react` and the like resolve against the deck's own packages, and `@deck/...` reaches `src/`.

Without the file the deck has no extensions.
`bin/fm-deck.sh start` rebuilds the UI when the list or an extension changes.

### Builds

Watched pipelines are listed in `config/deck-builds.json` in the home (the `config/` folder is private and gitignored):

```json
{ "workflows": [{ "repo": "owner/name", "workflow": "android-release-build.yml" }] }
```

An Azure DevOps pipeline names its repository as `org/project/repo` and gives either the definition (`pipeline`, a name or id) or the `azure-pipelines*.yml` file it runs (`workflow`):

```json
{ "workflows": [{ "repo": "org/Project Name/repo", "pipeline": "firmware-release" }, { "repo": "org/Project Name/repo", "workflow": "azure-pipelines-release.yml" }] }
```

Without that file, the deck watches every workflow file whose name contains `release`, `deploy`, `publish` or `build` in the clones of Radar's repositories (`azure-pipelines*.yml` files in the root of an Azure DevOps clone), and the page lists the other workflow files under "Not watched".
With the file, exactly its list is watched.
A malformed file is reported on the page rather than ignored.
The deck asks the forge for the five newest runs of each workflow, shows the latest, and for a run still in progress also shows the result of the last finished run.
The board is cached for a minute (the Refresh button re-reads), and the details of a failed run are kept because a finished run never changes.
Re-running jobs is not offered.

### Radar

A three-column workbench: filters (repository, kind, state, label, author, milestone, last activity, search), the list, and a detail pane with the description, checks, review threads and timeline; issue and pull request text renders as GitHub-flavored markdown, with raw HTML shown as text.
The filters and the open item live in the address, so a view can be linked.
A pull request that Quartermaster recorded as ready for you carries a "Ready for you" flag.
An item's milestone shows on its card and detail; the Milestone filter picks one milestone or "No milestone".
An issue or pull request shows as Queued, In progress or Ready, naming the task, whenever any backlog item or worker mentions its GitHub or Azure DevOps URL in its title, body or links (or a worker recorded the pull request), however the work was started; the Queue for a worker button creates a task with the same effect.
On a phone the columns become one: the list, then the item full width.

Radar lists the projects in `projects/` that have a GitHub or Azure DevOps remote (a `local-only` project has none) and this Quartermaster's own repository, newest 100 issues and 100 pull requests each.
A repository is named `owner/name` on GitHub and `org/project/repo` on Azure DevOps (`dev.azure.com`, `ssh.dev.azure.com` and legacy `visualstudio.com` remotes are all recognised), and each item is tagged with its own repository.
It acts only on those repositories.
"New issue" opens a form (repository, title, markdown description, labels that repository already has) and creates the issue through `gh issue create` (for Azure DevOps, see below); the new issue is then selected in the list with its URL.

| Action | How |
| --- | --- |
| New issue, label, close, reopen, comment, approve, re-run failed checks | `gh` (GitHub) or `az` (Azure DevOps), as you; the forge's own refusal text is shown as is |
| Queue for a worker | `bin/fm-tasks-axi.sh add` with the issue URL; it files a backlog item and never starts a worker |
| Merge | `bin/fm-pr-merge.sh`, only for a pull request one of this home's workers opened, after you type its `owner/repo#number`; the script's refusal (red or unreported check, held task) is shown. A successful merge also files one inbox note naming the task and the pull request URL, and the card says whether Quartermaster was notified or could not be (the merge still stands). A merge made outside the deck is noticed only by the slower merge poll ([`docs/architecture.md`](../docs/architecture.md)) |
| Summary | A request in the inbox that Quartermaster answers with `bin/fm-inbox.sh reply`; the reply is cached under `state/deck/summaries/`. Every view works without it |

The GitHub calls are in `server/github.mjs` and the Azure DevOps calls in `server/azure.mjs`, behind one small provider shape (`parseRemote`, `list`, `detail`, `act`, `createIssue`), so another forge is one more file.
Each repository uses the provider that recognises its `origin` remote.

On Azure DevOps:

- The "issues" are the project's work items, listed under the first registered repository of that project and tagged by their own repository's name there, and a work item is selected as `repo#wi<number>` because pull requests and work items share no number space.
  The list holds the work items changed in the last 14 days (newest 100) and the newest 100 pull requests, and reads the policy status of the 40 newest active ones.
- The pull request detail shows its description, comment threads, reviewers with their votes, build and status policies, and whether it merges cleanly; labels are the pull request's labels or the work item's tags.
- Close and reopen abandon or reactivate a pull request, and move a work item to its type's done or in-progress state.
  Re-run failed checks re-queues the failed build policies.
  An action Azure DevOps cannot do for an item (approving a work item, reopening a completed pull request) is refused with a plain reason.
- "New issue" creates a work item of the type set for the project in `config/deck-ado.json`, else the first of Issue, User Story and Product Backlog Item that the project offers.
- Merging still goes through `bin/fm-pr-merge.sh`, and a pull request that none of this home's workers opened is refused with the same message as on GitHub, naming Azure DevOps.

Optional `config/deck-ado.json` sets those per project:

```json
{ "org/Project Name": { "workItemType": "Issue", "workItemDays": 14 } }
```

The top bar names the home by the agent name in `config/agent.md`, or by the home's folder name when none is set.
Outside Radar, the deck writes only an inbox note, through `bin/fm-inbox.sh note` (a message, a question about a review item, or your reply to a worker's question, which Quartermaster relays), a keyed answer to a decision, through `bin/fm-captain-hold.sh answers` (a button on a review item, or a reply or Drop it on Waiting on you), the item's own `responses.json`, and a list of dismissed pull requests kept in this browser's local storage; it never spawns, stops or types into workers, and merges only through Radar's guarded action.
Each message carries a request id, so a retried send never creates a second note.

Left out on purpose: reordering the queue (the backlog tool has no ordering command), a suggestions tray and a parallel-worker dial (no record in a home backs them), and live worker output.

## Access

The deck is local by default.
It binds loopback only, answers only to loopback `Host` names, and refuses a `POST` whose `Origin` is not its own page.
To share it on a network, pass a specific non-loopback `--host` and set `DECK_TOKEN` in the environment; without a token the server refuses to start, and wildcard addresses are always refused.
Open the printed URL once with `?token=<token>` and the browser keeps it in a cookie.
On a tailnet only you use, `fm-deck.sh start --host <tailscale-address> --no-token` skips the token.
It works only for a Tailscale address (`100.64.0.0/10` or `fd7a:115c:a1e0::/48`), and it means anyone on the tailnet can use the deck.
The `Host` allow-list and the same-origin `POST` check still apply.

## Phone push

The deck can push a short notification to your phone when something needs you, even with the deck closed.
It sends one for a new decision or worker question waiting for you, a pull request ready for review, and a worker that failed or is blocked.
Tapping it opens the right page.
Payloads hold only a short title, a short body and a page path, never a token or a link.
Each item is announced once while it stays true, and an item that clears and comes back is announced again.

Browsers send push only from an HTTPS page, so serve the deck through Tailscale on the machine's own name:

```sh
export DECK_TOKEN=<a long random string>
bin/fm-deck.sh start --public-host <machine>.<tailnet>.ts.net
tailscale serve --bg 4390
```

`--public-host` also accepts that name as the `Host`, and it needs `DECK_TOKEN` (or `--no-token`, for a `.ts.net` name only, which lets anyone on the tailnet use the deck).
The deck still binds loopback, so `--port`, `--host` and the other start options work as before, and plain `http://127.0.0.1:4390` keeps working for everything except push.
Open `https://<machine>.<tailnet>.ts.net/?token=<token>` once on the phone.
On iPhone, tap Share, then Add to Home Screen, and open the deck from that icon; iOS allows push only for an installed web app.
On Android, install the deck from the browser menu or use it in the browser.
Then open Notifications and tap Turn on notifications, and Send a test to check it.

The deck makes its VAPID key pair on first use and keeps it, the subscribed devices and the list of what it already announced in the home's `state/deck/` (mode 600), never in the repository.
Turning notifications on for the first device is quiet about what already waits.
A server scan runs every minute while at least one device is subscribed.
A device the push service reports gone is dropped.
The push service sees a contact URL in the VAPID claim; set `DECK_PUSH_SUBJECT` to a `mailto:` or `https:` address you prefer.

Other deck features announce their own events through one call, `push.notify({ key, title, body, path })` from `server/push.mjs` (`key` dedupes repeats, `path` is the page to open).
The same `key` is announced at most once every ten minutes.

## Develop

```sh
cd deck
npm ci
npm test             # server tests against a throwaway home
npm run typecheck
npm run build        # writes dist/, which the server serves
```

`npm test` builds fixture homes through the real `bin/` tools and never touches a real home.
Radar tests use a stand-in `gh` (`test/fake-gh.mjs`) and a stand-in `az` (`test/fake-az.mjs`), so nothing reaches GitHub or Azure DevOps.
`node test/serve-fixture.mjs` serves the built UI over such a fixture for looking at it and taking screenshots.
`npm run dev` serves the UI with hot reload and proxies the API to a deck already running on port 4390.
`tests/fm-deck.test.sh` covers `bin/fm-deck.sh`.

## Design and licenses

The layout, tokens and several components are adapted from the Kiro Crew dashboard under the Apache License 2.0.
[`NOTICE`](NOTICE) lists the derived files and [`licenses/Apache-2.0`](licenses/Apache-2.0) holds the license text.
The Space Grotesk and JetBrains Mono fonts are bundled under the SIL Open Font License ([`licenses/OFL-1.1`](licenses/OFL-1.1)).
