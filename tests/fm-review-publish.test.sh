#!/usr/bin/env bash
# tests/fm-review-publish.test.sh - bin/fm-review-publish.sh publishes a review item.
#
# Pins the publishing contract through the command itself: a valid item lands under
# data/reviews/<id>/ in the documented shape, every refusal leaves the home untouched,
# publishing again replaces the report but keeps the captain's recorded responses, and
# the values the schema lists are the values the command accepts.
set -euo pipefail

# shellcheck source=tests/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

command -v python3 >/dev/null 2>&1 || { echo "skip: python3 not found"; exit 0; }

TMP_ROOT=$(fm_test_tmproot fm-review-publish)
trap fm_test_cleanup EXIT
HOME_DIR="$TMP_ROOT/home"
mkdir -p "$HOME_DIR/data"
PUBLISH="$ROOT/bin/fm-review-publish.sh"
SCHEMA="$ROOT/docs/schemas/review.v1.schema.json"

publish() { FM_HOME="$HOME_DIR" "$PUBLISH" "$@"; }
field() {  # <json-file> <python expression over d>
  python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(eval(sys.argv[2]))' "$1" "$2"
}

printf '# Plan\r\nStep one\r\nStep two\r\n' >"$TMP_ROOT/doc.md"
printf 'not really a png' >"$TMP_ROOT/shot.png"
cat >"$TMP_ROOT/spec.json" <<'JSON'
{
  "summary": "A workable plan.",
  "working": ["Small steps"],
  "findings": [
    {"severity": "high", "title": "No rollback", "rule": "Reversible first", "location": {"kind": "lines", "start": 2, "end": 3}},
    {"severity": "low", "title": "Vague title", "rule": "Plain names", "id": "title", "location": {"kind": "spot", "screen": 0, "x": 0.5, "y": 0.25}}
  ],
  "decisions": [{"task": "pick-db", "question": "Which?", "options": [{"label": "A"}, {"label": "B", "answer": "Use B", "mode": "release"}]}]
}
JSON

# --- a valid item lands in the documented shape -----------------------------

out=$(publish plan-1 --title "Plan one" --project webapp --document "$TMP_ROOT/doc.md" --screen "$TMP_ROOT/shot.png=Login" --findings "$TMP_ROOT/spec.json")
assert_contains "$out" "published plan-1" "publishing reports the item"
item="$HOME_DIR/data/reviews/plan-1"
assert_equals "qm-review.v1" "$(field "$item/review.json" 'd["schema"]')" "the item names its schema"
assert_equals "report" "$(field "$item/review.json" 'd["kind"]')" "a document defaults the kind to report"
assert_equals "f1 title" "$(field "$item/review.json" '" ".join(f["id"] for f in d["findings"])')" "findings get positional ids unless they bring one"
assert_equals "A B" "$(field "$item/review.json" '" ".join(o["answer"] for o in d["decisions"][0]["options"])' | sed 's/Use B/B/')" "an option answer defaults to its label"
assert_equals "screens/01-shot.png" "$(field "$item/review.json" 'd["screens"][0]["file"]')" "screens are stored under screens/"
assert_equals "Login" "$(field "$item/review.json" 'd["screens"][0]["title"]')" "a screen keeps its caption"
assert_present "$item/screens/01-shot.png" "the screenshot is copied in"
assert_equals "3" "$(wc -l <"$item/document.md" | tr -d ' ')" "the document is stored with LF line ends and no extra line"
assert_no_grep $'\r' "$item/document.md" "carriage returns are normalised away"
pass "a valid item is written in the documented shape"

# --- every refusal names the problem and writes nothing ---------------------

refuse() {  # <expected text> <description> <args...>
  local want=$1 what=$2 rc=0 out
  shift 2
  out=$(publish "$@" 2>&1) || rc=$?
  expect_code 1 "$rc" "$what"
  assert_contains "$out" "$want" "$what names the problem"
}
base=(--title T --document "$TMP_ROOT/doc.md" --screen "$TMP_ROOT/shot.png")
mutate() {  # <python statement over d> -> writes $TMP_ROOT/bad.json
  python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); exec(sys.argv[2]); json.dump(d, open(sys.argv[3], "w"))' "$TMP_ROOT/spec.json" "$1" "$TMP_ROOT/bad.json"
}

mutate 'd["findings"][0]["location"]["end"] = 4'
refuse "1 <= start <= end <= 3" "a line range past the end" bad-lines "${base[@]}" --findings "$TMP_ROOT/bad.json"
mutate 'd["findings"][0]["severity"] = "critical"'
refuse "severity must be" "an unknown severity" bad-sev "${base[@]}" --findings "$TMP_ROOT/bad.json"
mutate 'del d["findings"][0]["rule"]'
refuse "rule must be" "a finding without its reason" bad-rule "${base[@]}" --findings "$TMP_ROOT/bad.json"
refuse "spot names screen 0, but there are 0 screens" "a spot with no screens" bad-spot --title T --document "$TMP_ROOT/doc.md" --findings "$TMP_ROOT/spec.json"
mutate 'd["decisions"][0]["options"][0]["label"] = "tab\there"'
refuse "tabs, newlines" "a tab in an answer line" bad-tab "${base[@]}" --findings "$TMP_ROOT/bad.json"
mutate 'd["decisions"][0]["options"] = d["decisions"][0]["options"][:1]'
refuse "2 to 6 options" "a decision with one option" bad-opt "${base[@]}" --findings "$TMP_ROOT/bad.json"
mutate 'd["findings"][1]["id"] = "f1"'
refuse "unique id" "a duplicate finding id" bad-dup "${base[@]}" --findings "$TMP_ROOT/bad.json"
refuse "id must be" "an id with a slash" "bad/id" "${base[@]}" --findings "$TMP_ROOT/spec.json"
refuse "give --document" "no document and no screens" bad-none --title T --findings "$TMP_ROOT/spec.json"
refuse "png, jpg, webp or gif" "a non-image screen" bad-img --title T --screen "$TMP_ROOT/doc.md" --findings "$TMP_ROOT/spec.json"
for id in bad-lines bad-sev bad-rule bad-spot bad-tab bad-opt bad-dup bad-none bad-img; do
  assert_absent "$HOME_DIR/data/reviews/$id" "a refused publish leaves no $id item"
done
assert_equals "plan-1" "$(ls -A "$HOME_DIR/data/reviews")" "nothing else, not even a stage directory, is left behind"
pass "refusals name the problem and leave the home untouched"

# --- publishing again keeps the captain's responses -------------------------

printf '{"threads":[{"id":"n1"}],"answers":{}}\n' >"$item/responses.json"
mutate 'd["findings"] = d["findings"][:1]'
publish plan-1 --title "Plan one, revised" --document "$TMP_ROOT/doc.md" --findings "$TMP_ROOT/bad.json" --kind plan >/dev/null
assert_equals "Plan one, revised" "$(field "$item/review.json" 'd["title"]')" "the report is replaced"
assert_equals "plan" "$(field "$item/review.json" 'd["kind"]')" "an explicit kind is kept"
assert_absent "$item/screens" "screens from the earlier publish are gone"
assert_grep '"n1"' "$item/responses.json" "the recorded questions survive a republish"
pass "republishing replaces the report and keeps responses"

# --- per-question decisions: one held task, many questions ------------------

python3 - "$TMP_ROOT/spec.json" "$TMP_ROOT/qs.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
d["hold"] = "design-qs"
d["questions"] = [
    {"id": "q%d" % n, "question": "Question %d?" % n,
     "options": [{"label": "a", "answer": "Take a"}, {"label": "b", "answer": "Take b", "recommended": True}] + [{"label": "o%d" % m} for m in range(4)]}
    for n in range(1, 21)]
json.dump(d, open(sys.argv[2], "w"))
PY
publish qs-1 --title Q --document "$TMP_ROOT/doc.md" --screen "$TMP_ROOT/shot.png" --findings "$TMP_ROOT/qs.json" >/dev/null || fail "20 questions of 6 options each were refused: the cap is per question"
qitem="$HOME_DIR/data/reviews/qs-1"
assert_equals "design-qs" "$(field "$qitem/review.json" 'd["hold"]')" "the item names the one held task"
assert_equals "20 6 True" "$(field "$qitem/review.json" '" ".join(map(str, [len(d["questions"]), len(d["questions"][0]["options"]), d["questions"][0]["options"][1]["recommended"]]))')" "questions keep their options and the recommended mark"
assert_equals "o0" "$(field "$qitem/review.json" 'd["questions"][0]["options"][2]["answer"]')" "a question option's answer defaults to its label"
qmutate() { python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); exec(sys.argv[2]); json.dump(d, open(sys.argv[3], "w"))' "$TMP_ROOT/qs.json" "$1" "$TMP_ROOT/bad.json"; }
qmutate 'del d["hold"]'
refuse "hold" "questions without the held task" bad-nohold "${base[@]}" --findings "$TMP_ROOT/bad.json"
qmutate 'd["questions"][0]["options"].append({"label": "seventh"})'
refuse "2 to 6 options" "a question with 7 options" bad-seven "${base[@]}" --findings "$TMP_ROOT/bad.json"
qmutate 'd["questions"][1]["id"] = "q1"'
refuse "unique id" "a duplicate question id" bad-qdup "${base[@]}" --findings "$TMP_ROOT/bad.json"
qmutate 'd["questions"][0]["options"][0]["recommended"] = True'
refuse "one recommended" "two recommended options in one question" bad-rec "${base[@]}" --findings "$TMP_ROOT/bad.json"
qmutate 'd["questions"][0]["options"][0]["answer"] = "tab\there"'
refuse "tabs, newlines" "a tab in a question answer" bad-qtab "${base[@]}" --findings "$TMP_ROOT/bad.json"
qmutate 'del d["questions"]'
refuse "questions" "a hold with no questions" bad-nq "${base[@]}" --findings "$TMP_ROOT/bad.json"
for id in bad-nohold bad-seven bad-qdup bad-rec bad-qtab bad-nq; do
  assert_absent "$HOME_DIR/data/reviews/$id" "a refused publish leaves no $id item"
done
pass "questions publish under one hold with a per-question cap, and refusals leave the home untouched"

# --- the schema and the command agree on the values they list ---------------

enum() { python3 -c 'import json,sys; s=json.load(open(sys.argv[1])); print(*eval(sys.argv[2]))' "$SCHEMA" "$1"; }
# shellcheck disable=SC2016  # "$defs" is a JSON key, not a shell expansion.
for sev in $(enum 's["$defs"]["finding"]["properties"]["severity"]["enum"]'); do
  mutate "d['findings'] = [{'severity': '$sev', 'title': 't', 'rule': 'r'}]"
  publish "sev-$sev" "${base[@]}" --findings "$TMP_ROOT/bad.json" >/dev/null || fail "the schema lists severity $sev but the command refuses it"
done
for kind in $(enum 's["properties"]["kind"]["enum"]'); do
  publish "kind-$kind" "${base[@]}" --kind "$kind" --findings "$TMP_ROOT/spec.json" >/dev/null \
    || fail "the schema lists kind $kind but the command refuses it"
done
# shellcheck disable=SC2016
for mode in $(enum 's["$defs"]["decision"]["properties"]["options"]["items"]["properties"]["mode"]["enum"]'); do
  mutate "d['decisions'][0]['options'][0]['mode'] = '$mode'"
  publish "mode-$mode" "${base[@]}" --findings "$TMP_ROOT/bad.json" >/dev/null || fail "the schema lists mode $mode but the command refuses it"
done
pass "the schema's enumerations are the command's"

# shellcheck disable=SC2016  # "$defs" is a JSON key, not a shell expansion.
python3 - "$SCHEMA" <<'PY' || fail "the schema does not describe the questions and hold the command accepts"
import json, sys
s = json.load(open(sys.argv[1]))
q = s["$defs"]["question"]
assert "hold" in s["properties"] and "questions" in s["properties"]
assert q["properties"]["options"]["minItems"] == 2 and q["properties"]["options"]["maxItems"] == 6
assert "recommended" in q["properties"]["options"]["items"]["properties"]
PY
pass "the schema describes per-question decisions"
