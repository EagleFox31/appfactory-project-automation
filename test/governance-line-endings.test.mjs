import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  analyzeGitattributesLineEndings,
  evaluateLineEndingPolicy
} from '../src/governance/line-endings.mjs';
import { discoverGitattributesState } from '../src/governance/discovery.mjs';
import { normalizeGovernanceConfig } from '../src/governance/policy.mjs';
import { rulesetPayloadFromPolicy } from '../src/governance/ruleset.mjs';
import {
  executeRepositoryGovernance,
  formatRepositoryGovernanceExecution
} from '../src/governance/execution.mjs';
import { GitHubRestError, createGitHubRestClient } from '../src/github/rest-client.mjs';

const REPOSITORY = 'octo-org/product';
const BRANCH = 'trunk';
const TOKEN = 'dedicated-token-value';
const POLICY = normalizeGovernanceConfig({ enabled: true, preset: 'solo' });

function restError(status) {
  return new GitHubRestError(`GitHub REST GET failed with HTTP ${status}: denied`, {
    status,
    method: 'GET',
    path: '/repos/octo-org/product/contents/.gitattributes'
  });
}

// files: path -> text, or a GitHubRestError to throw. root: directory listing
// or a GitHubRestError. Absent keys behave like GitHub's 404 (null).
function contentsClient({ files = {}, root, rulesets = [] } = {}) {
  const calls = [];
  const writes = [];
  const listing = root ?? {
    entries: Object.keys(files).map((name) => ({ name, type: 'file' })),
    complete: true
  };
  return {
    calls,
    writes,
    async getRepository(repositoryFullName) {
      calls.push('get-repository');
      return {
        full_name: repositoryFullName,
        visibility: 'private',
        default_branch: BRANCH,
        permissions: { admin: true }
      };
    },
    async getBranchProtection() {
      calls.push('get-branch-protection');
      return null;
    },
    async listRepositoryRulesets() {
      calls.push('list-rulesets');
      return structuredClone(rulesets);
    },
    async getRepositoryRuleset(_repository, id) {
      calls.push('get-ruleset');
      return structuredClone(rulesets.find((entry) => entry.id === id));
    },
    async getRepositoryTextFile(_repository, filePath, ref) {
      calls.push(`get-file:${filePath}@${ref}`);
      const value = files[filePath];
      if (value instanceof Error) throw value;
      return value === undefined ? null : { path: filePath, sha: 'abc', text: value };
    },
    async listRepositoryDirectory(_repository, directoryPath, ref) {
      calls.push(`list-dir:${directoryPath || '/'}@${ref}`);
      if (listing instanceof Error) throw listing;
      return listing;
    },
    async createRepositoryRuleset(_repository, desired) {
      writes.push({ action: 'create', desired });
      return { id: 1, ...desired };
    },
    async updateRepositoryRuleset(_repository, id, desired) {
      writes.push({ action: 'update', id, desired });
      return { id, ...desired };
    }
  };
}

async function runGovernance(mode, client, policy = POLICY) {
  return executeRepositoryGovernance({
    mode,
    repositoryFullName: REPOSITORY,
    policy,
    governanceToken: TOKEN,
    clientFactory: () => client
  });
}

// Pure rule ----------------------------------------------------------------

test('catch-all text=auto eol=lf is a compliant LF policy', () => {
  const analysis = analyzeGitattributesLineEndings('# policy\r\n* text=auto eol=lf\r\n*.png binary\r\n');
  assert.equal(analysis.compliant, true);
  assert.equal(analysis.catchAll, 'text=auto eol=lf');
});

test('catch-all eol=lf alone and later per-extension exceptions stay compliant', () => {
  assert.equal(analyzeGitattributesLineEndings('* eol=lf').compliant, true);
  assert.equal(
    analyzeGitattributesLineEndings('* text=auto eol=lf\n*.bat text eol=crlf\n').compliant,
    true
  );
  assert.equal(analyzeGitattributesLineEndings('"*" text eol=lf').compliant, true);
  assert.equal(
    analyzeGitattributesLineEndings('[attr]lfpolicy text=auto eol=lf\n* lfpolicy\n').compliant,
    true
  );
});

test('a file without any eol declaration is reported', () => {
  const analysis = analyzeGitattributesLineEndings('* text=auto\n*.png binary\n');
  assert.equal(analysis.compliant, false);
  assert.equal(analysis.reason, 'no-eol');
  assert.equal(analysis.catchAll, 'text=auto');
  assert.equal(analyzeGitattributesLineEndings('').reason, 'no-eol');
  assert.equal(analyzeGitattributesLineEndings('# only a comment\n').reason, 'no-eol');
});

test('per-extension eol rules without a catch-all are reported as partial', () => {
  const analysis = analyzeGitattributesLineEndings('*.sh text eol=lf\n*.mjs eol=lf\n');
  assert.equal(analysis.compliant, false);
  assert.equal(analysis.reason, 'scoped-only');
  assert.deepEqual(analysis.scopedLfPatterns, ['*.sh', '*.mjs']);
});

test('later lines override the catch-all as Git does', () => {
  assert.equal(analyzeGitattributesLineEndings('* text=auto eol=lf\n* !eol\n').reason, 'no-eol');
  assert.equal(analyzeGitattributesLineEndings('* text=auto eol=lf\n* -eol\n').reason, 'no-eol');
  assert.equal(analyzeGitattributesLineEndings('* eol=crlf\n').reason, 'eol-not-lf');
  assert.equal(analyzeGitattributesLineEndings('* eol=lf\n* binary\n').reason, 'text-unset');
  assert.equal(analyzeGitattributesLineEndings('* eol=lf -text\n').reason, 'text-unset');
  assert.equal(analyzeGitattributesLineEndings('!* eol=lf\n').reason, 'no-eol');
});

test('evaluation maps observations to advisory findings with remediation', () => {
  const missing = evaluateLineEndingPolicy({ observation: { state: 'absent', ref: BRANCH } });
  assert.equal(missing.status, 'missing-file');
  assert.equal(missing.level, 'warning');
  assert.match(missing.message, /\.gitattributes is missing on "trunk"/);
  assert.match(missing.message, /\* text=auto eol=lf/);
  assert.match(missing.message, /git add --renormalize \./);

  const partial = evaluateLineEndingPolicy({
    observation: { state: 'present', ref: BRANCH, content: '*.sh eol=lf\n' }
  });
  assert.equal(partial.status, 'missing-policy');
  assert.match(partial.message, /only for \*\.sh/);

  const compliant = evaluateLineEndingPolicy({
    observation: { state: 'present', ref: BRANCH, content: '* text=auto eol=lf\n' }
  });
  assert.equal(compliant.status, 'compliant');
  assert.equal(compliant.level, 'info');

  const unknown = evaluateLineEndingPolicy({
    observation: { state: 'unknown', ref: BRANCH, httpStatus: 403 }
  });
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.httpStatus, 403);
  assert.match(unknown.message, /HTTP 403/);
  assert.match(unknown.message, /Contents: read/);

  assert.equal(evaluateLineEndingPolicy({ mode: 'off' }).status, 'disabled');
  assert.throws(() => evaluateLineEndingPolicy({ mode: 'enforce' }), /Unsupported/);
});

// Configuration -------------------------------------------------------------

test('line-ending check defaults to advisory and can be turned off explicitly', () => {
  assert.deepEqual(POLICY.lineEndings, { mode: 'advisory' });
  const off = normalizeGovernanceConfig({ enabled: true, lineEndings: { mode: 'off' } });
  assert.deepEqual(off.lineEndings, { mode: 'off' });
  assert.deepEqual(normalizeGovernanceConfig(off), off);
  assert.throws(
    () => normalizeGovernanceConfig({ enabled: true, lineEndings: { mode: 'enforce' } }),
    /lineEndings\.mode must be "advisory" or "off"/
  );
  assert.throws(
    () => normalizeGovernanceConfig({ enabled: true, lineEndings: { eol: 'lf' } }),
    /lineEndings\.eol is not supported/
  );
  assert.throws(
    () => normalizeGovernanceConfig({ enabled: true, lineEndings: 'advisory' }),
    /lineEndings must be an object/
  );
});

test('the line-ending setting never changes the managed ruleset payload', () => {
  const off = normalizeGovernanceConfig({ enabled: true, lineEndings: { mode: 'off' } });
  assert.deepEqual(rulesetPayloadFromPolicy(off), rulesetPayloadFromPolicy(POLICY));
});

// Discovery -----------------------------------------------------------------

test('discovery reads .gitattributes on the discovered default branch', async () => {
  const client = contentsClient({ files: { '.gitattributes': '* text=auto eol=lf\n' } });
  const observation = await discoverGitattributesState({
    repositoryFullName: REPOSITORY,
    defaultBranch: BRANCH,
    client
  });
  assert.equal(observation.state, 'present');
  assert.deepEqual(client.calls, ['get-file:.gitattributes@trunk']);
});

test('discovery confirms a missing file through the root listing', async () => {
  const client = contentsClient({ files: {}, root: { entries: [{ name: 'README.md' }], complete: true } });
  const observation = await discoverGitattributesState({
    repositoryFullName: REPOSITORY,
    defaultBranch: BRANCH,
    client
  });
  assert.equal(observation.state, 'absent');
  assert.deepEqual(client.calls, ['get-file:.gitattributes@trunk', 'list-dir:/@trunk']);
});

test('403 and unconfirmed 404 responses are unknown, never failures', async () => {
  const cases = [
    { files: { '.gitattributes': restError(403) }, status: 403 },
    { files: {}, root: restError(403), status: 403 },
    { files: {}, root: null, status: 404 },
    { files: {}, root: { entries: [], complete: false }, status: 404 },
    { files: {}, root: { entries: [{ name: '.gitattributes' }], complete: true }, status: 404 },
    { files: { '.gitattributes': new Error('Network down') }, status: null }
  ];
  for (const { files, root, status } of cases) {
    const client = contentsClient({ files, root: root === null ? undefined : root });
    if (root === null) client.listRepositoryDirectory = async () => null;
    const observation = await discoverGitattributesState({
      repositoryFullName: REPOSITORY,
      defaultBranch: BRANCH,
      client
    });
    assert.equal(observation.state, 'unknown');
    assert.equal(observation.httpStatus, status);
    assert.equal(JSON.stringify(observation).includes('denied'), false);
  }

  const legacy = await discoverGitattributesState({
    repositoryFullName: REPOSITORY,
    defaultBranch: BRANCH,
    client: {}
  });
  assert.equal(legacy.reason, 'unsupported-client');
});

// Plan / apply ----------------------------------------------------------------

test('plan reports a missing .gitattributes without any write', async () => {
  const client = contentsClient({ files: {} });
  const execution = await runGovernance('plan', client);
  assert.equal(execution.plan.lineEndings.status, 'missing-file');
  assert.equal(execution.plan.action, 'create');
  assert.deepEqual(execution.plan.changes.map((change) => change.setting).includes('lineEndings'), false);
  assert.deepEqual(client.writes, []);
  const output = formatRepositoryGovernanceExecution(execution);
  assert.match(output, /^! Line endings \(advisory, not managed\): \.gitattributes is missing on "trunk"/m);
});

test('apply writes only the ruleset and never the .gitattributes file', async () => {
  const client = contentsClient({ files: { '.gitattributes': '*.sh eol=lf\n' } });
  const execution = await runGovernance('apply', client);
  assert.equal(execution.plan.lineEndings.status, 'missing-policy');
  assert.deepEqual(client.writes.map((write) => write.action), ['create']);
  const output = formatRepositoryGovernanceExecution(execution);
  assert.match(output, /! Line endings .*only for \*\.sh/);
  assert.match(output, /Applied: create completed/);
});

test('a converged ruleset with a compliant file stays a no-op', async () => {
  const managed = {
    id: 42,
    source_type: 'Repository',
    source: REPOSITORY,
    ...rulesetPayloadFromPolicy(POLICY)
  };
  const client = contentsClient({
    files: { '.gitattributes': '* text=auto eol=lf\n' },
    rulesets: [managed]
  });
  const execution = await runGovernance('apply', client);
  assert.equal(execution.plan.action, 'no-op');
  assert.equal(execution.plan.lineEndings.status, 'compliant');
  assert.deepEqual(client.writes, []);
  assert.match(formatRepositoryGovernanceExecution(execution), /^i Line endings .*text=auto eol=lf/m);
});

test('forbidden contents access yields an actionable unknown without leaking the token', async () => {
  const client = contentsClient({ files: { '.gitattributes': restError(403) } });
  const execution = await runGovernance('plan', client);
  assert.equal(execution.plan.lineEndings.status, 'unknown');
  const output = formatRepositoryGovernanceExecution(execution);
  assert.match(output, /^\? Line endings .*HTTP 403.*Contents: read/m);
  assert.equal(output.includes(TOKEN), false);
  assert.equal(JSON.stringify(execution.plan).includes(TOKEN), false);
});

test('mode off performs no contents read and prints no line-ending finding', async () => {
  const client = contentsClient({ files: {} });
  const policy = normalizeGovernanceConfig({ enabled: true, lineEndings: { mode: 'off' } });
  const execution = await runGovernance('plan', client, policy);
  assert.equal(execution.plan.lineEndings.status, 'disabled');
  assert.equal(client.calls.some((call) => call.startsWith('get-file') || call.startsWith('list-dir')), false);
  assert.doesNotMatch(formatRepositoryGovernanceExecution(execution), /Line endings/);
});

// Transport -----------------------------------------------------------------

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    text: async () => JSON.stringify(payload)
  };
}

test('transport reads text files and directories through the contents endpoint at a ref', async () => {
  const calls = [];
  const client = createGitHubRestClient({
    token: TOKEN,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), method: options.method });
      if (String(url).includes('/contents/.gitattributes')) {
        return jsonResponse(200, {
          type: 'file',
          path: '.gitattributes',
          sha: 'abc',
          encoding: 'base64',
          content: Buffer.from('* text=auto eol=lf\n').toString('base64')
        });
      }
      return jsonResponse(200, [{ name: 'README.md', type: 'file' }]);
    }
  });

  const file = await client.getRepositoryTextFile(REPOSITORY, '.gitattributes', 'release/v1');
  assert.equal(file.text, '* text=auto eol=lf\n');
  const root = await client.listRepositoryDirectory(REPOSITORY, '', 'release/v1');
  assert.deepEqual(root, { entries: [{ name: 'README.md', type: 'file' }], complete: true });
  assert.deepEqual(calls, [
    {
      url: 'https://api.github.com/repos/octo-org/product/contents/.gitattributes?ref=release%2Fv1',
      method: 'GET'
    },
    { url: 'https://api.github.com/repos/octo-org/product/contents?ref=release%2Fv1', method: 'GET' }
  ]);
});

test('transport maps 404 to null and keeps 403 as a classified error', async () => {
  const notFound = createGitHubRestClient({
    token: TOKEN,
    fetchImpl: async () => jsonResponse(404, { message: 'Not Found' })
  });
  assert.equal(await notFound.getRepositoryTextFile(REPOSITORY, '.gitattributes', 'main'), null);
  assert.equal(await notFound.listRepositoryDirectory(REPOSITORY, '', 'main'), null);

  const forbidden = createGitHubRestClient({
    token: TOKEN,
    fetchImpl: async () => jsonResponse(403, { message: 'Resource not accessible by integration' })
  });
  await assert.rejects(
    forbidden.getRepositoryTextFile(REPOSITORY, '.gitattributes', 'main'),
    (error) => error instanceof GitHubRestError && error.status === 403 && !error.message.includes(TOKEN)
  );
  await assert.rejects(forbidden.getRepositoryTextFile(REPOSITORY, '../x', 'main'), /relative/);
});

test('transport exposes no write path for repository contents', () => {
  const transport = fs.readFileSync(new URL('../src/github/rest-client.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(transport, /request\('(PUT|POST|PATCH|DELETE)', contentsPath/);
});
