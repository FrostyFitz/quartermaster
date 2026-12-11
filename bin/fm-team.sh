#!/usr/bin/env bash
# fm-team.sh - connect this home to a team spec server (docs/team-specs.md).
#
# Usage:
#   fm-team.sh login <url>    save the server address and a member token (read from the terminal, never argv)
#   fm-team.sh status         show the saved address and ask the server who this token is
#
# login writes config/team ({"url": ...}) and config/team-token (mode 0600). The token is whatever
# `node deck/team/main.mjs member add <name>` printed on the server. A QM_TEAM_TOKEN environment
# variable overrides the file. Restart the deck after the first login so it starts its team client.
# The address must be https://, except http://localhost or 127.x for a trial on one machine.
set -euo pipefail

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FM_ROOT="$(cd "$SELF_DIR/.." && pwd)"
FM_HOME="${FM_HOME:-$FM_ROOT}"
CONFIG="$FM_HOME/config"

die() { printf 'fm-team: %s\n' "$*" >&2; exit 1; }
usage() { sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; }

command -v curl >/dev/null 2>&1 || die "curl is required"

# who <url> <token>: the server's answer to GET /v1/me. The token goes in a curl config on stdin, not argv.
who() {
  printf 'header = "Authorization: Bearer %s"\n' "$2" | curl -fsS --max-time 10 --config - "${1%/}/v1/me"
}

case "${1:-}" in
  -h|--help) usage ;;
  login)
    url=${2:-}
    [ -n "$url" ] || die "usage: fm-team.sh login <url>"
    printf '%s' "$url" | grep -Eq '^https://[A-Za-z0-9._-]+(:[0-9]+)?(/[A-Za-z0-9._~/-]*)?$|^http://(localhost|127(\.[0-9]{1,3}){3})(:[0-9]+)?(/[A-Za-z0-9._~/-]*)?$' \
      || die "the address must be https://host[:port] (http:// only for localhost or 127.x)"
    if [ -t 0 ]; then
      printf 'Team token (from "member add" on the server; not shown): ' >&2
      read -rs token
      printf '\n' >&2
    else
      read -r token
    fi
    printf '%s' "$token" | LC_ALL=C grep -Eq '^[!-~]+$' || die "that does not look like a token"
    answer=$(who "$url" "$token") || die "the server at $url did not accept that token"
    mkdir -p "$CONFIG"
    ( umask 077; printf '%s\n' "$token" >"$CONFIG/team-token.tmp" )
    mv "$CONFIG/team-token.tmp" "$CONFIG/team-token"
    chmod 600 "$CONFIG/team-token"
    printf '{"url": "%s"}\n' "${url%/}" >"$CONFIG/team"
    printf 'connected: %s\n' "$answer"
    echo "restart the deck (bin/fm-deck.sh stop, then start) so it starts syncing; share a spec with: bin/fm-spec.sh share <task-id>"
    ;;
  status)
    [ -s "$CONFIG/team" ] || { echo "not connected to a team (bin/fm-team.sh login <url>)"; exit 0; }
    url=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["url"])' "$CONFIG/team") || die "config/team is not valid JSON"
    token=${QM_TEAM_TOKEN:-}
    [ -n "$token" ] || { [ -r "$CONFIG/team-token" ] && token=$(tr -d '\n' <"$CONFIG/team-token"); } || true
    [ -n "$token" ] || die "address $url, but no token: run bin/fm-team.sh login $url"
    printf 'server: %s\n' "$url"
    answer=$(who "$url" "$token") || die "the server did not accept this token (revoked, or the server is down)"
    printf 'you: %s\n' "$answer"
    ;;
  *) usage >&2; exit 2 ;;
esac
