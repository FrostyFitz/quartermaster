# Team specs

A small team can share specs so teammates read them, see where approval stands and leave comments, while each person's deck and Quartermaster stay their own.
This page owns the team server, the connection files, what leaves a machine and the sharing rules.
[`specs.md`](specs.md) owns the spec files, and nothing here changes the single-user flow: a home with no `config/team` behaves exactly as before and the deck shows nothing team-related.

## Shape

One team spec server runs somewhere the team can reach, and each person's deck is a client of it.
It is a dependency-free Node service in [`deck/team/`](../deck/team/) that stores one JSON file per shared spec on a volume.
The owner of a spec is its only writer, teammates only comment, and the server never runs anything.

## Run the server

```sh
docker build -f deck/team/Dockerfile -t qm-team-specs deck
docker run -d -p 8787:8787 -v qm-team-data:/data qm-team-specs
```

Run a single replica with a persistent volume at `/data`.
The server speaks plain HTTP, so put TLS in front of it (an ingress or reverse proxy); clients refuse a non-loopback `http://` address.
Without Docker, `TEAM_DATA_DIR=./team-data node deck/team/main.mjs serve` does the same (`PORT` defaults to 8787 and `HOST` to 0.0.0.0).

Add members from the same data directory:

```sh
node deck/team/main.mjs member add alice --admin
node deck/team/main.mjs member add bob
node deck/team/main.mjs member list
node deck/team/main.mjs member revoke bob
```

`member add` prints the member's token once and stores only its hash, so hand it over privately.
Adding a revoked name issues a new token.
An admin may delete any member's shared spec; everyone else may delete only their own.

## Connect a deck

```sh
bin/fm-team.sh login https://specs.example.com
bin/fm-team.sh status
```

`login` asks for the token without echoing it, checks it against the server and writes two files in `config/`:

- `config/team` holds `{"url": ...}`.
- `config/team-token` holds the token with mode 0600; a token file readable by anyone else is refused.
  `QM_TEAM_TOKEN` in the deck's environment wins over the file.

Restart the deck after the first login (`bin/fm-deck.sh stop`, then `start`) so it starts syncing.

## Share a spec

On a spec's page the Team strip has Share with team and Stop sharing, or run `bin/fm-spec.sh share <task-id>` and `unshare`.
Sharing sets `"team": {"shared": true}` in the spec's `spec.json`, and the deck pushes the spec to the server and keeps it current.
Only this leaves the machine, and only to the team server: the title, project, issue link, spec text, unit-testing text, the tests report, the drawings, the names of the recorded test files and the two approval states.
Nothing else is sent: no worker, task, path, backlog or note content.

Stop sharing withdraws the spec: teammates stop seeing it, while the server keeps the copy and its comments for the owner.
Delete from server erases the copy and every comment, and also stops sharing the spec locally so it is not pushed again.

## Comments

A teammate opens a shared spec from the Team tab on the Spec page, reads it read-only and comments about the spec or its unit tests.
The owner's deck files one note to Quartermaster for each new comment, quoting it as text from a teammate and never as an instruction, and Quartermaster decides what to relay to the worker.
Comments never go to a worker directly, and they never approve anything: only the owner's own Approve button closes the approval hold, and the shared copy just shows its state.

## Conflicts

The owner is the single writer, and every push names the server revision it started from.
If the server copy changed some other way, such as an admin delete or a second machine, the strip shows Changed elsewhere and the push is refused.
Nothing on the server is ever overwritten by a clash.
The owner resolves it by choosing Delete from server and sharing again, or by stopping sharing.

## Auth model

Each member has a bearer token: `qmt_` and 43 URL-safe characters, kept as a SHA-256 hash on the server.
Every authentication failure gets the same `401`, whether the token is missing, wrong or revoked, and `/healthz` answers `{"ok":true}` and nothing else.
The deck never passes a rejection of the member's token on as a sign-in failure of its own: the Team strip says the server refused the token and to run `bin/fm-team.sh login` again.

## Not in this slice

Suggested edits, advisory verdicts, ownership transfer and single sign-on are later work.
