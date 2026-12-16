#!/usr/bin/env bash
# fm-otel.sh - opt-in OpenTelemetry metrics: fleet numbers out, worker telemetry in.
#
# docs/configuration.md ("OpenTelemetry metrics") owns the setup and metric
# contract. This header owns only the mechanics.
#
# Off unless the standard OTEL_EXPORTER_OTLP_ENDPOINT is set, in the process
# environment or in $FM_HOME/.env (the environment wins). The other standard
# settings read the same way: OTEL_EXPORTER_OTLP_HEADERS, OTEL_EXPORTER_OTLP_PROTOCOL
# and OTEL_RESOURCE_ATTRIBUTES.
#
# Usage:
#   fm-otel.sh emit                          send the fleet metrics added since the last send
#   fm-otel.sh status                        say whether it is on and where it stands
#   fm-otel.sh worker-env <project> <kind>   print the `export` lines a Claude worker needs
#
# Metrics are going-forward only.
# The first emit, with no state file, starts at the end of the ledger, so history is never counted.
# That first send carries only the running gauge.
#
# emit derives its metrics (bin/fm-otel.jq) from the fleet activity ledger
# (docs/fleet-ledger.md), so it needs config/fleet-ledger on. It remembers how
# many ledger lines it has sent in state/.otel-state ("<lines> <last-send>
# <retry-after>") and posts OTLP/HTTP JSON with delta temporality to
# <endpoint>/v1/metrics through curl. The headers reach curl on its stdin config,
# never its argument list, and are never printed or stored. A failed send leaves
# the position alone and pauses retries for FM_OTEL_RETRY_SECS (default 60); with
# nothing new it still refreshes the running gauge every FM_OTEL_REFRESH_SECS
# (default 60). FM_OTEL_NOW overrides the clock for tests. gRPC is not spoken:
# emit declines with a reason in status, while workers still get the setting.
#
# Exit status: emit and worker-env exit 0 whatever happens, because they run
# beside the work they observe; 2 on a usage error.
set -u
export LC_ALL=C

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FM_ROOT="${FM_ROOT_OVERRIDE:-$(cd "$SCRIPT_DIR/.." && pwd)}"
FM_HOME="${FM_HOME:-${FM_ROOT_OVERRIDE:-$FM_ROOT}}"
STATE="${FM_STATE_OVERRIDE:-$FM_HOME/state}"
CONFIG="${FM_CONFIG_OVERRIDE:-$FM_HOME/config}"
LEDGER="$STATE/fleet-ledger.jsonl"
OTEL_STATE="$STATE/.otel-state"
# shellcheck source=bin/fm-env-lib.sh
. "$SCRIPT_DIR/fm-env-lib.sh"

# cfg <NAME>: the environment's value, else the home's .env.
cfg() {
  local v=${!1:-}
  [ -n "$v" ] || v=$(fmx_env_get "$1" "$FM_HOME/.env")
  printf '%s' "$v"
}

ENDPOINT=$(cfg OTEL_EXPORTER_OTLP_ENDPOINT)
PROTOCOL=$(cfg OTEL_EXPORTER_OTLP_PROTOCOL)
NOW=${FM_OTEL_NOW:-$(date +%s)}

usage() {
  echo "usage: fm-otel.sh emit | status | worker-env <project> <kind>" >&2
  exit 2
}

# kv_json <a=b,c=d>: the pairs as a JSON object (first = splits; empty pairs skipped).
kv_json() {  # prints {} for an empty list
  printf '%s\n' "$1" | jq -Rc 'split(",") | map(select(contains("=")) | {key: (split("=")[0] | gsub("^\\s+|\\s+$"; "")), value: (split("=")[1:] | join("="))}) | from_entries'
}

shq() { printf "'%s'" "${1//\'/\'\\\'\'}"; }

# Why emit would send nothing, or empty when it would send.
declined_reason() {
  if [ -z "$ENDPOINT" ]; then echo "off (OTEL_EXPORTER_OTLP_ENDPOINT is not set)"
  elif [ "$PROTOCOL" = grpc ]; then echo "declined (OTEL_EXPORTER_OTLP_PROTOCOL=grpc is not spoken by the fleet emitter; use http/json or http/protobuf)"
  elif [ ! -e "$CONFIG/fleet-ledger" ]; then echo "waiting (the fleet metrics need the fleet ledger: touch $CONFIG/fleet-ledger)"
  fi
}

cmd_status() {
  local why pos=0 last=0 retry=0
  why=$(declined_reason)
  if [ -n "$why" ]; then echo "otel: $why"; return 0; fi
  [ ! -f "$OTEL_STATE" ] || read -r pos last retry < "$OTEL_STATE" || true
  echo "otel: on, sending to $(printf '%s' "$ENDPOINT" | sed 's#//[^/@]*@#//#')"
  echo "otel: ledger lines sent $pos, last send ${last:-0}, retry not before ${retry:-0}"
}

cmd_worker_env() {
  [ $# -eq 2 ] || usage
  local res
  [ -n "$ENDPOINT" ] || return 0
  res=$(cfg OTEL_RESOURCE_ATTRIBUTES)
  clean() { printf '%s' "$1" | tr -d ',=\n'; }
  res="${res:+$res,}quartermaster.home=$(clean "$(basename "$FM_HOME")"),quartermaster.project=$(clean "$1"),quartermaster.task_kind=$(clean "$2")"
  printf 'export CLAUDE_CODE_ENABLE_TELEMETRY=1; export OTEL_METRICS_EXPORTER=otlp; '
  printf 'export OTEL_EXPORTER_OTLP_ENDPOINT=%s; ' "$(shq "$ENDPOINT")"
  printf 'export OTEL_EXPORTER_OTLP_PROTOCOL=%s; ' "$(shq "${PROTOCOL:-http/protobuf}")"
  [ -z "$(cfg OTEL_EXPORTER_OTLP_HEADERS)" ] || printf 'export OTEL_EXPORTER_OTLP_HEADERS=%s; ' "$(shq "$(cfg OTEL_EXPORTER_OTLP_HEADERS)")"
  printf 'export OTEL_RESOURCE_ATTRIBUTES=%s;' "$(shq "$res")"
}

# curl config lines for the configured headers, on stdout (for curl's stdin only).
curl_config() {
  local pair name value
  while IFS= read -r pair; do
    name=${pair%%=*}
    value=${pair#*=}
    value=$(printf '%b' "${value//%/\\x}")
    name=$(printf '%s' "$name" | tr -d '[:cntrl:]')
    value=$(printf '%s' "$value" | tr -d '[:cntrl:]')
    printf 'header = "%s: %s"\n' "${name//[\\\"]/}" "${value//[\\\"]/}"
  done < <(printf '%s' "$(cfg OTEL_EXPORTER_OTLP_HEADERS)" | tr ',' '\n' | grep '=')
}

save_state() {  # <pos> <last-send> <retry-after>
  printf '%s %s %s\n' "$1" "$2" "$3" > "$OTEL_STATE.$$" && mv -f "$OTEL_STATE.$$" "$OTEL_STATE"
}

cmd_emit() {
  local pos=0 last=0 retry=0 total start rc
  [ -z "$(declined_reason)" ] && [ -f "$LEDGER" ] || return 0
  command -v jq >/dev/null 2>&1 || return 0
  if command -v flock >/dev/null 2>&1; then
    exec 9>"$STATE/.otel.lock"
    flock -n 9 || return 0
  fi
  total=$(wc -l < "$LEDGER" | tr -d ' ')
  if [ -f "$OTEL_STATE" ]; then read -r pos last retry < "$OTEL_STATE" || true; else pos=$total; fi
  case "$pos$last$retry" in *[!0-9]*) pos=0 last=0 retry=0 ;; esac
  [ "$total" -gt 0 ] || return 0
  [ "$total" -ge "$pos" ] || pos=0
  [ "$retry" -le "$NOW" ] || return 0
  if [ "$total" -eq "$pos" ] && [ $((NOW - last)) -lt "${FM_OTEL_REFRESH_SECS:-60}" ]; then return 0; fi
  start=$last
  [ "$start" -gt 0 ] || start=$NOW
  BODY=$(mktemp "${TMPDIR:-/tmp}/fm-otel.XXXXXX") || return 0
  local body=$BODY
  trap 'rm -f "${BODY:-}"' EXIT
  head -n "$total" "$LEDGER" | jq -nRc "[inputs | (fromjson? // null)]" \
    | jq -c --argjson pos "$pos" --argjson now "$NOW" --argjson start "$start" --arg home "$(basename "$FM_HOME")" \
        --argjson resource "$(kv_json "$(cfg OTEL_RESOURCE_ATTRIBUTES)")" -f "$SCRIPT_DIR/fm-otel.jq" > "$body" 2>/dev/null \
    || { save_state "$pos" "$last" $((NOW + ${FM_OTEL_RETRY_SECS:-60})); return 0; }
  # A refresh with nothing running has nothing to say; new ledger lines are always posted.
  if [ "$total" -eq "$pos" ] && jq -e '.resourceMetrics[0].scopeMetrics[0].metrics | length == 0' "$body" >/dev/null 2>&1; then
    save_state "$total" "$NOW" 0
    return 0
  fi
  if command -v curl >/dev/null 2>&1 && curl_config | curl -sS --fail -o /dev/null --max-time 5 -K - \
      -X POST -H 'Content-Type: application/json' --data-binary "@$body" "${ENDPOINT%/}/v1/metrics" >/dev/null 2>&1; then
    save_state "$total" "$NOW" 0
  else
    rc=$((NOW + ${FM_OTEL_RETRY_SECS:-60}))
    save_state "$pos" "$last" "$rc"
  fi
  return 0
}

case "${1:-}" in
  emit) [ $# -eq 1 ] || usage; cmd_emit </dev/null >/dev/null 2>&1; exit 0 ;;
  status) [ $# -eq 1 ] || usage; cmd_status ;;
  worker-env) shift; cmd_worker_env "$@" ;;
  *) usage ;;
esac
