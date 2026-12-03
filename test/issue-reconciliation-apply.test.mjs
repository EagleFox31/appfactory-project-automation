import {test} from 'node:test';
import assert from 'node:assert/strict';
import {issueBodyDigest} from '../src/issue-acceptance.mjs';
import {reconcileApprovedIssue} from '../src/issue-reconciliation-apply.mjs';
import {linkedIssueTargetStatus} from '../src/lib.mjs';
import {createGitHubRestClient} from '../src/github/rest-client.mjs';
const repository='org/repo',revision='a'.repeat(40),head='b'.repeat(40),now='2026-12-03T10:00:00Z';
function fixture({partial=false,checked=false,legacy=false}={}){
 const body='- ['+(checked?'x':' ')+'] Delivery <!-- appfactory-criterion:C1 -->'+(partial?'\n- [ ] Pending <!-- appfactory-criterion:C2 -->':'')+(legacy?'\n- [ ] Legacy':'');
 const issue={number:5,state:'open',body,updated_at:now};
 const record={version:1,repository,issue:5,issueBodySha256:issueBodyDigest(body),issueUpdatedAt:now,revision,scope:partial?'partial':'full',closeIssue:!partial,criteria:[{id:'C1',status:'passed',evidence:['implementation','ci','deployment','acceptance']}],proofRefs:{pullRequest:6,workflowRun:7,deployment:8}};
 const pr={number:11,state:'open',draft:false,base:{repo:{full_name:repository},ref:'main'},head:{repo:{full_name:repository},sha:head},user:{id:10}};
 const delivery={number:6,merged:true,base:{repo:{full_name:repository},ref:'main'},merge_commit_sha:revision};
 const ci={id:7,repository:{full_name:repository},head_repository:{full_name:repository},path:'.github/workflows/ci.yml',event:'push',head_sha:revision,status:'completed',conclusion:'success'};
 const deploy={id:8,sha:revision,environment:'production'},status={id:9,state:'success'};
 const reviews=[],writes=[];
 const client={
  getRepository:async()=>({full_name:repository,default_branch:'main'}),
  getBranch:async()=>({name:'main',commit:{sha:revision}}),
  getIssue:async()=>({...issue}),
  getPullRequest:async(_,n)=>n===11?pr:delivery,
  getWorkflowRun:async()=>ci,getDeployment:async()=>deploy,listLatestDeploymentStatuses:async()=>[status],
  getReconciliationRecord:async(_,ref)=>{assert.equal(ref,head);const bytes=Buffer.from(JSON.stringify(record));return {type:'file',path:'.appfactory/issue-reconciliation.json',encoding:'base64',size:bytes.length,content:bytes.toString('base64')};},
  listPullRequestReviews:async()=>reviews,
  updateReconciledIssue:async(_,n,p)=>{assert.equal(n,5);writes.push(p);issue.body=p.body;if(p.close)issue.state='closed';issue.updated_at='2026-12-03T10:01:00Z';return issue;}
 };
 const args={client,repository,approvalPr:11,policy:{repository,reviewerIds:[42],ciWorkflow:ci.path,deploymentEnvironment:'production'}};
 async function approve(){
  const plan=await reconcileApprovedIssue(args);assert.equal(plan.decision,'ready-for-approval');
  reviews.push({id:100,user:{id:42,type:'User'},state:'APPROVED',commit_id:head,submitted_at:now,body:'AppFactory checklist approval: '+plan.approvalDigest});
  return plan;
 }
 return {args,issue,record,ci,deploy,status,reviews,writes,approve};
}
test('qualified full record actually writes checked body and completed issue once',async()=>{
 const f=fixture();await f.approve();assert.equal(f.writes.length,0);
 const result=await reconcileApprovedIssue({...f.args,apply:true});assert.equal(result.decision,'closed');assert.equal(f.issue.state,'closed');assert.match(f.issue.body,/- \[x\]/);assert.equal(f.writes.length,1);
 assert.equal((await reconcileApprovedIssue({...f.args,apply:true})).decision,'blocked');assert.equal(f.writes.length,1);
});
test('partial approval writes only proved criterion and does not close',async()=>{
 const f=fixture({partial:true});await f.approve();
 const result=await reconcileApprovedIssue({...f.args,apply:true});assert.equal(result.decision,'checklist-updated');assert.equal(f.issue.state,'open');assert.match(f.issue.body,/- \[ \] Pending/);assert.equal(f.writes[0].close,false);
});
test('fully checked issue can close only with independent approval',async()=>{
 const f=fixture({checked:true});await f.approve();assert.equal((await reconcileApprovedIssue({...f.args,apply:true})).decision,'closed');
});
test('missing approval, changed issue, failed deployment, failed CI or wrong workflow never write',async()=>{
 for(const mutate of [f=>f.reviews.length=0,f=>f.issue.body+=' edited',f=>f.status.state='failure',f=>f.ci.conclusion='failure',f=>f.ci.path='.github/workflows/untrusted.yml']){
  const f=fixture();await f.approve();mutate(f);assert.equal((await reconcileApprovedIssue({...f.args,apply:true})).decision,'blocked');assert.equal(f.writes.length,0);
 }
});
test('unmapped checklist prevents full closure',async()=>{
 const f=fixture({legacy:true});assert.equal((await reconcileApprovedIssue(f.args)).decision,'blocked');assert.equal(f.writes.length,0);
});
test('unknown write outcome is not blindly retried',async()=>{
 const f=fixture();await f.approve();let writes=0;f.args.client.updateReconciledIssue=async()=>{writes++;throw Error('transport');};
 assert.equal((await reconcileApprovedIssue({...f.args,apply:true})).decision,'write-unconfirmed');assert.equal(writes,1);
});
test('REST writes one scoped PATCH and completed state only when requested',async()=>{
 const requests=[];const client=createGitHubRestClient({token:'fixture',fetchImpl:async(url,opts)=>{requests.push({url:String(url),method:opts.method,body:JSON.parse(opts.body)});return new Response('{}');}});
 await client.updateReconciledIssue(repository,5,{body:'updated',close:false});
 await client.updateReconciledIssue(repository,5,{body:'updated',close:true});
 assert.deepEqual(requests.map(x=>x.method),['PATCH','PATCH']);assert.ok(requests.every(x=>x.url.endsWith('/repos/org/repo/issues/5')));assert.deepEqual(requests[0].body,{body:'updated'});assert.deepEqual(requests[1].body,{body:'updated',state:'closed',state_reason:'completed'});
});
test('merged PR does not mark open issue Done and closed issue stays Done',()=>{
 const t={issueClosed:'Done',issueOpened:'Backlog',pullRequestMerged:'Done',pullRequestReady:'Review'};
 assert.equal(linkedIssueTargetStatus('OPEN',{action:'closed',merged:true},t),'Backlog');
 assert.equal(linkedIssueTargetStatus('CLOSED',{action:'opened',draft:false},t),'Done');
 assert.equal(linkedIssueTargetStatus('CLOSED',{action:'closed',merged:true},t),'Done');
});
