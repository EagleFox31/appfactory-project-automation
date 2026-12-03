import { test } from 'node:test';
import assert from 'node:assert/strict';
import { issueBodyDigest, planAcceptance } from '../src/issue-acceptance.mjs';
const revision = 'a'.repeat(40);
const recordDigest = 'b'.repeat(64);
function fixture() {
  const body = '- [ ] proof of done';
  const issue = {number:5,state:'OPEN',body,updatedAt:'2026-12-03T09:00:00Z'};
  const kinds = ['implementation','ci','deployment','acceptance'];
  const record = {version:1,repository:'org/repo',issue:5,issueBodySha256:issueBodyDigest(body),issueUpdatedAt:issue.updatedAt,revision,criteria:[{id:'C-01',status:'passed',evidence:kinds}]};
  const observed = {repository:'org/repo',complete:true,issue,defaultBranchRevision:revision,recordDigest,review:{authorized:true,recordDigest,revision,criterionIds:['C-01']},proofs:kinds.map(kind=>({id:kind,kind,verified:true,result:'success',repository:'org/repo',issue:5,revision,criterionIds:['C-01']}))};
  return {record,observed};
}
test('all trusted evidence permits review only, not automatic closure',()=>{
 const {record,observed}=fixture();
 assert.deepEqual(planAcceptance(record,observed),{decision:'eligible-for-review',reasons:[]});
});
test('merged implementation alone is not delivery',()=>{
 const {record,observed}=fixture(); observed.proofs=observed.proofs.slice(0,1);
 const result=planAcceptance(record,observed);
 assert.equal(result.decision,'blocked'); assert.ok(result.reasons.includes('MISSING_DEPLOYMENT')); assert.ok(result.reasons.includes('MISSING_ACCEPTANCE'));
});
test('stale issue or branch invalidates evidence',()=>{
 const {record,observed}=fixture(); observed.issue.body+=' edited'; observed.defaultBranchRevision='c'.repeat(40);
 const result=planAcceptance(record,observed);
 assert.ok(result.reasons.includes('ISSUE_SNAPSHOT_CHANGED')); assert.ok(result.reasons.includes('REVISION_MISMATCH'));
});
test('untrusted review, omitted criterion and incomplete observation block',()=>{
 const {record,observed}=fixture(); observed.review.authorized=false; observed.review.criterionIds.push('C-02'); observed.complete=false;
 const result=planAcceptance(record,observed);
 for(const reason of ['REVIEW_UNVERIFIED','CRITERIA_INCOMPLETE','INCOMPLETE_OBSERVATION']) assert.ok(result.reasons.includes(reason));
});
test('foreign repository or stale proof cannot qualify',()=>{
 const {record,observed}=fixture(); observed.proofs[0].repository='other/repo'; observed.proofs[1].revision='c'.repeat(40);
 assert.ok(planAcceptance(record,observed).reasons.includes('EVIDENCE_UNVERIFIED'));
});
test('closed issue and duplicate evidence cannot qualify',()=>{
 const {record,observed}=fixture(); observed.issue.state='CLOSED'; observed.proofs.push(observed.proofs[0]);
 const result=planAcceptance(record,observed);
 assert.ok(result.reasons.includes('ISSUE_NOT_OPEN_OR_MISMATCH')); assert.ok(result.reasons.includes('AMBIGUOUS_PROOF'));
});
test('record alone cannot authorize any operation',()=>{
 const {record}=fixture(); assert.equal(planAcceptance(record,{}).decision,'blocked');
});
