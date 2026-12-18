#!/usr/bin/env python3
"""fm-spec-outdate.py <gh-command> <owner/repo> <issue-number> <task-id>

Uses plain gh because gh-axi prints TOON, not JSON.
Minimize (GitHub's OUTDATED classifier) every earlier spec comment on the issue, leaving the
newest expanded. A spec comment starts with the marker fm-spec.sh comment writes; only comments
by the newest one's author are touched. Prints what it did; exits 1 if any minimize failed.
"""
import json, subprocess, sys

FETCH = ('query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issue(number:$n)'
         '{comments(last:100){nodes{id body isMinimized createdAt author{login}}}}}}')
MINIMIZE = ('mutation($id:ID!){minimizeComment(input:{subjectId:$id,classifier:OUTDATED})'
            '{minimizedComment{isMinimized}}}')


def select(comments, task_id):
    """Ids of the earlier, still-expanded spec comments by the newest spec comment's author."""
    marker = '<!-- qm-spec:%s -->' % task_id
    specs = sorted((c for c in comments if (c.get('body') or '').startswith(marker)),
                   key=lambda c: c['createdAt'])
    if len(specs) < 2:
        return []
    who = (specs[-1].get('author') or {}).get('login')
    return [c['id'] for c in specs[:-1]
            if not c.get('isMinimized') and (c.get('author') or {}).get('login') == who]


def gh(cmd, query, **fields):
    args = cmd.split() + ['api', 'graphql', '-f', 'query=' + query]
    for k, v in fields.items():
        args += ['-F', '%s=%s' % (k, v)]
    out = subprocess.run(args, capture_output=True, text=True)
    if out.returncode:
        raise RuntimeError((out.stderr or out.stdout).strip() or 'gh failed')
    return out.stdout


def main(cmd, repo, number, task_id):
    owner, name = repo.split('/')
    data = json.loads(gh(cmd, FETCH, o=owner, r=name, n=number))
    nodes = data['data']['repository']['issue']['comments']['nodes']
    failed = 0
    for cid in select(nodes, task_id):
        try:
            gh(cmd, MINIMIZE, id=cid)
            print('outdated earlier spec comment %s' % cid)
        except RuntimeError as e:
            failed += 1
            print('could not minimize spec comment %s: %s' % (cid, e), file=sys.stderr)
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main(*sys.argv[1:5]))
