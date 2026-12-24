#!/usr/bin/env bash
# shellcheck disable=SC1091,SC2016
# Behavior tests for the issue-filing PreToolUse guard (docs/issue-guard.md).
#
# The guard refuses an issue filing that does not name its repository, and a
# filing on quartermaster's own upstream that lacks FM_UPSTREAM_ISSUE=1.
# Every case feeds made-up command text to the hook. Nothing here runs gh or
# gh-axi, no harness is started, and no issue is filed.
set -u

# shellcheck source=tests/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

unset FM_UPSTREAM_ISSUE GH_REPO GROK_AGENT GROK_HOOK_EVENT
unset FM_ROOT_OVERRIDE FM_STATE_OVERRIDE CLAUDE_PROJECT_DIR FM_TASK_ID

fm_git_identity fmtest fmtest@example.invalid
TMP_ROOT=$(fm_test_tmproot fm-issue-pretool-check)
OUT="$TMP_ROOT/out"
ERR="$TMP_ROOT/err"

UNNAMED='does not name its repository'
UPSTREAM="quartermaster's own upstream"

add_remotes() {  # <dir> [<name> <url>]...
  local dir=$1
  shift
  while [ "$#" -ge 2 ]; do
    git -C "$dir" remote add "$1" "$2"
    shift 2
  done
}

# A quartermaster-shaped checkout with the real bin/ and made-up remotes.
make_checkout() {  # <dir> [<name> <url>]...
  local dir=$1
  git init -q "$dir"
  git -C "$dir" commit -q --allow-empty -m init
  : > "$dir/AGENTS.md"
  cp -R "$ROOT/bin" "$dir/bin"
  add_remotes "$@"
  printf '%s\n' "$dir"
}

PRIMARY=$(make_checkout "$TMP_ROOT/primary" \
  origin https://github.com/acme/quartermaster.git \
  base git@github.com:widgets/firstmate.git)

payload_for() {  # <command>
  jq -cn --arg command "$1" '{tool_name:"Bash",tool_input:{command:$command}}'
}

run_claude() {  # <checkout> <command>
  payload_for "$2" | "$1/bin/fm-issue-pretool-check.sh" --claude >"$OUT" 2>"$ERR"
  RC=$?
}

expect_deny() {  # <checkout> <message> <command>
  local reason
  run_claude "$1" "$3"
  [ "$RC" -eq 2 ] || fail "must refuse, got exit $RC: $3"$'\n'"$(cat "$ERR")"
  reason=$(jq -r '.systemMessage' "$ERR" 2>/dev/null) || fail "refusal is not a deny object: $(cat "$ERR")"
  assert_contains "$reason" "$2" "wrong refusal for: $3"
}

expect_allow() {  # <checkout> <command>
  run_claude "$1" "$2"
  [ "$RC" -eq 0 ] || fail "must allow, got exit $RC: $2"$'\n'"$(cat "$ERR")"
  [ ! -s "$OUT" ] && [ ! -s "$ERR" ] || fail "an allowed command must print nothing: $2"$'\n'"$(cat "$OUT" "$ERR")"
}

deny_all() {  # <message> <command>...
  local message=$1 cmd
  shift
  for cmd in "$@"; do expect_deny "$PRIMARY" "$message" "$cmd"; done
}

allow_all() {  # <command>...
  local cmd
  for cmd in "$@"; do expect_allow "$PRIMARY" "$cmd"; done
}

test_filing_without_a_repository_is_refused() {
  deny_all "$UNNAMED" \
    'gh issue create' \
    'gh issue create --title x --body y' \
    'gh issue new -t x' \
    'gh-axi issue create --title x --body y' \
    '/usr/bin/gh issue create -t x' \
    'GH_TOKEN=abc gh issue create -t x' \
    'GH_REPO=widgets/app gh issue create -t x' \
    'gh issue create -t x --repo ""' \
    'gh api repos/{owner}/{repo}/issues -f title=x' \
    'gh api /repos/{owner}/{repo}/issues --field title=x' \
    'gh api -X POST repos/{owner}/{repo}/issues' \
    'gh api --method=POST "repos/{owner}/{repo}/issues" --input body.json' \
    'gh api repos/:owner/:repo/issues -f title=x' \
    'gh-axi api POST /repos/{owner}/{repo}/issues --field title=x' \
    'gh-axi api -X POST /repos/{owner}/{repo}/issues' \
    'gh issue create -R widgets/app -t a && gh issue create -t b'
  deny_all '--repo OWNER/REPO' 'gh issue create -t x'
  deny_all 'repos/OWNER/REPO/issues' 'gh api repos/{owner}/{repo}/issues -f title=x'
  pass "issue guard: a filing that names no repository is refused"
}

test_upstream_needs_the_marker() {
  local cmd
  for cmd in \
    'gh issue create --repo acme/quartermaster -t x' \
    'gh issue create --repo=acme/quartermaster -t x' \
    'gh issue create -R acme/quartermaster -t x' \
    'gh issue create -Racme/quartermaster -t x' \
    'gh issue create --repo Acme/Quartermaster -t x' \
    'gh issue create --repo https://github.com/acme/quartermaster -t x' \
    'gh issue create --repo github.com/acme/quartermaster -t x' \
    'gh-axi issue create --title x -R acme/quartermaster' \
    'gh api repos/acme/quartermaster/issues -f title=x' \
    'gh-axi api POST /repos/acme/quartermaster/issues --field title=x'; do
    expect_deny "$PRIMARY" "$UPSTREAM" "$cmd"
    expect_allow "$PRIMARY" "FM_UPSTREAM_ISSUE=1 $cmd"
  done
  allow_all 'url=$(FM_UPSTREAM_ISSUE=1 gh issue create -R acme/quartermaster -t x)'
  deny_all 'FM_UPSTREAM_ISSUE=1' 'gh issue create -R acme/quartermaster -t x'
  deny_all "$UPSTREAM" \
    'FM_UPSTREAM_ISSUE=0 gh issue create -R acme/quartermaster -t x' \
    'export FM_UPSTREAM_ISSUE=1; gh issue create -R acme/quartermaster -t x' \
    'FM_UPSTREAM_ISSUE=1 true && gh issue create -R acme/quartermaster -t x' \
    'gh issue create -R acme/quartermaster -t FM_UPSTREAM_ISSUE=1'
  deny_all "$UNNAMED" \
    'FM_UPSTREAM_ISSUE=1 gh issue create -t x' \
    'FM_UPSTREAM_ISSUE=1 gh api repos/{owner}/{repo}/issues -f title=x'
  pass "issue guard: filing on the upstream needs FM_UPSTREAM_ISSUE=1 in front of it"
}

test_filing_on_a_named_project_is_allowed() {
  allow_all \
    'gh issue create --repo widgets/app -t x -b y' \
    'gh issue create --repo=widgets/app -t x' \
    'gh issue create -R widgets/app -t x' \
    'gh issue create -Rwidgets/app -t x' \
    'gh issue create --title x --repo https://github.com/widgets/app' \
    'gh-axi issue create --title x --body y --repo widgets/app' \
    'gh issue create --repo "$REPO" -t x' \
    'gh api repos/widgets/app/issues -f title=x' \
    'gh-axi api POST /repos/widgets/app/issues --field title=x'
  pass "issue guard: a filing that names another repository is allowed"
}

test_reading_and_commenting_stay_allowed() {
  allow_all \
    'gh issue view 5' \
    'gh issue view 5 -R acme/quartermaster --comments' \
    'gh issue list' \
    'gh-axi issue list -R acme/quartermaster' \
    'gh issue comment 5 --body x' \
    'gh-axi issue comment 5 -R acme/quartermaster --body x' \
    'gh issue edit 5 --title x' \
    'gh issue close 5' \
    'gh issue create --help' \
    'gh-axi issue create --help' \
    'gh api repos/{owner}/{repo}/issues' \
    'gh api repos/{owner}/{repo}/issues/5' \
    'gh api -X GET repos/{owner}/{repo}/issues -f state=open' \
    'gh-axi api /repos/{owner}/{repo}/issues --field state=open' \
    'gh api repos/{owner}/{repo}/issues/5/comments -f body=x' \
    'gh-axi api POST /repos/{owner}/{repo}/issues/5/comments --field body=x' \
    'gh api repos/{owner}/{repo}/pulls -f title=x' \
    'gh pr create --title x --body y'
  pass "issue guard: viewing, listing, commenting and editing stay allowed"
}

test_text_that_only_mentions_a_filing_is_allowed() {
  allow_all \
    'git commit -m "docs: run gh issue create without --repo"' \
    'gh issue create -R widgets/app --title x --body "then gh issue create"' \
    'gh pr create -R widgets/app --body "then gh issue create"' \
    'gh issue comment 5 --body "gh issue create"' \
    'grep -rn "gh issue create" docs' \
    'echo gh issue create' \
    "echo 'gh issue create'" \
    'ls # gh issue create' \
    $'git commit -m "title\n\ngh issue create needs a repo"' \
    'git commit -m "note; gh issue create needs a repo"' \
    "printf '%s\\n' 'gh-axi issue create'" \
    "bash -c 'echo \"gh issue create\"'" \
    $'cat > notes.md <<\'EOF\'\ngh issue create\nEOF' \
    $'git commit -m "$(cat <<\'EOF\'\nDon\'t run gh issue create (yet\nEOF\n)"' \
    $'gh pr comment 5 --body-file - <<EOF\ngh issue create\nEOF'
  pass "issue guard: text that only mentions a filing is allowed"
}

test_nested_commands_are_checked() {
  deny_all "$UNNAMED" \
    'url=$(gh issue create -t x -b y)' \
    'echo "$(gh issue create -t x)"' \
    'echo `gh issue create -t x`' \
    '(cd /tmp && gh issue create -t x)' \
    '{ gh issue create -t x; }' \
    'for t in a b; do gh issue create --title "$t"; done' \
    'if true; then gh issue create -t x; fi' \
    "bash -c 'gh issue create -t x'" \
    'bash -lc "gh issue create -t x"' \
    'git status && gh issue create -t x' \
    'gh issue list -R widgets/app; gh issue create -t x' \
    $'echo start\ngh issue create -t x' \
    $'gh issue create \\\n  --title x' \
    'gh issue create --body "--repo widgets/app"' \
    $'gh issue create --title x --body "$(cat <<\'EOF\'\nIt\'s broken (see the log\nEOF\n)"' \
    $'gh issue create --title x --body-file - <<\'EOF\'\nuse --repo widgets/app\nEOF' \
    $'gh issue create --title x --body "$(cat <<EOF\nIt\'s broken (see the log\nEOF\n)"' \
    $'git commit -m "document <<EOF usage"\ngh issue create -t x'
  allow_all \
    $'gh issue create -R widgets/app --title x --body "$(cat <<\'EOF\'\nIt\'s broken (see the log\nEOF\n)"'
  pass "issue guard: filings inside substitutions, groups, loops, shells and heredoc bodies are checked"
}

test_upstream_follows_the_remotes() {
  local dir source clone
  expect_deny "$PRIMARY" "$UPSTREAM" 'gh issue create -R acme/quartermaster -t x'
  expect_deny "$PRIMARY" "$UPSTREAM" 'gh issue create -R widgets/firstmate -t x'

  dir=$(make_checkout "$TMP_ROOT/an oddly named folder" origin ssh://git@github.com/acme/quartermaster.git)
  expect_deny "$dir" "$UPSTREAM" 'gh issue create -R acme/quartermaster -t x'
  expect_allow "$dir" 'gh issue create -R widgets/firstmate -t x'

  source=$(make_checkout "$TMP_ROOT/source" origin https://github.com/acme/quartermaster)
  clone="$TMP_ROOT/local-clone"
  git clone -q "$source" "$clone"
  : > "$clone/AGENTS.md"
  cp -R "$ROOT/bin" "$clone/bin"
  expect_deny "$clone" "$UPSTREAM" 'gh issue create -R acme/quartermaster -t x'
  expect_allow "$clone" 'gh issue create -R widgets/app -t x'

  dir=$(make_checkout "$TMP_ROOT/no-remote")
  expect_allow "$dir" 'gh issue create -R acme/quartermaster -t x'
  expect_deny "$dir" "$UNNAMED" 'gh issue create -t x'
  pass "issue guard: the upstream is read from the checkout's own remotes"
}

make_tool_path() {  # <dir> <omitted-tool>
  local dir=$1 omitted=$2 tool tool_path
  fakebin=$(fm_fakebin "$dir")
  for tool in bash sh env git dirname basename cat printf sed tr grep head awk cut readlink jq node; do
    [ "$tool" != "$omitted" ] || continue
    tool_path=$(command -v "$tool") || continue
    ln -s "$tool_path" "$fakebin/$tool"
  done
  printf '%s\n' "$fakebin"
}

test_cannot_decide_means_allow() {
  local all nojq nonode broken input out rc cmd='gh issue create -t x'
  expect_allow "$PRIMARY" 'gh issue create --title "unclosed'
  for input in '' 'not json at all' '{}' '{"tool_input":{}}'; do
    rc=0
    out=$(printf '%s' "$input" | "$PRIMARY/bin/fm-issue-pretool-check.sh" --claude 2>&1) || rc=$?
    expect_code 0 "$rc" "payload '$input' must allow"
    [ -z "$out" ] || fail "payload '$input' produced output: $out"
  done

  all=$(make_tool_path "$TMP_ROOT/path-all" none)
  nojq=$(make_tool_path "$TMP_ROOT/path-nojq" jq)
  nonode=$(make_tool_path "$TMP_ROOT/path-nonode" node)
  input=$(payload_for "$cmd")
  rc=0; printf '%s' "$input" | PATH="$all" "$PRIMARY/bin/fm-issue-pretool-check.sh" --claude >/dev/null 2>&1 || rc=$?
  expect_code 2 "$rc" "control: the restricted PATH with every tool must still refuse"
  rc=0; out=$(printf '%s' "$input" | PATH="$nojq" "$PRIMARY/bin/fm-issue-pretool-check.sh" --claude 2>&1) || rc=$?
  expect_code 0 "$rc" "stdin transport must allow without jq"
  [ -z "$out" ] || fail "output without jq: $out"
  rc=0; out=$(PATH="$nonode" "$PRIMARY/bin/fm-issue-pretool-check.sh" --command "$cmd" 2>&1) || rc=$?
  expect_code 0 "$rc" "must allow without node"
  [ -z "$out" ] || fail "output without node: $out"

  broken=$(make_checkout "$TMP_ROOT/no-policy")
  expect_deny "$broken" "$UNNAMED" "$cmd"
  printf 'throw new Error("broken policy");\n' > "$broken/bin/fm-issue-command-policy.mjs"
  expect_allow "$broken" "$cmd"
  rm "$broken/bin/fm-issue-command-policy.mjs"
  expect_allow "$broken" "$cmd"
  pass "issue guard: allows when it cannot parse, read the payload, or run its tools"
}

test_harness_answers() {
  local check="$PRIMARY/bin/fm-issue-pretool-check.sh" cmd='gh issue create -t x' ok='gh issue list' rc payload

  payload=$(payload_for "$cmd")
  rc=0; printf '%s' "$payload" | "$check" --claude >"$OUT" 2>"$ERR" || rc=$?
  expect_code 2 "$rc" "claude refusal"
  [ ! -s "$OUT" ] || fail "claude refusal must leave stdout empty: $(cat "$OUT")"
  jq -e '.hookSpecificOutput.permissionDecision == "deny"' "$ERR" >/dev/null || fail "claude deny object: $(cat "$ERR")"

  rc=0; printf '%s' "$payload" | "$check" >"$OUT" 2>"$ERR" || rc=$?
  expect_code 2 "$rc" "codex refusal"
  jq -e '.hookSpecificOutput.permissionDecision == "deny"' "$ERR" >/dev/null || fail "codex deny object: $(cat "$ERR")"

  payload=$(jq -cn --arg command "$cmd" '{toolName:"run_terminal_command",toolInput:{command:$command}}')
  rc=0; printf '%s' "$payload" | "$check" >"$OUT" 2>"$ERR" || rc=$?
  expect_code 2 "$rc" "grok refusal"
  jq -e '.decision == "deny"' "$OUT" >/dev/null || fail "grok decision object: $(cat "$OUT")"

  payload=$(jq -cn --arg command "$cmd" '{cursor_version:"1",tool_name:"Shell",tool_input:{command:$command}}')
  rc=0; printf '%s' "$payload" | "$check" --cursor >"$OUT" 2>"$ERR" || rc=$?
  expect_code 0 "$rc" "cursor answers through its decision object"
  jq -e --arg m "$UNNAMED" '.permission == "deny" and (.user_message | contains($m))' "$OUT" >/dev/null \
    || fail "cursor decision object: $(cat "$OUT")"

  rc=0; "$check" --command "$cmd" >"$OUT" 2>"$ERR" || rc=$?
  expect_code 2 "$rc" "opencode and pi refusal"
  assert_contains "$(cat "$ERR")" "$UNNAMED" "opencode and pi read the reason from stderr"

  rc=0; "$check" --command "$ok" >"$OUT" 2>"$ERR" || rc=$?
  expect_code 0 "$rc" "--command allow"
  [ ! -s "$OUT" ] && [ ! -s "$ERR" ] || fail "--command allow must be silent"
  payload=$(jq -cn --arg command "$ok" '{cursor_version:"1",tool_input:{command:$command}}')
  rc=0; printf '%s' "$payload" | "$check" --cursor >"$OUT" 2>"$ERR" || rc=$?
  expect_code 0 "$rc" "cursor allow"
  [ ! -s "$OUT" ] && [ ! -s "$ERR" ] || fail "cursor allow must be silent"
  pass "issue guard: each harness gets the refusal shape it reads, and silence when allowed"
}

test_not_limited_to_the_primary_checkout() {
  local dir="$TMP_ROOT/child-wt" rc=0 out
  fm_git_worktree "$TMP_ROOT/child-base" "$dir" fm/issue-guard-test-branch
  : > "$dir/AGENTS.md"
  cp -R "$ROOT/bin" "$dir/bin"
  expect_deny "$dir" "$UNNAMED" 'gh issue create -t x'
  out=$(payload_for 'gh issue create -t x' | FM_TASK_ID=task-probe "$dir/bin/fm-issue-pretool-check.sh" --claude 2>&1) || rc=$?
  expect_code 2 "$rc" "a task worker must still be refused"
  assert_contains "$out" "$UNNAMED" "task-worker refusal"
  pass "issue guard: refuses in a linked worktree and with FM_TASK_ID set"
}

# A checkout that also carries the tracked harness registrations and adapters.
make_wired_checkout() {
  local dir harness_dir
  dir=$(make_checkout "$TMP_ROOT/wired" origin https://github.com/acme/quartermaster.git)
  mkdir -p "$dir/.claude"
  cp "$ROOT/.claude/settings.json" "$dir/.claude/settings.json"
  for harness_dir in .codex .cursor .grok .opencode .pi .omp; do
    cp -R "$ROOT/$harness_dir" "$dir/$harness_dir"
  done
  printf '%s\n' "$dir"
}

# Run every registered command that names the guard, with $1 as the payload.
run_registered() {  # <payload> <commands>
  local payload=$1 commands=$2 command
  [ -n "$commands" ] || fail "no registration runs fm-issue-pretool-check.sh"
  while IFS= read -r command <&3; do
    RC=0
    printf '%s' "$payload" | sh -c "$command" >"$OUT" 2>"$ERR" || RC=$?
  done 3<<<"$commands"
}

# Guard commands under an entry whose matcher covers the harness's shell tool,
# so a registration that could never fire does not count.
registered() {  # <tool> <entries-filter> <file>...
  local tool=$1 filter=$2
  shift 2
  jq -r --arg tool "$tool" "$filter
    | select((.matcher // \"\") as \$m
        | \$m == \"\" or \$m == \"*\" or (\$tool | test(\"^(\" + \$m + \")\$\")))
    | (.hooks[]? // .).command
    | select(contains(\"fm-issue-pretool-check.sh\"))" "$@"
}

test_tracked_registrations() {
  local wired payload
  wired=$(make_wired_checkout)

  payload=$(payload_for 'gh issue create -t x')
  CLAUDE_PROJECT_DIR="$wired" FM_TASK_ID=task-probe run_registered "$payload" \
    "$(registered Bash '.hooks.PreToolUse[]' "$wired/.claude/settings.json")"
  expect_code 2 "$RC" "tracked Claude registration must refuse"

  cd "$wired" || fail "cannot enter the wired checkout"
  run_registered "$payload" "$(registered Bash '.hooks.PreToolUse[]' "$wired/.codex/hooks.json")"
  cd "$ROOT" || fail "cannot return to the repository"
  expect_code 2 "$RC" "tracked Codex registration must refuse"

  payload=$(jq -cn '{cursor_version:"1",tool_name:"Shell",tool_input:{command:"gh issue create -t x"}}')
  CURSOR_PROJECT_DIR="$wired" run_registered "$payload" \
    "$(registered Shell '.hooks.preToolUse[]' "$wired/.cursor/hooks.json")"
  jq -e '.permission == "deny"' "$OUT" >/dev/null || fail "tracked Cursor registration must refuse: $(cat "$OUT")"

  payload=$(jq -cn '{toolName:"run_terminal_command",toolInput:{command:"gh issue create -t x"}}')
  GROK_WORKSPACE_ROOT="$wired" run_registered "$payload" \
    "$(registered Bash '.hooks.PreToolUse[]?' "$wired"/.grok/hooks/*.json)"
  expect_code 2 "$RC" "tracked Grok registration must refuse"
  pass "issue guard: the Claude, Codex, Cursor and Grok registrations refuse an unnamed filing"
}

test_tracked_adapters() {
  local wired="$TMP_ROOT/wired" out
  [ -d "$wired" ] || wired=$(make_wired_checkout)

  out=$(WIRED="$wired" FM_HOME="$wired" node --input-type=module 2>&1 <<'JS'
import { readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
const root = process.env.WIRED;
const refusal = "does not name its repository";

async function opencode() {
  const dir = `${root}/.opencode/plugins`;
  const hooks = [];
  for (const name of readdirSync(dir).filter((n) => /^fm-primary-.*check.*\.js$/.test(n))) {
    const mod = await import(pathToFileURL(`${dir}/${name}`).href);
    for (const factory of Object.values(mod)) {
      const hook = (await factory({ directory: root, worktree: root }))["tool.execute.before"];
      if (hook) hooks.push(hook);
    }
  }
  return async (command) => {
    try {
      for (const hook of hooks) await hook({ tool: "bash" }, { args: { command } });
      return "";
    } catch (error) {
      return error.message;
    }
  };
}

async function extension(path) {
  const handlers = new Map();
  const mod = await import(pathToFileURL(`${root}/${path}`).href);
  mod.default({ on: (name, handler) => handlers.set(name, handler), sendMessage() {} });
  return async (command) => {
    const result = await handlers.get("tool_call")({ type: "tool_call", toolName: "bash", input: { command } }, {});
    return result?.block ? result.reason : "";
  };
}

const adapters = {
  opencode: await opencode(),
  pi: await extension(".pi/extensions/fm-primary-turnend-guard.ts"),
  omp: await extension(".omp/extensions/fm-primary-turnend-guard.ts"),
};
for (const [name, run] of Object.entries(adapters)) {
  const denied = await run("gh issue create -t x");
  if (!denied.includes(refusal)) console.log(`${name} did not refuse an unnamed filing: ${denied}`);
  const allowed = await run("gh issue create -R widgets/app -t x");
  if (allowed) console.log(`${name} refused a named filing: ${allowed}`);
}
process.exit(0);
JS
  ) || fail "adapter drive failed: $out"
  [ -z "$out" ] || fail "$out"
  pass "issue guard: the OpenCode, Pi and omp handlers refuse an unnamed filing and allow a named one"
}

test_filing_without_a_repository_is_refused
test_upstream_needs_the_marker
test_filing_on_a_named_project_is_allowed
test_reading_and_commenting_stay_allowed
test_text_that_only_mentions_a_filing_is_allowed
test_nested_commands_are_checked
test_upstream_follows_the_remotes
test_cannot_decide_means_allow
test_harness_answers
test_not_limited_to_the_primary_checkout
test_tracked_registrations
test_tracked_adapters
