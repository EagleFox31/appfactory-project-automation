import {test} from 'node:test';
import assert from 'node:assert/strict';
import {issueBodyDigest} from '../src/issue-acceptance.mjs';
import {planChecklistReconciliation} from '../src/issue-checklist-reconciliation.mjs';
const sha='a'.repeat(40),digest='b'.repeat(64),repo='org/repo',updatedAt='2026-12-03T10:00:00Z';
function fixture(body='Intro\r\n- [ ] Deliver <!-- appfactory-criterion:C1 -->\r\n- [ ] unrelated\r\n- [x] Test <!-- appfactory-criterion:C2 -->\r\n') {
 const kinds=['implementation','ci','deployment','acceptance'];
 const ids=['C1','C2'];
 const record={version:1,repository:repo,issue:5,issueBodySha256:issueBodyDigest(body),issueUpdatedAt:updatedAt,revision:sha,criteria:ids.map(id=>({id,status:'passed',evidence:kinds}))};
 const observed={repository:repo,complete:true,issue:{number:5,state:'OPEN',body,updatedAt},defaultBranchRevision:sha,recordDigest:digest,review:{authorized:true,recordDigest:digest,revision:sha,criterionIds:ids},proofs:kinds.map(kind=>({id:kind,kind,verified:true,result:'success',repository:repo,issue:5,revision:sha,criterionIds:ids}))};
 return {record,observed};
}
test('changes only the exact marked unchecked criterion and preserves CRLF and unmarked tasks',()=>{
 const {record,observed}=fixture();
 const result=planChecklistReconciliation(record,observed);
 assert.equal(result.decision,'eligible-for-review');
 assert.deepEqual(result.changes,[{criterionId:'C1',line:2}]);
 assert.equal(result.proposedBody,observed.issue.body.replace('[ ] Deliver','[x] Deliver'));
 assert.equal(result.expectedBodySha256,record.issueBodySha256);
});
test('all checked is no-change',()=>{
 const {record,observed}=fixture('- [x] A <!-- appfactory-criterion:C1 -->\n- [x] B <!-- appfactory-criterion:C2 -->');
 assert.equal(planChecklistReconciliation(record,observed).decision,'no-change');
});
test('duplicates, missing markers and fenced examples block',()=>{
 for(const body of ['- [ ] A <!-- appfactory-criterion:C1 -->\n- [ ] B <!-- appfactory-criterion:C1 -->','- [ ] A <!-- appfactory-criterion:C1 -->\n- [ ] unrelated','- [ ] A <!-- appfactory-criterion:C1 -->\n~~~\n- [ ] B <!-- appfactory-criterion:C2 -->\n~~~']){
  const {record,observed}=fixture(body);
  assert.equal(planChecklistReconciliation(record,observed).decision,'blocked');
 }
});
test('stale body and incomplete evidence block without proposed body',()=>{
 const {record,observed}=fixture();observed.issue.body+='edited';observed.proofs.pop();
 const result=planChecklistReconciliation(record,observed);
 assert.equal(result.decision,'blocked');assert.equal(result.proposedBody,undefined);
});
test('unmarked legacy checklists are not automatically edited',()=>{
 const {record,observed}=fixture('- [ ] A\n- [ ] B');
 assert.equal(planChecklistReconciliation(record,observed).decision,'blocked');
});
