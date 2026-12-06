#!/usr/bin/env bash
# fm-deliver.sh - register a file Quartermaster is sending the captain.
#
# Every file handed to the captain (a build such as an Android .aab, icons,
# Reels, reports) is registered here so the deck's Deliverables page can list
# it for download instead of leaving it scattered through chat.
#
# Usage: fm-deliver.sh <path> --title <title> [--project <name>]
#
# The path must be an existing regular file; it is stored as its absolute real
# path. The entry (id, path, title, project, size, time) is appended as one
# JSON line to <data>/deliverables.jsonl, which stays private to the home. The
# deck serves only registered files, and marks an entry whose file has since
# been moved or deleted. Registering the same path again adds a newer entry.
#
# Test seam: FM_DATA_OVERRIDE moves the data directory, as for the other tools.
set -euo pipefail

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FM_ROOT="$(cd "$SELF_DIR/.." && pwd)"
FM_HOME="${FM_HOME:-$FM_ROOT}"
DATA="${FM_DATA_OVERRIDE:-$FM_HOME/data}"

die() { printf 'fm-deliver: %s\n' "$*" >&2; exit 1; }
usage() { sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; }

command -v python3 >/dev/null 2>&1 || die "python3 is required"

case "${1:-}" in
  -h|--help) usage; exit 0 ;;
  '') usage >&2; exit 2 ;;
esac
path=$1
shift
title="" project=""
while [ "$#" -gt 0 ]; do
  [ "$#" -ge 2 ] || die "$1 needs a value"
  case "$1" in
    --title) title=$2 ;;
    --project) project=$2 ;;
    *) die "unknown option: $1" ;;
  esac
  shift 2
done
[ -n "$title" ] || die "--title is required"
[ -f "$path" ] || die "not an existing file: $path"

mkdir -p "$DATA"
python3 - "$path" "$title" "$project" "$DATA/deliverables.jsonl" <<'PY'
import json, os, secrets, sys, time
path, title, project, registry = sys.argv[1:5]
real = os.path.realpath(path)
entry = {
    "id": secrets.token_hex(6),
    "path": real,
    "title": title,
    "project": project,
    "size": os.path.getsize(real),
    "registered": int(time.time()),
}
# One O_APPEND write keeps concurrent registrations from interleaving.
fd = os.open(registry, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
try:
    os.write(fd, (json.dumps(entry) + "\n").encode())
finally:
    os.close(fd)
print(f"registered {entry['id']}: {real}")
PY
