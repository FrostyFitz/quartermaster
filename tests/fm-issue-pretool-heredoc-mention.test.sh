#!/usr/bin/env bash
# shellcheck disable=SC2016
# A <<WORD inside a comment or single quotes opens no heredoc, so it must not
# hide the filing on the next line from the issue-filing guard
# (docs/issue-guard.md). Made-up command text is fed to the hook; nothing here
# runs gh or gh-axi.
set -u

# shellcheck source=tests/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

TMP_ROOT=$(fm_test_tmproot fm-issue-pretool-heredoc-mention)

test_heredoc_mentions_do_not_hide_a_filing() {
  local cmd out rc
  for cmd in \
    $'echo ok # <<EOF\ngh issue create -t x' \
    $'grep \'<<EOF\' notes\ngh issue create -t x'; do
    rc=0
    out=$(jq -cn --arg command "$cmd" '{tool_name:"Bash",tool_input:{command:$command}}' \
      | "$ROOT/bin/fm-issue-pretool-check.sh" --claude 2>&1) || rc=$?
    expect_code 2 "$rc" "must refuse: $cmd"
    assert_contains "$out" 'does not name its repository' "wrong refusal for: $cmd"
  done
  pass "issue guard: a <<WORD in a comment or single quotes does not hide the next filing"
}

test_heredoc_mentions_do_not_hide_a_filing
