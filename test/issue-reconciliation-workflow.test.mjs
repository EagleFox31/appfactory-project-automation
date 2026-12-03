import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const workflow = fs.readFileSync(new URL('../.github/workflows/reusable-issue-reconciliation.yml', import.meta.url), 'utf8');
test('standalone issue report has no write permissions, broker or Project bootstrap job', () => {
  assert.match(workflow, /workflow_call:/);
  assert.doesNotMatch(workflow, /id-token:|: write|project_token|broker_url|bootstrap-|sync-/);
  for (const permission of ['contents','issues','pull-requests']) assert.match(workflow, new RegExp(permission + ': read'));
  assert.match(workflow, /issue-reconciliation-report\.mjs/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /runs-on: \$\{\{ fromJSON\(inputs\.runs_on\) \}\}/);
  assert.match(workflow, /ref: \$\{\{ inputs\.appfactory_ref \}\}/);
});
