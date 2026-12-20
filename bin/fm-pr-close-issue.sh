#!/usr/bin/env bash
# Make a ship's pull request close the issue its spec recorded.
# GitHub closes an issue at merge only for a closing keyword in the PR body, and the
# no-mistakes body names the issue as a plain URL. When data/<task-id>/spec/spec.json
# records a GitHub issue in the PR's own repository and the PR's closingIssuesReferences
# lacks it, append a line `Closes #<n>` to the body. Idempotent: the appended line makes
# the issue closing, so a second run edits nothing.
# Anything else (no issue, `none`, another repository, another forge, no gh or jq, an
# unreadable PR) leaves the PR untouched. A failed edit warns on stderr. Always exits 0,
# so PR registration (bin/fm-pr-check.sh) is never blocked.
# Usage: fm-pr-close-issue.sh <task-id> <pr-url>
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FM_ROOT="${FM_ROOT_OVERRIDE:-$(cd "$SCRIPT_DIR/.." && pwd)}"
FM_HOME="${FM_HOME:-$FM_ROOT}"

[ "$#" -eq 2 ] || { echo "usage: fm-pr-close-issue.sh <task-id> <pr-url>" >&2; exit 0; }
ID=$1
URL=$2
SPEC="$FM_HOME/data/$ID/spec/spec.json"
command -v gh >/dev/null 2>&1 && command -v jq >/dev/null 2>&1 || exit 0
[ -f "$SPEC" ] || exit 0

ISSUE=$(jq -r '.issue // empty' "$SPEC" 2>/dev/null) || exit 0
[[ "$ISSUE" =~ ^https://github\.com/([^/]+/[^/]+)/issues/([0-9]+)$ ]] || exit 0
REPO=${BASH_REMATCH[1]}
N=${BASH_REMATCH[2]}
[[ "$URL" =~ ^https://github\.com/([^/]+/[^/]+)/pull/[0-9]+$ ]] && [ "${BASH_REMATCH[1]}" = "$REPO" ] || exit 0

PR=$(gh pr view "$URL" --json body,closingIssuesReferences 2>/dev/null) || exit 0
if jq -e --argjson n "$N" '[.closingIssuesReferences[]?.number] | index($n)' <<<"$PR" >/dev/null 2>&1; then
  exit 0
fi

TMP=$(mktemp) || exit 0
trap 'rm -f "$TMP"' EXIT
{ jq -r '.body // ""' <<<"$PR"; printf '\nCloses #%s\n' "$N"; } > "$TMP"
gh pr edit "$URL" --body-file "$TMP" >/dev/null 2>&1 \
  || echo "warning: could not add 'Closes #$N' to $URL" >&2
exit 0
