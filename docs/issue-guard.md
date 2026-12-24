# issue-guard PreToolUse seatbelt

This document is the authoritative human-readable contract for the issue-filing PreToolUse seatbelt.
`bin/fm-issue-command-policy.mjs` is the single decision owner.
`bin/fm-issue-pretool-check.sh` is the stable harness transport and output renderer.
The tracked harness adapters forward command text without classifying it.

## Purpose and boundary

A quartermaster home's primary session runs inside its clone of quartermaster, so an issue filing that leaves out the repository lands on quartermaster instead of the project it is about.
The guard refuses that filing before it runs.

It reads command text and never evaluates, expands, sources, or runs any byte of it.
The only process the policy starts is `git remote -v`, to learn which repositories are the upstream.
It closes the common accidental path, not a deliberate bypass: a script, the web page, the deck's "New issue" form, `curl`, or a GraphQL mutation can still file anywhere.
Pull requests, comments, labels, other GitHub writes, and Azure DevOps work items are outside it.

## What is refused

| Shape | Refusal |
| --- | --- |
| `gh issue create`, `gh issue new`, `gh-axi issue create` or `gh-axi issue new` without `--repo` or `-R` | No repository named. |
| A `gh api` or `gh-axi api` POST to `repos/{owner}/{repo}/issues`, or its `:owner/:repo` form | No repository named. |
| Either kind of filing naming quartermaster's own upstream without the marker | Upstream without the marker. |

The two messages are:

- `Refused: this issue filing does not name its repository. Add --repo OWNER/REPO (for gh api, write repos/OWNER/REPO/issues).`
- `Refused: OWNER/REPO is quartermaster's own upstream. To file there on purpose, put FM_UPSTREAM_ISSUE=1 in front of the command.`

`gh api` is a POST when it says so or when it carries `-f`, `-F`, `--field`, `--raw-field` or `--input` without a method.
`gh-axi api` defaults to GET, so it is a POST only when it says so.
Viewing, listing, commenting, editing, closing, `--help`, and `GET` calls are allowed.

An inline `GH_REPO=` does not name the repository.
A repository given as a shell variable or substitution, such as `--repo "$REPO"`, counts as named and is not checked against the upstream.

## The marker

`FM_UPSTREAM_ISSUE=1` goes in front of the filing command itself, for example `FM_UPSTREAM_ISSUE=1 gh issue create --repo OWNER/REPO --title ...`.
An earlier `export`, or the marker in front of a wrapping `bash -c`, does not count.
The marker does not excuse a missing repository: a filing always names one.

## Which repository is the upstream

It is every GitHub repository named by a remote of the checkout that holds the guard script, read at run time and compared as `owner/repo` without regard to case.
No clone path or repository name is written into the guard, and `FM_ROOT_OVERRIDE` does not move it.

- A renamed or moved clone folder changes nothing, because only remote URLs are read.
- A fork (`origin`) needs the marker, and so does its parent when the parent is also a remote.
  A parent that is not a remote is not recognised.
- Any other GitHub remote of the checkout, such as the project quartermaster was forked from, needs the marker too.
- A remote that is a local folder, as in a secondmate home cloned from another home, is followed one step to that folder's GitHub remotes.
- After a repository is renamed on GitHub, the new name is not recognised until the remote URL is updated.
- With no readable GitHub remote the marker rule is off, and the missing-repository rule still applies.

Remotes are recognised on `github.com` and `ssh.github.com`, so an SSH host alias or another host is not.

## Which commands are judged

Only a command that would run is judged.
A commit message, an issue or pull request body, a heredoc body, a `grep` pattern, an `echo` argument, or a comment that mentions `gh issue create` is allowed.
Commands inside `$(...)`, backticks, `( ... )`, `{ ... }`, loops, conditions, and `bash -c '...'` are checked.

The shared tokenizer cannot read a heredoc inside `"$(...)"` when its body holds a quote or bracket, which is how agents often pass an issue body.
The policy therefore removes heredoc bodies before tokenizing, and a `<<WORD` inside quotes or a comment opens no heredoc.
It imports the tokenizer and command-position analysis from `bin/fm-arm-command-policy.mjs`, the sole owner of quartermaster's shell classification.

Not judged:

- Any command the tokenizer cannot read, such as one containing a `case` statement anywhere, which is allowed in full.
- A filing handed to `eval`, `xargs`, or another runner as arguments.
- A heredoc body, including a script fed to a shell that way and a substitution inside an unquoted one.

## Which sessions get it

Unlike the cd guard (`docs/cd-guard.md`), this guard is not limited to the primary checkout and does not stand down when `FM_TASK_ID` marks a task worker.

Primary and secondmate sessions get a tracked entry:

| Harness | Entry |
| --- | --- |
| Claude | `.claude/settings.json` PreToolUse Bash hook with `--claude`; it stands down under Grok, which has its own entry |
| Codex | `.codex/hooks.json` |
| Cursor | `.cursor/hooks.json` with `--cursor` |
| Grok | `.grok/hooks/fm-primary-issue-check.json` |
| OpenCode | `.opencode/plugins/fm-primary-issue-check.js` |
| Pi | `.pi/extensions/fm-primary-turnend-guard.ts` |
| omp | `.omp/extensions/fm-primary-turnend-guard.ts` |

A Claude worker gets it from `bin/fm-spawn.sh`, as a PreToolUse Bash entry in the worktree's per-task `.claude/settings.local.json`.
That entry calls the script in the home's own quartermaster checkout by absolute path, and nothing is added to a project's tracked files.
A worker already running gets it when it is next spawned or relaunched.

Workers on Pi, pi-signed, omp, OpenCode, Codex (launched with hooks disabled), Grok, Cursor, Gemini, Devin, Kimi, Muse, Rovo, and Antigravity get no per-task entry, so they are not covered in other projects' worktrees.

## Transport and fail-open behavior

`bin/fm-issue-pretool-check.sh` takes a PreToolUse JSON payload on stdin (`.toolInput.command` or `.tool_input.command`) or `--command <cmd>`.
Allow is exit 0 with no output.
Deny is exit 2 with a Claude-shaped deny object on stderr, plus a Grok-shaped one on stdout unless `--claude` is given.
With `--cursor`, deny is Cursor's decision object on stdout and exit 0.

Whenever the guard cannot decide it allows the command, so a broken guard never blocks ordinary work.
That covers a command the tokenizer cannot read, an empty or malformed payload, missing `jq` on the stdin path, missing `node`, a missing policy file, and a policy error.

## Automated validation

`tests/fm-issue-pretool-check.test.sh` owns the acceptance matrix, the transports, and the tracked wiring.
`tests/fm-issue-pretool-heredoc-mention.test.sh` covers a `<<WORD` that only appears in a comment or in quotes.
`tests/fm-busy-adapter-wiring.test.sh` covers the Claude worker entry.
These feed made-up command text to the hook; none files an issue or starts a harness, and no live harness run has validated the refusal.
