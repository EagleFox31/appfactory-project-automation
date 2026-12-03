import { createHash } from 'node:crypto';

export const ACCEPTANCE_CONTRACT_VERSION = 1;
const stages = ['implementation', 'ci', 'deployment', 'acceptance'];
const sha = /^[a-f0-9]{40}$/;
const hash = /^[a-f0-9]{64}$/;
const id = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
const unique = values => new Set(values).size === values.length;
const array = value => Array.isArray(value) ? value : [];
const validId = value => typeof value === 'string' && id.test(value);
export function issueBodyDigest(body) {
  return createHash('sha256').update(String(body ?? ''), 'utf8').digest('hex');
}

// A pure planner. 'observed' is supplied by a trusted reader, never by the
// issue body or PR text. No network calls, permissions or issue mutations here.
export function planAcceptance(record, observed, {implementationOnly=false}={}) {
  const blocked = new Set();
  const add = reason => blocked.add(reason);
  const r = record ?? {};
  const o = observed ?? {};
  const issue = o.issue ?? {};
  if (r.version !== ACCEPTANCE_CONTRACT_VERSION) add('UNSUPPORTED_VERSION');
  if (o.complete !== true) add('INCOMPLETE_OBSERVATION');
  if (typeof r.repository !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r.repository) || r.repository !== o.repository) add('REPOSITORY_MISMATCH');
  if (!Number.isSafeInteger(r.issue) || r.issue < 1 || r.issue !== issue.number || issue.state !== 'OPEN') add('ISSUE_NOT_OPEN_OR_MISMATCH');
  if (!hash.test(r.issueBodySha256 ?? '') || typeof issue.body !== 'string' || issueBodyDigest(issue.body) !== r.issueBodySha256) add('ISSUE_SNAPSHOT_CHANGED');
  if (typeof r.issueUpdatedAt !== 'string' || !r.issueUpdatedAt || r.issueUpdatedAt !== issue.updatedAt) add('ISSUE_SNAPSHOT_CHANGED');
  if (!sha.test(r.revision ?? '') || r.revision !== o.defaultBranchRevision) add('REVISION_MISMATCH');
  // The reader must independently establish authorization and review provenance.
  if (o.review?.authorized !== true || o.review?.recordDigest !== o.recordDigest || !hash.test(o.recordDigest ?? '') || o.review?.revision !== r.revision) add('REVIEW_UNVERIFIED');
  const criteria = array(r.criteria);
  const requiredIds = array(o.review?.criterionIds);
  const ids = criteria.map(c => c?.id);
  if (!ids.length || !ids.every(validId) || !unique(ids) ||
      !requiredIds.length || !requiredIds.every(validId) || !unique(requiredIds) ||
      ids.length !== requiredIds.length || !ids.every(x => requiredIds.includes(x))) add('CRITERIA_INCOMPLETE');
  const proofs = array(o.proofs);
  if (!unique(proofs.map(p => p?.id))) add('AMBIGUOUS_PROOF');
  for (const criterion of criteria) {
    if (!criterion || criterion.status !== 'passed') { add('CRITERION_NOT_PASSED'); continue; }
    const references = array(criterion.evidence);
    if (!references.length || !references.every(validId) || !unique(references)) { add('EVIDENCE_MISSING'); continue; }
    const verified = references.map(ref => proofs.find(p => p?.id === ref));
    if (verified.some(p => !p || p.verified !== true || p.result !== 'success' ||
      p.repository !== r.repository || p.issue !== r.issue || p.revision !== r.revision ||
      !array(p.criterionIds).includes(criterion.id) || !stages.includes(p.kind))) add('EVIDENCE_UNVERIFIED');
    for (const stage of (implementationOnly ? stages.filter(s=>s!=='deployment') : stages)) {
      if (!verified.some(p => p?.kind === stage && p.verified === true && p.result === 'success')) add('MISSING_' + stage.toUpperCase());
    }
  }
  return { decision: blocked.size ? 'blocked' : 'eligible-for-review', reasons: [...blocked].sort() };
}
