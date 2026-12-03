import fs from 'node:fs';
import { collectIssueEvidence, formatIssueEvidence } from './issue-reconciliation.mjs';

const repository = process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;
if (!repository || !token) throw new Error('Repository and read-only GitHub token required.');
async function graphql(query, variables) {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'AppFactory-Issue-Reconciliation'},
    body: JSON.stringify({query, variables}),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('GitHub evidence request failed.');
  const result = await response.json();
  if (result.errors?.length || !result.data) throw new Error('GitHub evidence response invalid.');
  return result.data;
}
try {
  const result = await collectIssueEvidence(graphql, repository);
  const report = formatIssueEvidence(result.findings, result) + '\nScanned ' + result.issueCount + ' open issues and ' + result.pullCount + ' merged PRs.\n';
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
  console.log(report);
} catch {
  console.error('Issue reconciliation unavailable; no closure or completeness inferred.');
  process.exitCode = 1;
}
