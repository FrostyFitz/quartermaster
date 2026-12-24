#!/usr/bin/env bash
# PreToolUse transport for the issue-filing guard: refuses an issue filing that
# does not name its repository, or that files on quartermaster's own upstream
# without FM_UPSTREAM_ISSUE=1. bin/fm-issue-command-policy.mjs owns the decision
# and docs/issue-guard.md the contract. It never executes, sources, evaluates,
# or expands the command.
#
# Unlike the cd guard it is not limited to the primary checkout and does not
# stand down under FM_TASK_ID. The upstream is read from the checkout holding
# this script, so FM_ROOT_OVERRIDE does not apply.
#
# Usage:
#   <PreToolUse JSON on stdin> | bin/fm-issue-pretool-check.sh [--claude|--cursor]
#   bin/fm-issue-pretool-check.sh --command '<cmd>'
#
# Exit/output contract (identical shape to bin/fm-cd-pretool-check.sh):
#   ALLOW - exit 0 and no output.
#   DENY - exit 2, a Claude-shaped deny object on stderr, and a Grok-shaped
#          deny object on stdout unless --claude was supplied.
#   DENY, --cursor - exit 0 and Cursor's own decision object on stdout.
#   FAIL OPEN - malformed or empty stdin, missing jq for stdin transport,
#               missing Node or policy owner, or a policy that errors.
set -u

CMD=""
CMD_SET=0
CLAUDE_MODE=0
CURSOR_MODE=0

usage() {
  cat <<'EOF'
Usage: fm-issue-pretool-check.sh [--command <cmd>] [--claude|--cursor]

With no --command, reads a PreToolUse-style JSON payload on stdin (Grok
toolInput.command, or Claude/Codex/Cursor tool_input.command).
Exits 0 to allow and 2 to deny an issue filing that does not name its
repository, or that names quartermaster's own upstream without
FM_UPSTREAM_ISSUE=1 in front of it.
The deny reason is written to stderr, with a Grok decision object on stdout
unless --claude is supplied.
With --cursor, a deny is Cursor's own decision object on stdout and exit 0.
Malformed transport and an unavailable classifier runtime fail open.
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --command)
      [ "$#" -gt 1 ] || { echo "error: --command requires a value" >&2; exit 2; }
      CMD=$2
      CMD_SET=1
      shift 2
      ;;
    --command=*)
      CMD=${1#--command=}
      CMD_SET=1
      shift
      ;;
    --claude)
      CLAUDE_MODE=1
      shift
      ;;
    --cursor)
      CURSOR_MODE=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

# Prefilter so most commands never start Node: every refused shape holds
# "issue", which quotes, backslashes, or line breaks may split. $'...' and
# $"..." are delegated because the policy decodes them.
may_file_issue() {  # <command>
  local LC_ALL=C gap="[\\\"'"$'\n\r'"]*" re
  case "$1" in *"\$'"*|*'$"'*) return 0 ;; esac
  re="i${gap}s${gap}s${gap}u${gap}e"
  [[ $1 =~ $re ]]
}

case ${BASH_SOURCE[0]} in
  */*) SELF_DIR=${BASH_SOURCE[0]%/*}; SELF_DIR=${SELF_DIR:-/} ;;
  *) SELF_DIR=. ;;
esac
SCRIPT_DIR=$(CDPATH='' cd -- "$SELF_DIR" 2>/dev/null && pwd -P) || exit 0

PAYLOAD=""
if [ "$CMD_SET" -eq 0 ]; then
  PAYLOAD=$(cat 2>/dev/null || true)
  [ -n "$PAYLOAD" ] || exit 0
  command -v jq >/dev/null 2>&1 || exit 0
  CMD=$(jq -r '(.toolInput.command // .tool_input.command // empty)' <<<"$PAYLOAD" 2>/dev/null) || exit 0
fi

[ -n "$CMD" ] && may_file_issue "$CMD" || exit 0

if [ -n "$PAYLOAD" ] && [ "$CURSOR_MODE" -eq 0 ]; then
  # shellcheck source=bin/fm-hook-host-lib.sh
  . "$SCRIPT_DIR/fm-hook-host-lib.sh"
  # A Cursor payload here is the Claude-settings duplicate Cursor also loads,
  # already evaluated by its own --cursor registration.
  ! fm_hook_payload_is_foreign_host "$PAYLOAD" || exit 0
fi

command -v node >/dev/null 2>&1 || exit 0
REASON=$(node "$SCRIPT_DIR/fm-issue-command-policy.mjs" --command "$CMD" 2>/dev/null) || exit 0
case "$REASON" in
  "Refused: "*) ;;
  *) exit 0 ;;
esac

ESCAPED=$(printf '%s' "$REASON" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr '\n' ' ')
if [ "$CURSOR_MODE" -eq 1 ]; then
  printf '{"permission":"deny","user_message":"%s"}\n' "$ESCAPED"
  exit 0
fi
printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny"},"systemMessage":"%s"}\n' "$ESCAPED" >&2
[ "$CLAUDE_MODE" -eq 1 ] || printf '{"decision":"deny","reason":"%s"}\n' "$ESCAPED"
exit 2
