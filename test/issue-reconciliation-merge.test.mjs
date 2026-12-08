import {test} from 'node:test';
import assert from 'node:assert/strict';
import {issueBodyDigest} from '../src/issue-acceptance.mjs';
import {reconcileMergedIssue} from '../src/issue-reconciliation-merge.mjs';
const repository='org/repo',revision='a'.repeat(40),head='b'.repeat(40),now='2026-12-03T10:00:00Z';
function fixture(partial=false){
 const body='<!-- appfactory-reconciliation: implementation -->\n- [ ] Deliver <!-- appfactory-criterion:C1 -->'+(partial?'\n- [ ] Remaining <!-- appfactory-criterion:C2 -->':'');
 const issue={number:5,state:'open',body,updated_at:now};
 const record={version:1,repository,pr:6,issue:5,issueBodySha256:issueBodyDigest(body),issueUpdatedAt:now,evidenceMode:'implementation',scope:partial?'partial':'full',closeIssue:!partial,criteria:['C1']};
 const pr={number:6,merged:true,merge_commit_sha:revision,base:{ref:'main',repo:{full_name:repository}},head:{sha:head,repo:{full_name:repository}},merged_by:{type:'User',id:42}};
 const run={id:7,repository:{full_name:repository},head_repository:{full_name:repository},head_branch:'main',event:'push',path:'.github/workflows/ci.yml',status:'completed',conclusion:'success',head_sha:revision};
 const writes=[];const policy={repository,reviewerIds:[42],ciWorkflow:run.path,mergeDrivenImplementation:true};
 const client={getRepository:async()=>({full_name:repository,default_branch:'main'}),getBranch:async()=>({commit:{sha:revision}}),getWorkflowRun:async()=>run,getCommit:async()=>({sha:revision,files:[{filename:'.appfactory/reconciliation/pr-6.json',status:'added'}]}),listCommitPullRequests:async()=>{throw Error('association listing must not be called');},getPullRequest:async()=>pr,getIssue:async()=>({...issue}),getMergedReconciliationRecord:async()=>{const bytes=Buffer.from(JSON.stringify(record));return {type:'file',path:'.appfactory/reconciliation/pr-6.json',encoding:'base64',size:bytes.length,content:bytes.toString('base64')};},updateReconciledIssue:async(_,n,p)=>{assert.equal(n,5);writes.push(p);issue.body=p.body;if(p.close){issue.state='closed';issue.state_reason='completed';}}};
 return {args:{client,repository,runId:7,policy,apply:true},issue,record,pr,run,writes};
}
test('exact trusted merged PR and successful main CI closes implementation-only issue',async()=>{const f=fixture();assert.equal((await reconcileMergedIssue(f.args)).decision,'closed');assert.equal(f.issue.state,'closed');assert.match(f.issue.body,/\[x\]/);assert.equal(f.writes.length,1);assert.equal((await reconcileMergedIssue(f.args)).decision,'project-resync');assert.equal(f.writes.length,1);});
test('partial merge checks only approved criterion and leaves issue open',async()=>{const f=fixture(true);assert.equal((await reconcileMergedIssue(f.args)).decision,'checklist-updated');assert.match(f.issue.body,/\[ \] Remaining/);assert.equal(f.issue.state,'open');});
test('ordinary merge with no record safely skips',async()=>{const f=fixture();f.args.client.getCommit=async()=>({sha:revision,files:[]});f.pr.merged_by.id=99;assert.equal((await reconcileMergedIssue(f.args)).decision,'skipped');assert.equal(f.writes.length,0);});
test('wrong maintainer, failed CI, stale issue, changed main, unmarked task or missing opt-in never writes',async()=>{for(const mutate of [f=>f.pr.merged_by.id=99,f=>f.run.conclusion='failure',f=>f.issue.body+=' changed',f=>f.args.client.getBranch=async()=>({commit:{sha:head}}),f=>{f.issue.body+='\n- [ ] Other';f.record.issueBodySha256=issueBodyDigest(f.issue.body);},f=>{f.issue.body=f.issue.body.replace('<!-- appfactory-reconciliation: implementation -->\n','');f.record.issueBodySha256=issueBodyDigest(f.issue.body);},f=>f.args.policy.mergeDrivenImplementation=false]){const f=fixture();mutate(f);assert.ok(['blocked','skipped'].includes((await reconcileMergedIssue(f.args)).decision));assert.equal(f.writes.length,0);}});
test('mismatched PR head record blocks closure',async()=>{const f=fixture();const original=f.args.client.getMergedReconciliationRecord;f.args.client.getMergedReconciliationRecord=async(_,ref)=>ref===head?null:original();assert.equal((await reconcileMergedIssue(f.args)).reason,'RECORD_NOT_ON_PR_HEAD');assert.equal(f.writes.length,0);});

test('exact commit record discovers the candidate without either PR listing',async()=>{
 const f=fixture();f.args.client.listRecentClosedPullRequests=async()=>{throw Error('must not list PRs');};
 const original=f.args.client.getPullRequest;f.args.client.getPullRequest=async(repo,n)=>{assert.equal(repo,repository);assert.equal(n,6);return original(repo,n);};
 assert.equal((await reconcileMergedIssue(f.args)).decision,'closed');assert.equal(f.writes.length,1);
});
test('filename is not authorization: wrong merge SHA or wrong PR number blocks',async()=>{
 for(const mutate of [f=>f.pr.merge_commit_sha=head,f=>f.pr.number=99]){
  const f=fixture();mutate(f);assert.equal((await reconcileMergedIssue(f.args)).reason,'MERGE_SCOPE_INVALID');assert.equal(f.writes.length,0);
 }
});
test('ambiguous, reused, truncated or foreign commit diff cannot authorize writes',async()=>{
 for(const commit of [{sha:revision,files:[{filename:'.appfactory/reconciliation/pr-6.json',status:'modified'}]},
 {sha:revision,files:[{filename:'.appfactory/reconciliation/pr-6.json',status:'added'},{filename:'.appfactory/reconciliation/pr-7.json',status:'added'}]},
 {sha:revision,files:Array.from({length:300},(_,i)=>({filename:'file-'+i,status:'added'}))},
 {sha:head,files:[{filename:'.appfactory/reconciliation/pr-6.json',status:'added'}]}]){
  const f=fixture();f.args.client.getCommit=async()=>commit;assert.equal((await reconcileMergedIssue(f.args)).decision,'blocked');assert.equal(f.writes.length,0);
 }
});

test('independent complete merge evidence recovers incomplete REST shape',async()=>{
 const f=fixture();f.args.client.getPullRequest=async()=>({number:6,merged:true,merge_commit_sha:revision,base:'main'});
 f.args.client.getPullRequestMergeEvidence=async(repo,n)=>{assert.equal(repo,repository);assert.equal(n,6);return f.pr;};
 assert.equal((await reconcileMergedIssue(f.args)).decision,'closed');assert.equal(f.writes.length,1);
});
test('no authoritative alternative means exact safe diagnostics and no writes',async()=>{
 const f=fixture();f.args.client.getPullRequest=async()=>({number:6,merged:true,merge_commit_sha:revision});
 f.args.client.getPullRequestMergeEvidence=async()=>({...f.pr,merge_commit_sha:head});
 const result=await reconcileMergedIssue(f.args);assert.equal(result.reason,'MERGE_SCOPE_INVALID');assert.ok(result.restFailures.includes('BASE_BRANCH'));assert.deepEqual(result.graphqlFailures,['MERGE_SHA']);assert.equal(f.writes.length,0);
});
test('GraphQL recovery never bypasses maintainer authorization',async()=>{
 const f=fixture();f.args.client.getPullRequest=async()=>({number:6});f.args.client.getPullRequestMergeEvidence=async()=>({...f.pr,merged_by:{type:'Bot',id:42}});
 assert.equal((await reconcileMergedIssue(f.args)).reason,'UNAUTHORIZED_MERGE');assert.equal(f.writes.length,0);
});

test('lost PATCH response after committed closure is recovered by exact readback, never another write',async()=>{
 const f=fixture(),write=f.args.client.updateReconciledIssue;
 f.args.client.updateReconciledIssue=async(...args)=>{await write(...args);throw new Error('transport timeout after commit');};
 const result=await reconcileMergedIssue(f.args);
 assert.equal(result.decision,'closed');assert.equal(result.recoveredByReadback,true);assert.equal(f.writes.length,1);
});
test('ambiguous failure before mutation never retries PATCH or signals closure',async()=>{
 const f=fixture();let calls=0;
 f.args.client.updateReconciledIssue=async()=>{calls++;throw Error('connection lost');};
 const result=await reconcileMergedIssue(f.args);assert.equal(result.decision,'write-unconfirmed');assert.equal(result.reason,'READBACK_FAILED');assert.equal(calls,1);assert.equal(f.issue.state,'open');
});
test('rate-limit response stops without another read or mutation',async()=>{
 const f=fixture();let calls=0,readsAfter=0,failed=false;const get=f.args.client.getIssue;
 f.args.client.getIssue=async(...a)=>{if(failed)readsAfter++;return get(...a);};
 f.args.client.updateReconciledIssue=async()=>{calls++;failed=true;throw Object.assign(Error('rate limited'),{status:429});};
 const result=await reconcileMergedIssue(f.args);assert.equal(result.reason,'WRITE_HTTP_REJECTED');assert.equal(calls,1);assert.equal(readsAfter,0);
});
test('a mismatching or unavailable readback after write cannot signal completion',async()=>{
 for(const change of [f=>{f.issue.body+=' concurrent edit';},f=>{f.issue.state_reason='not_planned';},f=>{f.args.client.getIssue=async()=>{throw Error('read unavailable');};}]){
  const f=fixture(),write=f.args.client.updateReconciledIssue;f.args.client.updateReconciledIssue=async(...a)=>{await write(...a);change(f);throw Error('response lost');};
  assert.equal((await reconcileMergedIssue(f.args)).decision,'write-unconfirmed');assert.equal(f.writes.length,1);
 }
});
test('partial write can recover the exact body while preserving open state',async()=>{
 const f=fixture(true),write=f.args.client.updateReconciledIssue;f.args.client.updateReconciledIssue=async(...a)=>{await write(...a);throw Object.assign(Error('server error'),{status:502});};
 const result=await reconcileMergedIssue(f.args);assert.equal(result.decision,'checklist-updated');assert.equal(result.recoveredByReadback,true);assert.equal(f.issue.state,'open');assert.equal(f.writes.length,1);
});

test('runner restart re-emits the completed issue without PATCH even after main advances',async()=>{
 const f=fixture();assert.equal((await reconcileMergedIssue(f.args)).decision,'closed');
 f.args.client.getBranch=async()=>({commit:{sha:head}});
 const result=await reconcileMergedIssue(f.args);
 assert.equal(result.decision,'project-resync');assert.equal(result.issue,5);assert.equal(result.reason,'ALREADY_COMPLETED');assert.equal(f.writes.length,1);
});
test('dry run never emits a mutation or a live recovery signal',async()=>{
 const f=fixture();f.issue.state='closed';f.issue.state_reason='completed';f.args.apply=false;
 assert.equal((await reconcileMergedIssue(f.args)).decision,'planned-project-resync');assert.equal(f.writes.length,0);
});
test('not-planned, partial, unmarked or unauthorized closure cannot trigger recovery',async()=>{
 for(const change of [f=>f.issue.state_reason='not_planned',f=>{f.record.scope='partial';f.record.closeIssue=false;},f=>f.issue.body='no marker',f=>f.pr.merged_by.id=99,f=>f.record.criteria=['C1','C1'],f=>f.record.issueBodySha256='invalid']){
  const f=fixture();f.issue.state='closed';f.issue.state_reason='completed';change(f);
  const result=await reconcileMergedIssue(f.args);assert.ok(['blocked','skipped'].includes(result.decision));assert.equal(f.writes.length,0);
 }
});
test('reopened issue with an advanced main cannot be closed by historical delivery',async()=>{
 const f=fixture();await reconcileMergedIssue(f.args);
 f.issue.state='open';f.args.client.getBranch=async()=>({commit:{sha:head}});
 assert.equal((await reconcileMergedIssue(f.args)).reason,'MAIN_ADVANCED');assert.equal(f.writes.length,1);
});

function jobFixture(){
 const f=fixture();
 f.run.run_attempt=1;f.run.updated_at=now;
 f.args.policy.requiredCiJobs=[{name:'qualification / Linux',steps:['SQLite','Host Drift']},{name:'qualification / Windows',steps:['SQLite','Host Drift']}];
 const jobs=f.args.policy.requiredCiJobs.map((spec,i)=>({id:i+100,name:spec.name,run_id:7,run_attempt:1,status:'completed',conclusion:'success',steps:spec.steps.map(name=>({name,status:'completed',conclusion:'success'}))}));
 f.args.client.getWorkflowAttemptJobs=async(repo,id,attempt)=>{assert.equal(repo,repository);assert.equal(id,7);assert.equal(attempt,1);return {total_count:jobs.length,jobs};};
 return {...f,jobs};
}
test('explicit required CI jobs allow only complete successful attempt evidence',async()=>{
 const f=jobFixture();assert.equal((await reconcileMergedIssue(f.args)).decision,'closed');assert.equal(f.writes.length,1);
});
test('successful workflow with skipped or ambiguous qualification never writes',async()=>{
 for(const change of [
  f=>f.jobs[0].conclusion='skipped',
  f=>f.jobs[1].steps[0].conclusion='skipped',
  f=>f.jobs[0].steps.pop(),
  f=>f.jobs.pop(),
  f=>f.jobs.push({...f.jobs[0],id:777}),
  f=>f.jobs[0].run_attempt=2,
  f=>f.jobs[0].run_id=8,
  f=>f.jobs[0].steps.push({...f.jobs[0].steps[0]}),
  f=>f.args.client.getWorkflowAttemptJobs=async()=>({total_count:101,jobs:f.jobs}),
  f=>delete f.args.client.getWorkflowAttemptJobs,
  f=>f.args.policy.requiredCiJobs=[],
  f=>f.jobs[0].status='in_progress'
 ]){const f=jobFixture();change(f);assert.equal((await reconcileMergedIssue(f.args)).decision,'blocked');assert.equal(f.writes.length,0);}
});
test('qualification changed between initial proof and final write blocks',async()=>{
 const f=jobFixture(),read=f.args.client.getWorkflowAttemptJobs;
 let calls=0;
 f.args.client.getWorkflowAttemptJobs=async(...args)=>{if(++calls===2)f.jobs[1].steps[0].conclusion='failure';return read(...args);};
 assert.equal((await reconcileMergedIssue(f.args)).reason,'REQUIRED_CI_JOBS_CHANGED');assert.equal(f.writes.length,0);
});
test('already completed recovery also requires real qualification jobs',async()=>{
 const f=jobFixture();f.issue.state='closed';f.issue.state_reason='completed';f.jobs[0].conclusion='skipped';
 assert.equal((await reconcileMergedIssue(f.args)).reason,'REQUIRED_CI_JOBS_UNVERIFIED');assert.equal(f.writes.length,0);
});
