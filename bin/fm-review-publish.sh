#!/usr/bin/env bash
# fm-review-publish.sh - publish a review item for the captain to read in the deck.
#
# A review item is anything the supervisor hands the captain to judge: a scout
# report, a plan, a PR description, email copy, or screenshots of UI work. It is
# a directory under the home's data/reviews/<id>/ holding review.json plus its
# attachments; docs/reviews.md owns the format and when to publish, and
# docs/schemas/review.v1.schema.json is the schema.
#
# Usage:
#   fm-review-publish.sh <id> --title <title> --findings <file.json>
#                        [--kind report|plan|pr|email|screens|other] [--project <name>]
#                        [--document <file.md>] [--screen <image>[=<caption>]]...
#
# At least one of --document and --screen is required. <file.json> holds the
# supervisor's reading of the material:
#   { "summary": "...", "working": ["..."],
#     "findings":  [ { "severity": "high|medium|low", "title": "...", "rule": "...",
#                      "detail": "...",
#                      "location": {"kind":"lines","start":12,"end":14}
#                                | {"kind":"spot","screen":0,"x":0.4,"y":0.2} } ],
#     "decisions": [ { "task": "<held task id>", "question": "...",
#                      "options": [ {"label":"...","answer":"...","mode":"done|release"} ] } ] }
# `id` on a finding is optional (f1, f2, ... by position). `answer` defaults to the
# label and `mode` to done. Line numbers count the lines of the document as
# published (a trailing newline does not add a line). A spot is a fraction of the
# screen's width and height from its top-left corner.
#
# Publishing the same id again replaces the item's report, document and screens
# but keeps the questions the captain asked and the answers they gave
# (responses.json, written by the deck). Everything is validated before anything
# is written; a refusal leaves the existing item untouched. A decision's task
# must already be held for the captain (fm-captain-hold.sh hold), and the deck
# only offers its buttons while that hold is open. `questions` (up to 60, each with
# 2 to 6 options and at most one recommended) are answered one click at a time under
# the single task named by `hold`, which closes when the last is answered or the
# captain presses Done for now; docs/reviews.md owns the contract.
#
# Test seam: FM_DATA_OVERRIDE moves the data directory, as for the other tools.
set -euo pipefail

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FM_ROOT="$(cd "$SELF_DIR/.." && pwd)"
FM_HOME="${FM_HOME:-$FM_ROOT}"
DATA="${FM_DATA_OVERRIDE:-$FM_HOME/data}"

die() { printf 'fm-review-publish: %s\n' "$*" >&2; exit 1; }
usage() { sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; }

command -v python3 >/dev/null 2>&1 || die "python3 is required"

id="" title="" kind="" project="" document="" findings=""
screens=()
case "${1:-}" in
  -h|--help) usage; exit 0 ;;
  '') usage >&2; exit 2 ;;
esac
id=$1
shift
while [ "$#" -gt 0 ]; do
  [ "$#" -ge 2 ] || die "$1 needs a value"
  case "$1" in
    --title) title=$2 ;;
    --kind) kind=$2 ;;
    --project) project=$2 ;;
    --document) document=$2 ;;
    --screen) screens+=("$2") ;;
    --findings) findings=$2 ;;
    *) die "unknown option: $1" ;;
  esac
  shift 2
done
[ -n "$title" ] || die "--title is required"
[ -n "$findings" ] || die "--findings is required"

mkdir -p "$DATA/reviews"
# The stage lives beside the final directory so the swap below is a rename.
stage=$(mktemp -d "$DATA/reviews/.stage.XXXXXX")
trap 'rm -rf "$stage"' EXIT

python3 - "$id" "$title" "$kind" "$project" "$document" "$findings" "$stage" "${screens[@]+"${screens[@]}"}" <<'PY'
import json, os, re, shutil, sys
from datetime import datetime, timezone

rid, title, kind, project, document, findings_file, stage, *screen_args = sys.argv[1:]

def die(msg):
    sys.exit("fm-review-publish: " + msg)

def text(value, name, limit, required=True):
    if value is None and not required:
        return None
    if not isinstance(value, str) or (required and not value.strip()):
        die("%s must be a non-empty string" % name)
    if len(value) > limit:
        die("%s is longer than %d characters" % (name, limit))
    return value

if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,63}", rid):
    die("id must be lowercase letters, digits, '.', '_' or '-' (at most 64, starting with a letter or digit)")
text(title, "title", 200)
if not kind:
    kind = "report" if document else "screens"
if kind not in ("report", "plan", "pr", "email", "screens", "other"):
    die("kind must be report, plan, pr, email, screens or other")
if project:
    text(project, "project", 100)
if not document and not screen_args:
    die("give --document, --screen, or both")
if len(screen_args) > 20:
    die("at most 20 screens")

try:
    with open(findings_file, encoding="utf-8") as fh:
        spec = json.load(fh)
except (OSError, ValueError) as e:
    die("cannot read --findings: %s" % e)
if not isinstance(spec, dict):
    die("--findings must hold a JSON object")
extra = set(spec) - {"summary", "working", "findings", "decisions", "hold", "questions"}
if extra:
    die("unknown key in --findings: %s" % ", ".join(sorted(extra)))

item = {"schema": "qm-review.v1", "id": rid, "title": title, "kind": kind}
if project:
    item["project"] = project
item["published"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
item["summary"] = text(spec.get("summary"), "summary", 4000)
working = spec.get("working", [])
if not isinstance(working, list) or len(working) > 20:
    die("working must be a list of at most 20 strings")
item["working"] = [text(w, "working entry", 500) for w in working]

# Attachments. The document is stored as document.md with LF line ends.
line_count = 0
if document:
    try:
        with open(document, "rb") as fh:
            raw = fh.read(1024 * 1024 + 1)
        body = raw.decode("utf-8")
    except (OSError, UnicodeDecodeError) as e:
        die("cannot read --document as UTF-8 text: %s" % e)
    if len(raw) > 1024 * 1024:
        die("--document is larger than 1 MiB")
    body = body.replace("\r\n", "\n").replace("\r", "\n")
    if "\x00" in body:
        die("--document is not text")
    line_count = len(body[:-1].split("\n") if body.endswith("\n") else body.split("\n"))
    with open(os.path.join(stage, "document.md"), "w", encoding="utf-8") as fh:
        fh.write(body)
    item["document"] = {"file": "document.md"}

screens = []
if screen_args:
    os.mkdir(os.path.join(stage, "screens"))
for n, arg in enumerate(screen_args, 1):
    path, _, caption = arg.partition("=")
    base, ext = os.path.splitext(os.path.basename(path))
    ext = ext.lower()
    if ext not in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
        die("screen %s must be a png, jpg, webp or gif image" % path)
    if not os.path.isfile(path) or os.path.getsize(path) > 10 * 1024 * 1024:
        die("screen %s must be a file of at most 10 MiB" % path)
    safe = re.sub(r"[^A-Za-z0-9._-]+", "-", base).strip("-.")[:40] or "screen"
    name = "screens/%02d-%s%s" % (n, safe, ext)
    shutil.copyfile(path, os.path.join(stage, name))
    screens.append({"file": name, "title": text(caption or base, "screen caption", 100)})
if screens:
    item["screens"] = screens

# Findings.
finding_list = spec.get("findings")
if not isinstance(finding_list, list) or len(finding_list) > 100:
    die("findings must be a list of at most 100 findings (an empty list is fine)")
seen, out = set(), []
for n, f in enumerate(finding_list, 1):
    where = "finding %d" % n
    if not isinstance(f, dict):
        die("%s must be an object" % where)
    extra = set(f) - {"id", "severity", "title", "detail", "rule", "location"}
    if extra:
        die("%s has unknown key %s" % (where, ", ".join(sorted(extra))))
    fid = f.get("id", "f%d" % n)
    if not isinstance(fid, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,31}", fid) or fid in seen:
        die("%s needs a unique id of letters, digits, '.', '_' or '-'" % where)
    seen.add(fid)
    if f.get("severity") not in ("high", "medium", "low"):
        die("%s severity must be high, medium or low" % where)
    entry = {"id": fid, "severity": f["severity"], "title": text(f.get("title"), where + " title", 200)}
    if "detail" in f:
        entry["detail"] = text(f["detail"], where + " detail", 2000)
    entry["rule"] = text(f.get("rule"), where + " rule", 200)
    loc = f.get("location")
    if loc is not None:
        if not isinstance(loc, dict) or loc.get("kind") not in ("lines", "spot"):
            die('%s location needs kind "lines" or "spot"' % where)
        if loc["kind"] == "lines":
            if set(loc) != {"kind", "start", "end"}:
                die("%s lines location takes exactly kind, start and end" % where)
            s, e = loc["start"], loc["end"]
            if not document:
                die("%s points at lines but there is no --document" % where)
            if type(s) is not int or type(e) is not int or not 1 <= s <= e <= line_count:
                die("%s lines must satisfy 1 <= start <= end <= %d" % (where, line_count))
        else:
            if set(loc) != {"kind", "screen", "x", "y"}:
                die("%s spot location takes exactly kind, screen, x and y" % where)
            if type(loc["screen"]) is not int or not 0 <= loc["screen"] < len(screens):
                die("%s spot names screen %r, but there are %d screens" % (where, loc["screen"], len(screens)))
            for axis in ("x", "y"):
                v = loc[axis]
                if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= v <= 1:
                    die("%s spot %s must be a number from 0 to 1" % (where, axis))
        entry["location"] = loc
    out.append(entry)
item["findings"] = out

# Options for a decision or a question. A tab or newline would break the keyed answer line the deck sends.
def options(where, opts, modes):
    if not isinstance(opts, list) or not 2 <= len(opts) <= 6:
        die("%s needs 2 to 6 options" % where)
    allowed = {"label", "answer", "mode"} if modes else {"label", "answer", "recommended"}
    o_out = []
    for m, o in enumerate(opts, 1):
        if not isinstance(o, dict) or set(o) - allowed:
            die("%s option %d takes exactly %s" % (where, m, ", ".join(sorted(allowed))))
        label = text(o.get("label"), "%s option %d label" % (where, m), 80)
        answer = text(o.get("answer", label), "%s option %d answer" % (where, m), 300)
        for s in (label, answer):
            if re.search(r"[\x00-\x1f\x7f]", s):
                die("%s option %d must not contain tabs, newlines or control characters" % (where, m))
        entry = {"label": label, "answer": answer}
        if modes:
            entry["mode"] = o.get("mode", "done")
            if entry["mode"] not in ("done", "release"):
                die("%s option %d mode must be done or release" % (where, m))
        elif "recommended" in o:
            if o["recommended"] is not True and o["recommended"] is not False:
                die("%s option %d recommended must be true or false" % (where, m))
            if o["recommended"]:
                entry["recommended"] = True
        o_out.append(entry)
    if sum(1 for o in o_out if o.get("recommended")) > 1:
        die("%s may mark at most one recommended option" % where)
    return o_out

# Decisions.
decisions = spec.get("decisions", [])
if not isinstance(decisions, list) or len(decisions) > 10:
    die("decisions must be a list of at most 10")
tasks, dec_out = set(), []
for n, d in enumerate(decisions, 1):
    where = "decision %d" % n
    if not isinstance(d, dict) or set(d) - {"task", "question", "options"}:
        die("%s takes exactly task, question and options" % where)
    task = d.get("task")
    if not isinstance(task, str) or not re.fullmatch(r"[A-Za-z0-9._-]{1,128}", task) or task in tasks:
        die("%s needs a unique task id (the backlog task held for the captain)" % where)
    tasks.add(task)
    o_out = options(where, d.get("options"), modes=True)
    dec_out.append({"task": task, "question": text(d.get("question"), where + " question", 500), "options": o_out})
if dec_out:
    item["decisions"] = dec_out

# Questions: many questions answered under the one task named by hold, each with its own options.
hold, questions = spec.get("hold"), spec.get("questions")
if questions is not None or hold is not None:
    if not isinstance(questions, list) or not 1 <= len(questions) <= 60:
        die("hold needs questions: a list of 1 to 60 questions")
    if not isinstance(hold, str) or not re.fullmatch(r"[A-Za-z0-9._-]{1,128}", hold):
        die("questions need a hold: the id of the one backlog task held for the captain")
    if hold in tasks:
        die("hold %s is already the task of a decision; questions need their own held task" % hold)
    qids, q_out = set(), []
    for n, q in enumerate(questions, 1):
        where = "question %d" % n
        if not isinstance(q, dict) or set(q) - {"id", "question", "options"}:
            die("%s takes exactly id, question and options" % where)
        qid = q.get("id")
        if not isinstance(qid, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,31}", qid) or qid in qids:
            die("%s needs a unique id of letters, digits, '.', '_' or '-'" % where)
        qids.add(qid)
        q_out.append({"id": qid, "question": text(q.get("question"), where + " text", 500), "options": options(where, q.get("options"), modes=False)})
    item["hold"] = hold
    item["questions"] = q_out

with open(os.path.join(stage, "review.json"), "w", encoding="utf-8") as fh:
    json.dump(item, fh, indent=2, ensure_ascii=False)
    fh.write("\n")
PY

dest="$DATA/reviews/$id"
if [ -e "$dest/responses.json" ]; then
  cp -p "$dest/responses.json" "$stage/responses.json"
fi
# ponytail: two renames, so a deck read in the gap sees the item missing for an instant, and a response written in
# that gap is lost; fine for one supervisor publishing by hand, add a lock if publishing is ever automated.
if [ -e "$dest" ]; then
  mv "$dest" "$stage.old"
  mv "$stage" "$dest"
  rm -rf "$stage.old"
else
  mv "$stage" "$dest"
fi
chmod 755 "$dest"
trap - EXIT
printf 'published %s (open /review/%s in the deck)\n' "$id" "$id"
