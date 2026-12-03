// Reads factual GitHub records. It intentionally cannot authorize acceptance or
// promote a GitHub success flag into a criterion-specific proof.
import { issueBodyDigest } from './issue-acceptance.mjs';

const sha = /^[a-f0-9]{40}$/;
const repoPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const positive = n => Number.isSafeInteger(n) && n > 0;
const refs = ['pullRequests','workflowRuns','deployments'];

export async function readIssueEvidence(client, repository, issueNumber, requested = {}) {
  if (typeof repository !== 'string' || !repoPattern.test(repository) || !positive(issueNumber)) throw new Error('Invalid evidence scope.');
  const selection = {};
  for (const kind of refs) {
    const values = requested[kind] ?? [];
    if (!Array.isArray(values) || values.length > 50 || !values.every(positive) || new Set(values).size !== values.length) throw new Error('Invalid evidence references.');
    selection[kind] = values;
  }
  const meta = await client.getRepository(repository);
  if (meta?.full_name !== repository || !meta.default_branch) throw new Error('Repository identity unavailable.');
  const branch = await client.getBranch(repository, meta.default_branch);
  const revision = branch?.commit?.sha;
  if (branch?.name !== meta.default_branch || !sha.test(revision ?? '')) throw new Error('Default branch revision unavailable.');
  const issue = await client.getIssue(repository, issueNumber);
  if (issue?.number !== issueNumber || issue.pull_request || typeof issue.body !== 'string' || !issue.updated_at) throw new Error('Issue snapshot unavailable.');
  const facts = [];
  const unavailable = [];
  for (const number of selection.pullRequests) {
    try {
      const pr = await client.getPullRequest(repository, number);
      if (pr?.number !== number || pr.base?.repo?.full_name !== repository) throw new Error('PR scope mismatch.');
      facts.push({kind:'implementation',id:number,merged:pr.merged === true,defaultBranch:pr.base.ref === meta.default_branch,mergeRevision:pr.merge_commit_sha ?? null,exactRevision:pr.merge_commit_sha === revision});
    } catch { unavailable.push({kind:'implementation',id:number}); }
  }
  for (const id of selection.workflowRuns) {
    try {
      const run = await client.getWorkflowRun(repository,id);
      if (run?.id !== id || run.repository?.full_name !== repository || run.head_repository?.full_name !== repository) throw new Error('Run scope mismatch.');
      facts.push({kind:'ci',id,path:run.path ?? null,event:run.event ?? null,revision:run.head_sha ?? null,exactRevision:run.head_sha === revision,completed:run.status === 'completed',conclusion:run.conclusion ?? null});
    } catch { unavailable.push({kind:'ci',id}); }
  }
  for (const id of selection.deployments) {
    try {
      const d = await client.getDeployment(repository,id);
      if (d?.id !== id || !sha.test(d.sha ?? '') || typeof d.environment !== 'string') throw new Error('Deployment scope mismatch.');
      const statuses = await client.listLatestDeploymentStatuses(repository,id);
      if (!Array.isArray(statuses) || statuses.length !== 1 || !positive(statuses[0]?.id)) throw new Error('Deployment status unavailable.');
      facts.push({kind:'deployment',id,environment:d.environment,revision:d.sha,exactRevision:d.sha === revision,latestStatusId:statuses[0].id,state:statuses[0].state ?? null});
    } catch { unavailable.push({kind:'deployment',id}); }
  }
  // Recheck both authorities after collection to catch concurrent changes.
  const [endMeta,endIssue,endBranch] = await Promise.all([client.getRepository(repository),client.getIssue(repository,issueNumber),client.getBranch(repository,meta.default_branch)]);
  const stable = endMeta?.full_name === repository && endMeta.default_branch === meta.default_branch &&
    endBranch?.name === meta.default_branch && endBranch.commit?.sha === revision &&
    endIssue?.number === issueNumber && endIssue.state === issue.state && endIssue.updated_at === issue.updated_at &&
    typeof endIssue.body === 'string' && issueBodyDigest(endIssue.body) === issueBodyDigest(issue.body);
  return {repository,issue:{number:issueNumber,state:issue.state === 'open'?'OPEN':'CLOSED',bodySha256:issueBodyDigest(issue.body),updatedAt:issue.updated_at},defaultBranch:meta.default_branch,revision,facts,unavailable,stable,complete:stable && unavailable.length === 0,acceptanceAuthority:'not-verified',decision:'blocked'};
}
