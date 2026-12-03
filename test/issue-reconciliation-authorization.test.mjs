import {test} from 'node:test';
import assert from 'node:assert/strict';
import {issueBodyDigest} from '../src/issue-acceptance.mjs';
import {planChecklistReconciliation} from '../src/issue-checklist-reconciliation.mjs';
import {authorizeChecklistPlan,reconciliationApprovalDigest} from '../src/issue-reconciliation-authorization.mjs';
const repository='org/repo',revision='a'.repeat(40),approvalHead='c'.repeat(40),recordDigest='b'.repeat(64),updatedAt='2026-12-03T10:00:00Z';
function fixture(){
 const body='- [ ] Ship <!-- appfactory-criterion:C1 -->';
 const kinds=['implementation','ci','deployment','acceptance'];
 const record={version:1,repository,issue:5,issueBodySha256:issueBodyDigest(body),issueUpdatedAt:updatedAt,revision,criteria:[{id:'C1',status:'passed',evidence:kinds}]};
 const observation={repository,complete:true,issue:{number:5,state:'OPEN',body,updatedAt},defaultBranchRevision:revision,recordDigest,review:{authorized:true,recordDigest,revision,criterionIds:['C1']},proofs:kinds.map(kind=>({id:kind,kind,verified:true,result:'success',repository,issue:5,revision,criterionIds:['C1']}))};
 const policy={repository,reviewerIds:[42]};
 const approvalPr=11;
 const pr={number:11,state:'open',draft:false,base:{repo:{full_name:repository},ref:'main'},head:{repo:{full_name:repository},sha:approvalHead},user:{id:10}};
 const plan=planChecklistReconciliation(record,observation);
 const digest=reconciliationApprovalDigest(record,observation,plan,approvalPr,approvalHead);
 const approval={id:100,user:{id:42,type:'User'},state:'APPROVED',commit_id:approvalHead,submitted_at:updatedAt,body:'AppFactory checklist approval: '+digest};
 const reviews=[approval];
 const client={getRepository:async()=>({full_name:repository,default_branch:'main'}),getPullRequest:async()=>pr,listPullRequestReviews:async()=>reviews,getIssue:async()=>({number:5,state:'open',body,updated_at:updatedAt}),getBranch:async()=>({name:'main',commit:{sha:revision}})};
 return {args:{client,record,observation,policy,approvalPr},pr,reviews,approval};
}
test('exact independent review authorizes a plan only',async()=>{
 const {args}=fixture();const result=await authorizeChecklistPlan(args);
 assert.equal(result.decision,'authorized-plan-only');assert.equal(result.reviewId,100);assert.equal(result.proposedBody,undefined);
});
test('wrong identity, self approval, bot, or wrong digest is blocked',async()=>{
 for(const change of [f=>f.approval.user.id=99,f=>f.pr.user.id=42,f=>f.approval.user.type='Bot',f=>f.approval.body='approved']){
  const f=fixture();change(f);assert.equal((await authorizeChecklistPlan(f.args)).decision,'blocked');
 }
});
test('dismissed or superseded review and changed review commit are blocked',async()=>{
 for(const state of ['DISMISSED','CHANGES_REQUESTED']){
  const f=fixture();f.reviews.push({...f.approval,id:101,state});assert.equal((await authorizeChecklistPlan(f.args)).decision,'blocked');
 }
 const f=fixture();f.approval.commit_id=revision;assert.equal((await authorizeChecklistPlan(f.args)).decision,'blocked');
});
test('changed issue or branch after review is blocked',async()=>{
 const f=fixture();f.args.client.getIssue=async()=>({number:5,state:'open',body:'edited',updated_at:updatedAt});
 assert.equal((await authorizeChecklistPlan(f.args)).reason,'STALE_APPROVAL_OR_ISSUE');
});
test('missing policy or unavailable reviews fail closed',async()=>{
 let f=fixture();f.args.policy=null;assert.equal((await authorizeChecklistPlan(f.args)).decision,'blocked');
 f=fixture();f.args.client.listPullRequestReviews=async()=>{throw Error('403')};assert.equal((await authorizeChecklistPlan(f.args)).reason,'AUTHORITY_UNAVAILABLE');
});
