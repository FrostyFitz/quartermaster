#!/usr/bin/env bash
# fm-conformance-status.sh - post the quartermaster/conformance commit status on a PR head.
#
# Usage: fm-conformance-status.sh <owner/repo> <sha> pending|failure|success <description>
#
# The status rides on the forge's own checks, so bin/fm-pr-merge.sh's green-checks rule refuses a merge
# while a conformance review is pending or has open High items. A later push (a new head) carries no
# status at all, and that rule does not refuse for an absent status, so this does not cover it at merge.
# Posting is best-effort: a failure (no write access to the repository, no network) prints
# a warning and still exits 0, because the worker's done: gate (bin/fm-dod-lib.sh) is the sure block.
# Test seam: FM_SPEC_GH names a stand-in for gh.
set -euo pipefail
[ "$#" -eq 4 ] || { echo "usage: fm-conformance-status.sh <owner/repo> <sha> pending|failure|success <description>" >&2; exit 2; }
repo=$1 sha=$2 state=$3 desc=$4
case "$state" in pending|failure|success) ;; *) echo "fm-conformance-status: state must be pending, failure or success, not: $state" >&2; exit 2 ;; esac
"${FM_SPEC_GH:-gh}" api "repos/$repo/statuses/$sha" -f "state=$state" -f "context=quartermaster/conformance" -f "description=${desc:0:140}" >/dev/null 2>&1 \
  || echo "fm-conformance-status: could not post the $state status on $repo@${sha:0:12}; the done: gate still enforces the verdict" >&2
exit 0
