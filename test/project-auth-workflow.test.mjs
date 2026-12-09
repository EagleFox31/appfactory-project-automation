import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const reusable = fs.readFileSync(new URL('.github/workflows/reusable-project-automation.yml', root), 'utf8');
const example = fs.readFileSync(new URL('examples/project-automation.yml', root), 'utf8');
const brokerExample = fs.readFileSync(new URL('examples/project-automation-github-app-user.yml', root), 'utf8');
const legacyPatExample = fs.readFileSync(new URL('examples/project-automation-pat.yml', root), 'utf8');
const guide = fs.readFileSync(new URL('docs/project-github-app-user-onboarding.md', root), 'utf8');

test('reusable Project workflow keeps token and broker providers explicit', () => {
  assert.match(reusable, /^      authentication:/m);
  assert.match(reusable, /github-app-user|broker-user/);
  assert.match(reusable, /Mixed Project authentication/);
  assert.match(reusable, /^  sync-token:/m);
  assert.match(reusable, /^  sync-github-app-user:/m);
});

function workflowJob(name) {
  const marker = `  ${name}:\n`;
  const start = reusable.indexOf(marker);
  if (start < 0) return '';

  const tail = reusable.slice(start + marker.length);
  const nextJobOffset = tail.search(/^  [a-z0-9-]+:\n/m);
  return nextJobOffset < 0
    ? reusable.slice(start)
    : reusable.slice(start, start + marker.length + nextJobOffset);
}

test('OIDC permission is isolated to brokered Project bootstrap and sync jobs', () => {
  const tokenBootstrap = workflowJob('bootstrap-token');
  const tokenSync = workflowJob('sync-token');
  const brokerBootstrap = workflowJob('bootstrap-github-app-user');
  const brokerSync = workflowJob('sync-github-app-user');

  for (const tokenJob of [tokenBootstrap, tokenSync]) {
    assert.ok(tokenJob);
    assert.doesNotMatch(tokenJob, /id-token: write/);
    assert.match(tokenJob, /project-authentication: token/);
  }

  for (const brokerJob of [brokerBootstrap, brokerSync]) {
    assert.ok(brokerJob);
    assert.match(brokerJob, /id-token: write/);
    assert.match(brokerJob, /project-authentication: github-app-user/);
    // Compact validation sees only a boolean; never the actual PAT.
    assert.doesNotMatch(brokerJob, /token: \$\{\{ secrets\.project_token \}\}|PROJECT_TOKEN: \$\{\{ secrets\.project_token \}\}/);
    assert.match(brokerJob, /HAS_PROJECT_TOKEN: \$\{\{ secrets\.project_token != '' \}\}/);
  }
});

test('default consumer example is zero-PAT and uses the production broker contract', () => {
  assert.match(example, /id-token: write/);
  assert.match(example, /appfactory-project-token-broker\.lawrynnjennifer\.workers\.dev\/v1\/github\/user-token/);
  assert.match(example, /authentication: broker-user/);
  assert.doesNotMatch(example, /secrets:|PROJECT_TOKEN|APP_PRIVATE_KEY|CLIENT_SECRET/);
  assert.equal(example, brokerExample);
});

test('PAT setup remains available only as an explicit legacy example', () => {
  assert.match(legacyPatExample, /PROJECT_TOKEN/);
  assert.match(legacyPatExample, /legacy PAT/i);
  assert.doesNotMatch(example, /PROJECT_TOKEN/);
});

test('onboarding explains the trust boundary and retroactive migration', () => {
  assert.match(guide, /job_workflow_ref/);
  assert.match(guide, /encrypted at rest/i);
  assert.match(guide, /must never trust the body/i);
  assert.match(guide, /existing Project is resolved rather than recreated/i);
  assert.match(guide, /Remove `PROJECT_TOKEN` from Project workflows/i);
  assert.match(guide, /non-owner contributor\/bot handling explicitly unsupported/i);
});

// Promotion must preserve backward compatibility and expose the runner selector.
const runnerAwareRef = '0a855b140187fbfa1e22e5beb8f9b088e8bf413d';
const brokerConfig = JSON.parse(fs.readFileSync(new URL('broker/wrangler.jsonc', root), 'utf8'));
const runnerAwareIdentity = 'EagleFox31/appfactory-project-automation/.github/workflows/reusable-project-automation.yml@' + runnerAwareRef;
const callerPaths = ['.github/workflows/project-automation.yml', 'examples/project-automation.yml', 'examples/project-automation-github-app-user.yml', 'examples/project-broker-validation.yml'];
test('runner-aware consumer promotion is allowlisted without retiring legacy callers', () => {
  const refs = brokerConfig.vars.ALLOWED_JOB_WORKFLOW_REFS.split(',');
  assert.ok(refs.includes(runnerAwareIdentity));
  assert.ok(refs.includes(runnerAwareIdentity.replace(runnerAwareRef, '14d51168311c25f41d89df370c5e2ad2d5f42e83')));
});
for (const path of callerPaths) {
  test(path + ' pins the runner-aware runtime and propagates the runner selector', () => {
    const caller = fs.readFileSync(new URL(path, root), 'utf8');
    assert.ok(caller.includes(runnerAwareIdentity));
    assert.ok(caller.includes('appfactory_ref: ' + runnerAwareRef));
    assert.ok(caller.includes("runs_on: ${{ vars.PROJECT_RUNS_ON || '\"ubuntu-latest\"' }}"));
    assert.doesNotMatch(caller, /project_token:|contents: write/);
  });
}
test('all reusable Project automation jobs resolve the configurable runner', () => {
  const runners = reusable.match(/^    runs-on:.*$/gm) || [];
  assert.equal(runners.length, 6);
  for (const runner of runners) assert.equal(runner.trim(), 'runs-on: ${{ fromJSON(inputs.runs_on) }}');
});

test('read-only reconciliation uses repository read permissions and skips Project jobs', () => {
  const report = workflowJob('report');
  const validate = workflowJob('validate');
  assert.ok(report);
  assert.match(report, /if: \$\{\{ inputs\.report_only \}\}/);
  for (const permission of ['contents', 'issues', 'pull-requests']) {
    assert.match(report, new RegExp(permission + ': read'));
  }
  assert.doesNotMatch(report, /id-token:|: write|project_token|PROJECT_TOKEN|broker_url/);
  assert.match(report, /GITHUB_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(report, /issue-reconciliation-report\.mjs/);
  assert.match(validate, /if: \$\{\{ !inputs\.report_only && \(!inputs\.compact_validation/);
  for (const job of ['bootstrap-token', 'bootstrap-github-app-user', 'sync-token', 'sync-github-app-user']) {
    assert.match(workflowJob(job), /needs:/);
  }
});


test('reusable Project workflow pins every external action to an immutable commit', () => {
  const references = [...reusable.matchAll(/^\s*(?:-\s+)?uses:\s*([^\s#]+)\s*(?:#.*)?$/gm)].map(match => match[1]);
  const external = references.filter(reference => !reference.startsWith('./'));
  assert.ok(external.some(reference => reference.startsWith('actions/checkout@')));
  assert.ok(external.some(reference => reference.startsWith('actions/setup-node@')));
  for (const reference of external) {
    assert.match(reference, /^[^@\s]+@[0-9a-f]{40}$/, 'immutable action reference required: ' + reference);
  }
  assert.ok(references.includes('./.appfactory'));
});
