#!/usr/bin/env bash
# Behavior regression for the task-worker boundary of the tracked Claude primary
# hooks. A task worktree of this repo inherits every registration in
# .claude/settings.json, so FM_TASK_ID must make each one inert while an
# unmarked primary session keeps the same registration active.
set -u

# shellcheck source=tests/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

TMP_ROOT=$(fm_test_tmproot fm-primary-hook-scope)
export NODE_NO_WARNINGS=1

test_shared_primary_scope_excludes_task_workers() {
  local repo state status
  repo="$TMP_ROOT/shared-primary"
  state="$repo/state"
  fm_git_init_commit "$repo"
  mkdir -p "$repo/bin" "$state"
  printf '# Quartermaster scope fixture\n' > "$repo/AGENTS.md"

  FM_TASK_ID=task-probe bash -c '. "$1"; fm_primary_scope_matches "$2" "$3"' \
    _ "$ROOT/bin/fm-primary-scope-lib.sh" "$repo" "$state" >/dev/null 2>&1
  status=$?
  [ "$status" -eq 1 ] || fail "task-worker primary-scope probe exited $status, not 1"

  # shellcheck disable=SC2016 # single quotes intentional: $1/$2/$3 expand inside the bash -c script, not here
  env -u FM_TASK_ID bash -c '. "$1"; fm_primary_scope_matches "$2" "$3"' \
    _ "$ROOT/bin/fm-primary-scope-lib.sh" "$repo" "$state" >/dev/null 2>&1
  status=$?
  [ "$status" -eq 0 ] || fail "unmarked primary-scope probe exited $status, not 0"
  pass "shared primary scope is inert for task workers and active for the primary session"
}

install_command_hook_fixture() { # <root>
  local root=$1 script
  mkdir -p "$root/bin" "$root/.claude"
  printf '# Quartermaster hook fixture\n' > "$root/AGENTS.md"
  cp "$ROOT/.claude/settings.json" "$root/.claude/settings.json"
  for script in fm-sessionstart-run.sh fm-arm-pretool-check.sh fm-cd-pretool-check.sh \
    fm-subagent-pretool-check.sh fm-turnend-guard.sh fm-claude-stop-autoarm.sh \
    fm-host-mirror.sh fm-stow-guard.sh fm-issue-pretool-check.sh; do
    cat > "$root/bin/$script" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$(basename "$0")" >> "${FM_HOOK_CALLS:?}"
cat >/dev/null 2>&1 || true
exit 0
SH
    chmod +x "$root/bin/$script"
  done
}

run_registered_commands() { # <root> <calls> [task-id]
  local root=$1 calls=$2 task_id=${3-} command
  while IFS= read -r command; do
    [ -n "$command" ] || continue
    printf '{"source":"startup"}' | (
      cd "$root" && env -u FM_TASK_ID -u GROK_AGENT -u GROK_HOOK_EVENT -u GROK_HOOK_NAME \
        ${task_id:+FM_TASK_ID="$task_id"} FM_HOOK_CALLS="$calls" CLAUDE_PROJECT_DIR="$root" \
        bash -c "$command"
    )
  done < <(jq -r '.. | objects | select(.type? == "command") | .command' "$root/.claude/settings.json")
}

test_claude_hooks_respect_task_scope() {
  local root calls expected actual
  root="$TMP_ROOT/claude"
  calls="$root/calls"
  install_command_hook_fixture "$root"
  expected=$(jq '[.. | objects | select(.type? == "command")] | length' "$root/.claude/settings.json")

  run_registered_commands "$root" "$calls"
  actual=$(wc -l < "$calls" | tr -d ' ')
  [ "$actual" -eq "$expected" ] \
    || fail "primary registration invoked $actual of $expected hook commands"

  rm -f "$calls"
  # The issue-filing guard alone covers task workers too (docs/issue-guard.md).
  run_registered_commands "$root" "$calls" task-probe
  actual=$(cat "$calls" 2>/dev/null)
  [ "$actual" = fm-issue-pretool-check.sh ] \
    || fail "under FM_TASK_ID only the issue-filing guard may run, got: $actual"
  pass "Claude command hooks are active in primary sessions and, bar the issue-filing guard, inert in task workers"
}

test_arm_pretool_allows_task_workers() {
  local cmd payload out status
  cmd='bash -n bin/fm-watch.sh && echo ok'
  payload=$(jq -nc --arg c "$cmd" '{tool_name:"Bash",tool_input:{command:$c}}')
  out=$(printf '%s' "$payload" | env -u FM_TASK_ID "$ROOT/bin/fm-arm-pretool-check.sh" --claude 2>&1)
  status=$?
  expect_code 2 "$status" "unmarked arm pretool must deny the compound watcher command: $out"
  out=$(printf '%s' "$payload" | FM_TASK_ID=task-probe "$ROOT/bin/fm-arm-pretool-check.sh" --claude 2>&1)
  status=$?
  expect_code 0 "$status" "task-worker arm pretool: $out"
  [ -z "$out" ] || fail "task-worker arm pretool printed output: $out"
  out=$(FM_TASK_ID=task-probe "$ROOT/bin/fm-arm-pretool-check.sh" --command "$cmd" 2>&1)
  status=$?
  expect_code 0 "$status" "task-worker arm pretool --command: $out"
  pass "the arm pretool check denies the command for a primary and allows it in a task worker"
}

test_shared_primary_scope_excludes_task_workers
test_claude_hooks_respect_task_scope
test_arm_pretool_allows_task_workers
