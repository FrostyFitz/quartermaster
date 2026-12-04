# Quartermaster Deck

The deck is a local browser UI for one Quartermaster home.
It shows what is waiting on you, who is working on what, and what is queued, and it lets you write to Quartermaster.
It reads the home's own records through the existing `bin/` tools and never keeps a task system of its own.

## Run it

You need Node 22.12 or newer and npm, and nothing else.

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
| Waiting on you | Ready pull requests with their full URLs, decisions held for you, and questions workers have raised | `bin/fm-fleet-snapshot.sh --json` |
| Workers | Every worker's state, last report and pull request, read-only | `bin/fm-fleet-snapshot.sh --json` |
| Queue | The queued backlog in backlog order, with blockers, read-only | `bin/fm-fleet-snapshot.sh --json` |
| Messages | A message box and an activity feed of your notes, Quartermaster's replies and worker reports | `bin/fm-inbox.sh note`, `receipts` |
| Radar, Review | Empty slots for the next releases | - |

The top bar names the home by the agent name in `config/agent.md`, or by the home's folder name when none is set.
The only thing the deck writes is an inbox note, through `bin/fm-inbox.sh note`; it never merges, spawns, stops or types into workers.
Each message carries a request id, so a retried send never creates a second note.

Left out on purpose: reordering the queue (the backlog tool has no ordering command), a suggestions tray and a parallel-worker dial (no record in a home backs them), and live worker output.

## Access

The deck is local by default.
It binds loopback only, answers only to loopback `Host` names, and refuses a `POST` whose `Origin` is not its own page.
To share it on a network, pass a specific non-loopback `--host` and set `DECK_TOKEN` in the environment; without a token the server refuses to start, and wildcard addresses are always refused.
Open the printed URL once with `?token=<token>` and the browser keeps it in a cookie.

## Develop

```sh
cd deck
npm ci
npm test             # server tests against a throwaway home
npm run typecheck
npm run build        # writes dist/, which the server serves
```

`npm test` builds fixture homes through the real `bin/` tools and never touches a real home.
`npm run dev` serves the UI with hot reload and proxies the API to a deck already running on port 4390.
`tests/fm-deck.test.sh` covers `bin/fm-deck.sh`.

## Design and licenses

The layout, tokens and several components are adapted from the Kiro Crew dashboard under the Apache License 2.0.
[`NOTICE`](NOTICE) lists the derived files and [`licenses/Apache-2.0`](licenses/Apache-2.0) holds the license text.
The Space Grotesk and JetBrains Mono fonts are bundled under the SIL Open Font License ([`licenses/OFL-1.1.txt`](licenses/OFL-1.1.txt)).
