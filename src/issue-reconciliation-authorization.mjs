import {createHash} from 'node:crypto';
import {issueBodyDigest} from './issue-acceptance.mjs';
import {planChecklistReconciliation} from './issue-checklist-reconciliation.mjs';

const sha = /^[a-f0-9]{40}$/;
const hash = /^[a-f0-9]{64}$/;
const positive = n => Number.isSafeInteger(n) && n > 0;
const digest = value => createHash('sha256').update(value,'utf8').digest('hex');
const blocked = reason => ({decision:'blocked',reason});
const time = value => typeof value === 'string' ? Date.parse(value) : NaN;

// This digest binds one specific action, not merely an issue number.
export function reconciliationApprovalDigest(record, observation, plan, approvalPr, approvalHead) {
  return digest(JSON.stringify([
    'appfactory-checklist-approval-v1', record.repository, record.issue,
    record.revision, observation.recordDigest, plan.expectedUpdatedAt,
    plan.expectedBodySha256, plan.proposedBodySha256, approvalPr, approvalHead
  ]));
}

// policy must come from trusted administrator configuration, never the
// candidate PR, review text, issue, or workflow-dispatch input.
export async function authorizeChecklistPlan({client, record, observation, policy, approvalPr}) {
  if (!policy || policy.repository !== record?.repository ||
      !Array.isArray(policy.reviewerIds) || !policy.reviewerIds.length ||
      !policy.reviewerIds.every(positive) || new Set(policy.reviewerIds).size !== policy.reviewerIds.length ||
      !positive(approvalPr) || !hash.test(observation?.recordDigest ?? '')) return blocked('POLICY_OR_SCOPE_INVALID');
  const plan = planChecklistReconciliation(record, observation);
  if (plan.decision === 'no-change' && record.closeIssue !== true) return {decision:'no-change'};
  if (!['eligible-for-review','no-change'].includes(plan.decision)) return blocked('CHECKLIST_PLAN_BLOCKED');
  const repository = record.repository;
  try {
    const meta = await client.getRepository(repository);
    if (meta?.full_name !== repository || !meta.default_branch) return blocked('REPOSITORY_UNVERIFIED');
    const pr = await client.getPullRequest(repository, approvalPr);
    if (pr?.number !== approvalPr || pr.state !== 'open' || pr.draft !== false ||
        pr.base?.repo?.full_name !== repository || pr.base?.ref !== meta.default_branch ||
        pr.head?.repo?.full_name !== repository || !sha.test(pr.head?.sha ?? '') ||
        !positive(pr.user?.id)) return blocked('APPROVAL_PR_INVALID');
    const approvalHead = pr.head.sha;
    const approvalDigest = reconciliationApprovalDigest(record, observation, plan, approvalPr, approvalHead);
    const reviews = await client.listPullRequestReviews(repository, approvalPr);
    if (!Array.isArray(reviews) || reviews.some(r=>!positive(r?.id)) ||
        new Set(reviews.map(r=>r.id)).size !== reviews.length) return blocked('REVIEWS_INCOMPLETE');
    const latest = new Map();
    for (const review of reviews) {
      const reviewerId = review.user?.id;
      if (!policy.reviewerIds.includes(reviewerId) || reviewerId === pr.user.id ||
          review.user?.type !== 'User' || !['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(review.state)) continue;
      const submitted = time(review.submitted_at);
      if (!Number.isFinite(submitted)) return blocked('REVIEW_TIMESTAMP_INVALID');
      const previous = latest.get(reviewerId);
      if (!previous || submitted > time(previous.submitted_at) ||
          (submitted === time(previous.submitted_at) && review.id > previous.id)) latest.set(reviewerId,review);
    }
    if ([...latest.values()].some(r=>r.state==='CHANGES_REQUESTED')) return blocked('CHANGES_REQUESTED');
    const accepted = [...latest.values()].find(r=>r.state==='APPROVED' &&
      r.commit_id===approvalHead && r.body?.trim() === 'AppFactory checklist approval: '+approvalDigest);
    if (!accepted) return blocked('EXACT_APPROVAL_MISSING');
    const [endMeta,issue,head,endPr] = await Promise.all([
      client.getRepository(repository),client.getIssue(repository,record.issue),
      client.getBranch(repository,meta.default_branch),client.getPullRequest(repository,approvalPr)
    ]);
    if (endMeta?.full_name!==repository || endMeta.default_branch!==meta.default_branch ||
        issue?.number!==record.issue || issue.pull_request || issue.state!=='open' ||
        typeof issue.body!=='string' || issue.updated_at!==plan.expectedUpdatedAt ||
        issueBodyDigest(issue.body)!==plan.expectedBodySha256 ||
        head?.name!==meta.default_branch || head.commit?.sha!==record.revision ||
        endPr?.number!==approvalPr || endPr.state!=='open' || endPr.draft!==false ||
        endPr.head?.sha!==approvalHead || endPr.head?.repo?.full_name!==repository ||
        endPr.base?.repo?.full_name!==repository || endPr.base?.ref!==meta.default_branch ||
        endPr.user?.id!==pr.user.id) return blocked('STALE_APPROVAL_OR_ISSUE');
    // Authorization only. The separate apply runtime performs a final recheck and write; GitHub has no atomic compare-and-swap for issue edits.
    return {decision:'authorized-plan-only',approvalDigest,reviewId:accepted.id,
      reviewerId:accepted.user.id,approvalPr,approvalHead,
      repository,issue:record.issue,revision:record.revision,
      expectedBodySha256:plan.expectedBodySha256,expectedUpdatedAt:plan.expectedUpdatedAt,
      proposedBodySha256:plan.proposedBodySha256,changes:plan.changes};
  } catch {
    return blocked('AUTHORITY_UNAVAILABLE');
  }
}
