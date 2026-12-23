import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGithub } from '../server/github.mjs';

test('a rerun replaces the earlier run of the same check, but not another workflow\'s check of that name', async () => {
  const run = (databaseId, conclusion, workflow) => ({
    __typename: 'CheckRun', databaseId, name: 'build', status: 'COMPLETED', conclusion, detailsUrl: null,
    checkSuite: { workflowRun: { event: 'pull_request', workflow: { id: workflow } } },
  });
  const contexts = { nodes: [run(2, 'SUCCESS', 'ci'), run(1, 'FAILURE', 'ci'), run(3, 'SKIPPED', 'release')] };
  const pr = { number: 1, state: 'OPEN', commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS', contexts } } }] } };
  const github = createGithub({ exec: async () => JSON.stringify({ data: { repository: { pullRequest: pr } } }) });
  const { checkRuns } = await github.detail('acme/webapp', 'pr', 1);
  assert.deepEqual(checkRuns.map((c) => [c.name, c.detail]), [['build', 'success'], ['build', 'skipped']]);
});
