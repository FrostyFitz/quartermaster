#!/usr/bin/env python3
"""fm-spec-tool.py - the external spec tool half of bin/fm-spec.sh (docs/specs.md "External spec tools").

  resolve <projects.md> <config-dir> <project>   print the tool name that applies, or nothing
  validate <declaration.json>                    exit non-zero naming the file and the problem
  adopt <declaration> <repo> <spec-dir>          copy the tool's files, record committed blob ids in spec.json
  verify <declaration> <repo> <spec-dir>         fail when a covered file differs from the adopted blob
  checks <declaration> <repo> <spec-dir> <before_approval|after_build>
  show-changed <declaration> <repo> <spec-dir>   list covered files changed since adoption
  field <declaration> <dotted.key>               print one declaration field (true/false/strings)

Declarations are config/spec-tools/<name>.json (schema: docs/schemas/spec-tool.v1.schema.json).
"""
import glob, json, os, re, shutil, subprocess, sys

NAME = re.compile(r"[a-z0-9][a-z0-9._-]{0,39}")
CAP = 3


def die(msg):
    sys.exit("fm-spec: " + msg)


def load(path):
    try:
        d = json.load(open(path))
    except OSError:
        die("%s is missing or unreadable (the spec tool is set but its declaration is not there)" % path)
    except ValueError as e:
        die("%s is not valid JSON: %s" % (path, e))
    if not isinstance(d, dict):
        die("%s must hold a JSON object" % path)
    bad = lambda m: die("%s: %s" % (path, m))
    strs = lambda v: isinstance(v, list) and v and all(isinstance(x, str) and x for x in v)
    sk = d.get("skills")
    if not isinstance(sk, list) or not sk or not all(isinstance(s, dict) and isinstance(s.get("id"), str) and isinstance(s.get("run"), str) for s in sk):
        bad('"skills" must be a non-empty list of {"id", "run"} steps')
    if not strs(d.get("spec_files")):
        bad('"spec_files" must be a non-empty list of globs')
    cov = d.get("approval_covers", d["spec_files"])
    if not strs(cov) or not set(cov) <= set(d["spec_files"]):
        bad('"approval_covers" must be a non-empty subset of "spec_files"')
    d["approval_covers"] = cov
    if "locate" in d and not isinstance(d["locate"], str):
        bad('"locate" must be a command string')
    if d.get("drawings", "required") not in ("required", "optional"):
        bad('"drawings" must be "required" or "optional"')
    for when in (d.get("checks") or {}):
        if when not in ("before_approval", "after_build"):
            bad('"checks" may only hold before_approval and after_build, not "%s"' % when)
        for c in d["checks"][when]:
            if not (isinstance(c, dict) and isinstance(c.get("name"), str) and ("command" in c) != ("skill" in c)):
                bad('every check in "%s" needs a "name" and exactly one of "command" or "skill"' % when)
    if "proof" in d and not isinstance(d["proof"], dict):
        bad('"proof" must be an object')
    return d


def git(repo, *a):
    return subprocess.run(["git", "-C", repo] + list(a), capture_output=True, text=True)


def folder(d, repo):
    if not d.get("locate"):
        return ""
    r = subprocess.run(d["locate"], shell=True, cwd=repo, capture_output=True, text=True)
    out = r.stdout.strip().splitlines()
    if r.returncode or not out:
        die("the declared locate command printed no folder: %s" % (r.stderr.strip() or d["locate"]))
    return out[-1].strip().rstrip("/")


def task_files(repo):
    """Files this task branch added or changed since its merge base with the default branch; None with no base to compare."""
    current = git(repo, "symbolic-ref", "-q", "--short", "HEAD").stdout.strip()
    for ref in ("origin/HEAD", "main", "master"):
        base = git(repo, "merge-base", ref, "HEAD")
        if ref != current and not base.returncode:
            out = git(repo, "diff", "--name-only", "--relative", "-z", base.stdout.strip()).stdout
            out += git(repo, "ls-files", "--others", "--exclude-standard", "-z").stdout
            return set(out.split("\0"))
    return None


def match(repo, fol, patterns):
    found = []
    mine = task_files(repo)
    for p in patterns:
        hit = [os.path.relpath(x, repo) for x in glob.glob(os.path.join(repo, fol, p), recursive=True) if os.path.isfile(x)]
        found.append((p, sorted(h for h in set(hit) if mine is None or h in mine)))
    return found


def read_spec(sd):
    return json.load(open(os.path.join(sd, "spec.json")))


def write_spec(sd, d):
    f = os.path.join(sd, "spec.json")
    with open(f + ".tmp", "w") as out:
        json.dump(d, out, indent=2)
        out.write("\n")
    os.replace(f + ".tmp", f)


def cmd_resolve(reg, cfg, project):
    ok = lambda t: t == "none" or NAME.fullmatch(t)
    tok = None
    try:
        lines = open(reg).read().splitlines()
    except OSError:
        lines = []
    for l in lines:
        m = re.match(r"- (\S+) \[([^\]]*)\]", l)
        if m and project and m.group(1) == project:
            for t in m.group(2).split():
                if t.startswith("spec-tool="):
                    tok = t[10:]
    if tok is not None:
        if not ok(tok):
            die("spec-tool=%s for project %s must be a tool name or none" % (tok, project))
        if tok != "none":
            print(tok)
        return
    try:
        for l in open(os.path.join(cfg, "spec-tool")).read().splitlines():
            l = l.strip()
            if l and not l.startswith("#"):
                if not ok(l):
                    die("config/spec-tool must hold a tool name (or none), not: %s" % l)
                if l != "none":
                    print(l)
                return
    except OSError:
        pass


def cmd_adopt(decl, repo, sd):
    d = load(decl)
    fol = folder(d, repo)
    covers = set()
    for p, hit in match(repo, fol, d["approval_covers"]):
        if not hit:
            die("no file added or changed on this task branch matches approval_covers pattern %s in %s" % (p, repo))
        covers.update(hit)
    files = {}
    for _, hit in match(repo, fol, d["spec_files"]):
        for rel in hit:
            files[rel] = None
    files.update({c: None for c in covers})
    for rel in files:
        b = git(repo, "rev-parse", "--verify", "-q", "HEAD:" + rel)
        if b.returncode:
            die("%s is not committed: commit the tool's files, then adopt them" % rel)
        if git(repo, "diff", "--quiet", "HEAD", "--", rel).returncode:
            die("%s has uncommitted changes: commit it, then adopt" % rel)
        files[rel] = b.stdout.strip()
    dest = os.path.join(sd, "tool")
    shutil.rmtree(dest, ignore_errors=True)
    for rel in files:
        os.makedirs(os.path.dirname(os.path.join(dest, rel)), exist_ok=True)
        shutil.copyfile(os.path.join(repo, rel), os.path.join(dest, rel))
    s = read_spec(sd)
    t = s.get("tool") or {}
    t.update({"files": files, "covers": sorted(covers)})
    t.pop("capped", None)
    s["tool"] = t
    write_spec(sd, s)
    print("adopted %d file(s) from the %s tool (%d covered by the approval)" % (len(files), t["name"], len(covers)))


def changed(decl, repo, sd):
    d = load(decl)
    t = read_spec(sd).get("tool") or {}
    covers = set(t.get("covers", []))
    now = {rel for _, hit in match(repo, folder(d, repo), d["approval_covers"]) for rel in hit}
    out = []
    for rel in sorted(covers | now):
        b = git(repo, "rev-parse", "--verify", "-q", "HEAD:" + rel)
        if rel not in covers or b.returncode or b.stdout.strip() != t["files"].get(rel) or git(repo, "diff", "--quiet", "HEAD", "--", rel).returncode:
            out.append(rel)
    return out


def cmd_verify(decl, repo, sd):
    t = read_spec(sd).get("tool") or {}
    if not t.get("files"):
        die("the spec tool's files were never adopted (run: fm-spec.sh adopt <task-id>)")
    bad = changed(decl, repo, sd)
    if bad:
        die("these covered files differ from the adopted revision, so the owner would approve text they did not see: %s (run: fm-spec.sh adopt <task-id>)" % ", ".join(bad))


def cmd_checks(decl, repo, sd, when):
    d = load(decl)
    s = read_spec(sd)
    t = s.setdefault("tool", {})
    failed = []
    for c in (d.get("checks") or {}).get(when, []):
        if "command" not in c:
            print("check %s: run the %s skill yourself and resolve what it finds" % (c["name"], c["skill"]))
            continue
        r = subprocess.run(c["command"], shell=True, cwd=repo, capture_output=True, text=True)
        out = (r.stdout + r.stderr).strip()
        print("check %s: %s" % (c["name"], "ok" if r.returncode == 0 else "FAILED"))
        if out:
            print(out)
        if r.returncode:
            failed.append(c["name"])
    if when == "before_approval":
        prior = t.get("check_passes", 0)
        t["check_passes"] = prior + 1 if failed else 0
        t["capped"] = failed if prior >= CAP else []
        write_spec(sd, s)
        if failed and prior >= CAP:
            die("the %s check still fails after three passes (%s): stop revising and report needs-decision keyed spec-approval; fm-spec.sh request then puts what remains to the owner" % (when, ", ".join(failed)))
    if failed:
        die("check failed: %s" % ", ".join(failed))


def cmd_show_changed(decl, repo, sd):
    for rel in changed(decl, repo, sd):
        print("changed after approval: %s" % rel)


def main(a):
    c = a[0]
    if c == "resolve":
        cmd_resolve(*a[1:4])
    elif c == "validate":
        load(a[1])
    elif c == "adopt":
        cmd_adopt(*a[1:4])
    elif c == "verify":
        cmd_verify(*a[1:4])
    elif c == "checks":
        cmd_checks(*a[1:5])
    elif c == "show-changed":
        cmd_show_changed(*a[1:4])
    elif c == "field":
        v = load(a[1])
        for k in a[2].split("."):
            v = v.get(k) if isinstance(v, dict) else None
        print("" if v is None else json.dumps(v) if isinstance(v, bool) else v)
    else:
        die("unknown tool command: " + c)


if __name__ == "__main__":
    main(sys.argv[1:])
