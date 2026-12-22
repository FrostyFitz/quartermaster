#!/usr/bin/env python3
"""fm-spec-review.py - the records and rules behind fm-spec.sh's test review and conformance review.

fm-spec.sh owns the commands, holds and markers; this file owns spec.json's review records, the
three-level switch resolution, the independence / completeness / cap checks, and the conformance
verdict. docs/specs.md ("Reviews") owns the behavior. Standard library only.

Usage (all take the spec directory first; failures print "fm-spec: <reason>" and exit 1):
  criteria <dir>                                     refuse a spec with no readable acceptance criteria
  resolve <dir|-> <kind> <project> <data> <config>   kind test|conformance; prints "<on|off> (<source>)"
  state <dir> <data> <config>                        JSON for the deck
  test-state <dir>                                   "<none|working|ready|stale|unreviewed> <open|capped>"
  record <dir> <kind> --reviewer R [--session S] [--builder-session B] [--head H] [--since S --repo R]
                       (--file F | --unavailable WHY)
  revise <dir> [<path> <blob>]...                    count a reviewer-driven test revision (refuses over the cap)
  close-window <dir>                                 the tests hold opened: later revisions are the owner's
  session <dir> <id>                                 remember the builder's session id
  grant <dir> <kind>                                 the owner grants one more round
  cap-choice <dir> <kind> accept|stop                the owner's other two answers at a cap
  verify <dir> <data> <config> --head H [--repo R] [--if-spec]
  as-built <dir> <item> accepted|deferred --note N [--issue URL]
  cap-text <dir> <kind>                              plain words for the cap-reached decision
"""
import argparse
import datetime
import hashlib
import json
import os
import re
import subprocess
import sys

CAP_TEST_PASSES = 2
CAP_TEST_REVISIONS = 1
CAP_CONF_REVIEWS = 3
CAP_CONF_FIXES = 2

KINDS = {  # kind: (spec.json key, registry token, home config file, built-in default)
    "test": ("test_switch", "test-review", "test-review", "on"),
    "conformance": ("conformance_switch", "conformance", "conformance-review", "off"),
}
VERDICTS = ("met", "partly", "not met", "not verifiable here", "approved difference")
CLOSED = ("met", "approved difference")


def die(msg):
    sys.exit("fm-spec: " + msg)


def load(d):
    try:
        return json.load(open(os.path.join(d, "spec.json")))
    except (OSError, ValueError):
        die("no readable spec.json in %s" % d)


def save(d, data):
    f = os.path.join(d, "spec.json")
    with open(f + ".tmp", "w") as out:
        json.dump(data, out, indent=2)
        out.write("\n")
    os.replace(f + ".tmp", f)


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def read(path):
    try:
        return open(path).read()
    except OSError:
        return ""


def resolve(kind, project, spec, data, config):
    """The effective switch for a kind: the spec, then the project's registry token, then the home's config file, then the default."""
    key, token, cfg, default = KINDS[kind]
    v = spec.get(key)
    if v is not None:
        if v not in ("on", "off"):
            die("spec.json %s must be on or off, not: %s" % (key, v))
        return v, "spec"
    for line in read(os.path.join(data, "projects.md")).splitlines():
        m = re.match(r"- (\S+) \[([^\]]*)\]", line)
        if m and project and m.group(1) == project:
            for t in m.group(2).split():
                if t.startswith(token + "="):
                    val = t[len(token) + 1:]
                    if val not in ("on", "off"):
                        die("%s=%s for project %s must be on or off" % (token, val, project))
                    return val, "project " + project
    for line in read(os.path.join(config, cfg)).splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            if line not in ("on", "off"):
                die("config/%s must hold on or off, not: %s" % (cfg, line))
            return line, "config/" + cfg
    return default, "default"


def tests_rev(d):
    files = (d.get("tests") or {}).get("files") or {}
    return hashlib.sha1(json.dumps(files, sort_keys=True).encode()).hexdigest()[:12]


def test_state(dirp, d):
    if os.path.exists(os.path.join(dirp, "test-review.working")):
        return "working"
    r = d.get("test_review") or {}
    if not r.get("at"):
        return "none"
    if r.get("rev") != tests_rev(d):
        return "stale"
    return "unreviewed" if r.get("status") == "unreviewed" else "ready"


TOOL_AC = re.compile(r"^(?:(#{1,6})\s+Acceptance (?:criteria|scenarios)[^\n]*\n(.*?)(?=^(?!\1#)#{1,6}\s|\Z)"
                     r"|\*\*Acceptance (?:criteria|scenarios)[^\n]*\n(.*?)(?=^#{1,6}\s|^\*\*|\Z))", re.M | re.S | re.I)


def ac_ids(dirp):
    covers = (load(dirp).get("tool") or {}).get("covers")
    if covers:
        body = "\n".join(m.group(2) or m.group(3) or "" for f in covers for m in TOOL_AC.finditer(read(os.path.join(dirp, "tool", f))))
    else:
        m = re.search(r"^##\s+Acceptance criteria[^\n]*\n(.*?)(?=^##\s|\Z)", read(os.path.join(dirp, "spec.md")), re.M | re.S)
        body = m.group(1) if m else ""
    n = len(re.findall(r"^\s{0,3}(?:[-*]|\d+[.)])\s+\S", body, re.M))
    return ["AC%d" % i for i in range(1, n + 1)]


def mockup_ids(dirp):
    text = read(os.path.join(dirp, "spec.md"))
    files = [f for f in re.findall(r"!\[[^\]]*\]\(([^)\s]+)\)", text) if os.path.isfile(os.path.join(dirp, f))]
    return ["M%d" % i for i in range(1, len(files) + 1)]


def rows(path):
    out = []
    for line in read(path).splitlines():
        if not line.strip().startswith("|"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if all(re.fullmatch(r":?-+:?", c) for c in cells) or cells[0].lower() == "id":
            continue
        out.append(cells)
    return out


def take(r, used, cap, what, kind, task):
    """Refuse past the cap; each round the owner granted raises every cap of this kind by one."""
    if used < cap + r.get("granted", 0):
        return
    die("%s cap reached (%d): nothing runs again; put the remaining findings to the owner with: fm-spec.sh request %s --review-cap %s" % (what, cap, task, kind))


def is_open_high(it):
    return it.get("severity") == "high" and it.get("verdict") not in CLOSED and not it.get("resolved")


def cmd_record(a):
    d = load(a.dir)
    task = d.get("task", "")
    if a.reviewer == task:
        die("the reviewer must not be the builder: %s is this task's own worker" % a.reviewer)
    builder = a.builder_session or d.get("builder_session")
    if a.session and builder and a.session == builder:
        die("the reviewer's session is the builder's session; a review must come from a separate session")
    if bool(a.file) == bool(a.unavailable):
        die("give the reviewer's report with --file, or --unavailable <reason> when no review could run")
    if a.file and not os.path.isfile(a.file):
        die("no such report: %s" % a.file)
    if a.kind == "test":
        record_test(a, d, task)
    else:
        record_conformance(a, d, task)


def require_ac(dirp):
    if not ac_ids(dirp):
        die("no acceptance criteria can be read: spec.md needs bullets under '## Acceptance criteria' (with a spec tool, its covered files need them under an 'Acceptance criteria' or 'Acceptance scenarios' heading or bold label)")


def record_test(a, d, task):
    if a.file and not (d.get("tests") or {}).get("files"):
        die("no tests are recorded for %s: there is nothing to review" % task)
    r = d.get("test_review") or {}
    take(r, r.get("passes", 0), CAP_TEST_PASSES, "test review", "test", task)
    if a.file:
        require_ac(a.dir)
        have = {c[0] for c in rows(a.file)}
        missing = [i for i in ac_ids(a.dir) + mockup_ids(a.dir) if i not in have]
        if missing:
            die("the test review is an incomplete inventory: no row for %s" % ", ".join(missing))
        text = open(a.file).read()
    else:
        text = "Not reviewed: %s\n" % a.unavailable
    with open(os.path.join(a.dir, "test-review.md"), "w") as out:
        out.write(text if text.endswith("\n") else text + "\n")
    r.update(passes=r.get("passes", 0) + 1, at=now(), rev=tests_rev(d), reviewer=a.reviewer, window=True,
             status="unreviewed" if a.unavailable else "reviewed", reason=a.unavailable or None)
    r.pop("owner_choice", None)
    d["test_review"] = r
    save(a.dir, d)
    try:
        os.unlink(os.path.join(a.dir, "test-review.working"))
    except OSError:
        pass
    print("recorded test review pass %d (%s)" % (r["passes"], "not reviewed: " + a.unavailable if a.unavailable else "reviewed"))


def record_conformance(a, d, task):
    if not a.head:
        die("--head <sha of the PR head the review read> is required")
    c = d.get("conformance") or {}
    take(c, c.get("reviews", 0), CAP_CONF_REVIEWS, "conformance review", "conformance", task)
    if a.since:
        take(c, c.get("fix_rounds", 0), CAP_CONF_FIXES, "conformance fix round", "conformance", task)
        if a.since != c.get("head"):
            die("--since %s is not the head the last conformance review read (%s)" % (a.since, c.get("head") or "none recorded"))
    require_ac(a.dir)
    items = {}
    if a.file:
        for cells in rows(a.file):
            if len(cells) < 5 or cells[2].lower() not in ("high", "medium", "low"):
                die("every conformance row needs | ID | verdict | severity | files | evidence |; bad row: %s" % " | ".join(cells))
            iid, verdict, sev = cells[0], cells[1].lower(), cells[2].lower()
            if verdict not in VERDICTS:
                die("verdict for %s must be one of: %s (not %s)" % (iid, ", ".join(VERDICTS), cells[1]))
            if verdict == "not verifiable here" and iid.startswith("AC"):
                sev = "high"
            if not iid or iid in items:
                die("every conformance row needs its own ID; empty or repeated: %s" % " | ".join(cells))
            files = [re.sub(r"^(\./)+|:\d+(-\d+)?$", "", f.strip().strip("`")) for f in cells[3].split(",")]
            items[iid] = {"verdict": verdict, "severity": sev, "files": [f for f in files if f], "evidence": cells[4]}
        if a.since:
            carried = {k: v for k, v in c.get("items", {}).items() if k not in items}
            stale = stale_items(carried, a.repo, a.since, a.head)
            if stale is None:
                die("--since needs --repo <dir> holding both heads, to tell which files changed")
            if stale:
                die("files changed since %s, so re-review and give a fresh row for: %s" % (a.since, ", ".join(sorted(stale))))
            items = {**carried, **items}
        missing = [i for i in ac_ids(a.dir) + mockup_ids(a.dir) if i not in items]
        if missing:
            die("the conformance review is an incomplete inventory: no row for %s" % ", ".join(missing))
        text = open(a.file).read()
    else:
        required = ac_ids(a.dir) + mockup_ids(a.dir)
        items = {k: v for k, v in c.get("items", {}).items() if v["verdict"] not in CLOSED and k not in required}
        for i in required:
            items[i] = {"verdict": "not verifiable here", "severity": "high", "files": [], "evidence": "the review could not run: %s" % a.unavailable}
        text = "Not reviewed: %s\nEvery item counts as not verifiable here.\n" % a.unavailable
    for iid, rec in d.get("as_built", {}).items():
        if iid in items and rec.get("verdict") == items[iid]["verdict"]:
            items[iid]["resolved"] = rec["state"]
    c.pop("owner_choice", None)
    with open(os.path.join(a.dir, "conformance-review.md"), "w") as out:
        out.write(text if text.endswith("\n") else text + "\n")
    c.update(reviews=c.get("reviews", 0) + 1, fix_rounds=c.get("fix_rounds", 0) + (1 if a.since else 0), head=a.head,
             reviewer=a.reviewer, at=now(), items=items, status="unreviewed" if a.unavailable else "reviewed",
             reason=a.unavailable or None)
    d["conformance"] = c
    save(a.dir, d)
    try:
        os.unlink(os.path.join(a.dir, "conformance.working"))
    except OSError:
        pass
    highs = [i for i, it in items.items() if is_open_high(it)]
    print("recorded conformance review %d at %s: %d item(s), open High: %s" % (c["reviews"], a.head, len(items), ", ".join(highs) or "none"))


def cmd_revise(a):
    d = load(a.dir)
    r = d.get("test_review") or {}
    if not r.get("window") or dict(zip(a.pairs[0::2], a.pairs[1::2])) == (d.get("tests") or {}).get("files"):
        return
    take(r, r.get("revisions", 0), CAP_TEST_REVISIONS, "test revision", "test", d.get("task", ""))
    r["revisions"] = r.get("revisions", 0) + 1
    d["test_review"] = r
    save(a.dir, d)


def cmd_close_window(a):
    d = load(a.dir)
    r = d.get("test_review")
    if r and r.get("window"):
        r["window"] = False
        save(a.dir, d)


def cmd_session(a):
    d = load(a.dir)
    if a.id and not d.get("builder_session"):
        d["builder_session"] = a.id
        save(a.dir, d)


def cmd_grant(a):
    d = load(a.dir)
    key = "test_review" if a.kind == "test" else "conformance"
    r = d.get(key) or {}
    r["granted"] = r.get("granted", 0) + 1
    r.pop("owner_choice", None)
    d[key] = r
    save(a.dir, d)
    print("granted one more %s round (counted separately)" % a.kind)


def cmd_cap_choice(a):
    d = load(a.dir)
    key = "test_review" if a.kind == "test" else "conformance"
    r = d.get(key) or {}
    r["owner_choice"] = {"choice": a.choice, "at": now()}
    if a.kind == "test":
        r["window"] = False
    elif a.choice == "accept":
        for iid, it in sorted(r.get("items", {}).items()):
            if it.get("verdict") not in CLOSED and not it.get("resolved"):
                record_difference(a.dir, d, iid, "accepted", "accepted as it stands at the review limit (%s)" % it["verdict"])
    d[key] = r
    save(a.dir, d)
    print("recorded: the owner chose to %s at the %s review limit" % ("stop the reviews" if a.choice == "stop" else "accept the findings as they stand", a.kind))


def is_file_at(repo, rev, path):
    return subprocess.run(["git", "-C", repo, "cat-file", "-t", "%s:%s" % (rev, path)], capture_output=True, text=True).stdout.strip() == "blob"


def changed_files(repo, old, new):
    try:
        out = subprocess.run(["git", "-C", repo, "diff", "--name-only", "--no-renames", "-z", old, new], capture_output=True, text=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        return None
    return set(out.split("\0")) - {""}


def stale_items(items, repo, old, new):
    """The items whose verdict at old does not hold at new; None when that cannot be told."""
    if old == new:
        return set()
    changed = changed_files(repo, old, new) if repo and new else None
    if changed is None:
        return None
    return {i for i, it in items.items()
            if not it.get("files") or set(it["files"]) & changed or not all(is_file_at(repo, old, f) for f in it["files"])}


def cmd_verify(a):
    if not os.path.isfile(os.path.join(a.dir, "spec.json")):
        if a.if_spec:
            print("ok: no spec")
            return
        die("no spec in %s" % a.dir)
    d = load(a.dir)
    on, src = resolve("conformance", d.get("project") or "", d, a.data, a.config)
    if on == "off":
        print("ok: the conformance review is off (%s)" % src)
        return
    c = d.get("conformance") or {}
    if c.get("owner_choice"):
        print("ok: at the review limit the owner chose to %s" % c["owner_choice"]["choice"])
        return
    if not c.get("head"):
        die("the conformance review is on (%s) but none is recorded: dispatch the conformance reviewer (spec-phase skill) for head %s" % (src, a.head or "unknown"))
    stale = stale_items(c.get("items", {}), a.repo, c["head"], a.head)
    if stale is None:
        die("the conformance review read head %s, not %s: re-review the new head" % (c["head"], a.head or "unknown"))
    problems = ["%s (files changed since the review)" % i for i in sorted(stale)]
    problems += ["%s (%s)" % (i, it["verdict"]) for i, it in sorted(c.get("items", {}).items()) if i not in stale and is_open_high(it)]
    if problems:
        die("conformance review has open High item(s): %s; fix them, or record them with fm-spec.sh as-built, or re-review" % "; ".join(problems))
    print("ok: conformance review clean at %s" % a.head)


def record_difference(dirp, d, item, state, note, issue=None):
    path = os.path.join(dirp, "as-built.md")
    line = "- %s: %s - %s%s" % (item, state, " ".join(note.split()), " (%s)" % issue if issue else "")
    kept = [l for l in read(path).splitlines() if l.startswith("- ") and not l.startswith("- %s: " % item)]
    with open(path, "w") as out:
        out.write("# As built\n\nDifferences from the approved spec, and what the owner decided.\n\n" + "\n".join(kept + [line]) + "\n")
    it = (d.get("conformance") or {}).get("items", {}).get(item)
    if it is not None:
        it["resolved"] = state
    d.setdefault("as_built", {})[item] = {"state": state, "verdict": (it or {}).get("verdict"), "note": note, "issue": issue, "at": now()}
    return line


def cmd_as_built(a):
    d = load(a.dir)
    if a.state == "deferred" and not (a.issue or "").startswith("https://"):
        die("a deferral needs --issue <https url of the issue that tracks it>")
    line = record_difference(a.dir, d, a.item, a.state, a.note, a.issue)
    save(a.dir, d)
    print("recorded: " + line[2:])


def cmd_state(a):
    d = load(a.dir)
    tv, ts = resolve("test", d.get("project") or "", d, a.data, a.config)
    cv, cs = resolve("conformance", d.get("project") or "", d, a.data, a.config)
    r, c = d.get("test_review") or {}, d.get("conformance") or {}
    cstate = "working" if os.path.exists(os.path.join(a.dir, "conformance.working")) else "none" if not c.get("head") else \
        "unreviewed" if c.get("status") == "unreviewed" else "reviewed"
    print(json.dumps({
        "testReview": {"effective": tv, "source": ts, "state": test_state(a.dir, d), "outdated": bool(r.get("at")) and r.get("rev") != tests_rev(d), "reason": r.get("reason"), "reviewer": r.get("reviewer"),
                       "at": r.get("at"), "passes": r.get("passes", 0), "cap": CAP_TEST_PASSES},
        "conformance": {"effective": cv, "source": cs, "state": cstate, "reason": c.get("reason"), "head": c.get("head"), "reviewer": c.get("reviewer"),
                        "at": c.get("at"), "reviews": c.get("reviews", 0), "cap": CAP_CONF_REVIEWS,
                        "openHigh": sorted(i for i, it in (c.get("items") or {}).items() if is_open_high(it)),
                        "items": len(c.get("items") or {}), "asBuilt": d.get("as_built") or {}},
    }))


def cmd_cap_text(a):
    d = load(a.dir)
    if a.kind == "test":
        r = d.get("test_review") or {}
        print("The test review has reached its limit. Passes run: %d. The summary under Tests built shows what it found." % r.get("passes", 0))
        return
    c = d.get("conformance") or {}
    highs = sorted(i for i, it in (c.get("items") or {}).items() if is_open_high(it))
    print("The conformance review has reached its limit. Reviews run: %d. These approved items are still open: %s. Accept them as built, allow one more round of fixes, or stop here." % (c.get("reviews", 0), ", ".join(highs) or "none"))


def main():
    p = argparse.ArgumentParser(prog="fm-spec-review.py")
    sub = p.add_subparsers(dest="cmd", required=True)

    def add(name, fn, *args, **opts):
        s = sub.add_parser(name)
        s.add_argument("dir")
        for x in args:
            s.add_argument(x)
        for k, v in opts.items():
            s.add_argument("--" + k.replace("_", "-"), **v)
        s.set_defaults(fn=fn)
        return s

    def cmd_resolve(a):
        d = load(a.dir) if os.path.isfile(os.path.join(a.dir, "spec.json")) else {}
        d = {k: v for k, v in d.items() if k in ("project", KINDS[a.kind][0])} if d else {}
        if a.project:
            d["project"] = a.project
        v, src = resolve(a.kind, d.get("project") or "", d, a.data, a.config)
        print("%s-review: %s (%s)" % (a.kind, v, src))

    add("criteria", lambda a: require_ac(a.dir))
    add("resolve", cmd_resolve, "kind", "project", "data", "config")
    add("state", cmd_state, "data", "config")
    def cmd_test_state(a):
        d = load(a.dir)
        r = d.get("test_review") or {}
        capped = r.get("owner_choice") or r.get("passes", 0) >= CAP_TEST_PASSES + r.get("granted", 0)
        print(test_state(a.dir, d), "capped" if capped else "open")

    add("test-state", cmd_test_state)
    add("record", cmd_record, "kind", reviewer=dict(required=True), session=dict(), builder_session=dict(), head=dict(), since=dict(), repo=dict(), file=dict(), unavailable=dict())
    add("revise", cmd_revise).add_argument("pairs", nargs="*")
    add("close-window", cmd_close_window)
    add("session", cmd_session, "id")
    add("grant", cmd_grant, "kind")
    add("cap-choice", cmd_cap_choice, "kind", "choice")
    add("verify", cmd_verify, "data", "config", head=dict(default=""), repo=dict(), if_spec=dict(action="store_true"))
    add("as-built", cmd_as_built, "item", "state", note=dict(required=True), issue=dict())
    add("cap-text", cmd_cap_text, "kind")
    a = p.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
