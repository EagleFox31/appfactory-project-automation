import fs from 'node:fs';
import {buildReconciliationSnapshot} from './issue-reconciliation-snapshot.mjs';
import {createGitHubRestClient} from './github/rest-client.mjs';
import {enrichReconciliationCandidates,formatReconciliationDryRun} from './issue-reconciliation-dry-run.mjs';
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
  const startedAt=new Date().toISOString();
  const result = await collectIssueEvidence(graphql, repository);
  const client=createGitHubRestClient({token,fetchImpl:(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(10000)})});
  const enrichment=await enrichReconciliationCandidates(client,repository,result);
  const report = formatIssueEvidence(result.findings, result) + '\nScanned ' + result.issueCount + ' open issues and ' + result.pullCount + ' merged PRs.\n\n' + formatReconciliationDryRun(enrichment);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
  console.log(report);
  if (process.env.RECONCILIATION_SNAPSHOT_PATH) {
    const snapshot=buildReconciliationSnapshot({repository,runId:Number(process.env.GITHUB_RUN_ID),runAttempt:Number(process.env.GITHUB_RUN_ATTEMPT),
      workflowRevision:process.env.GITHUB_SHA,runtimeRevision:process.env.APPFACTORY_RUNTIME_REVISION,startedAt,finishedAt:new Date().toISOString(),scan:result,enrichment});
    fs.writeFileSync(process.env.RECONCILIATION_SNAPSHOT_PATH,JSON.stringify(snapshot,null,2)+'\n',{flag:'wx'});
  }
} catch {
  console.error('Issue reconciliation unavailable; no closure or completeness inferred.');
  process.exitCode = 1;
}
