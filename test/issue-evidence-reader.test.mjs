import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readIssueEvidence} from '../src/issue-evidence-reader.mjs';
const repository='org/repo',sha='a'.repeat(40),old='b'.repeat(40);
const issue={number:5,state:'open',body:'- [ ] Ship',updated_at:'2026-12-03T10:00:00Z'};
function client(){
 return {
  getRepository:async()=>({full_name:repository,default_branch:'main'}),
  getBranch:async()=>({name:'main',commit:{sha}}),
  getIssue:async()=>({...issue}),
  getPullRequest:async(_,number)=>({number,merged:true,base:{repo:{full_name:repository},ref:'main'},merge_commit_sha:old}),
  getWorkflowRun:async(_,id)=>({id,repository:{full_name:repository},head_repository:{full_name:repository},path:'.github/workflows/project-automation.yml',event:'workflow_dispatch',head_sha:sha,status:'completed',conclusion:'success'}),
  getDeployment:async(_,id)=>({id,environment:'production',sha}),
  listLatestDeploymentStatuses:async()=>[{id:42,state:'success'}]
 };
}
test('real-source facts do not authorize acceptance even with green statuses',async()=>{
 const x=await readIssueEvidence(client(),repository,5,{pullRequests:[19],workflowRuns:[20],deployments:[30]});
 assert.equal(x.complete,true); assert.equal(x.facts.length,3);
 assert.equal(x.facts[0].exactRevision,false);assert.equal(x.facts[1].exactRevision,true);
 assert.equal(x.facts[2].state,'success');assert.equal(x.decision,'blocked');
 assert.equal(x.acceptanceAuthority,'not-verified');
});
test('foreign run and missing deployment are unavailable',async()=>{
 const c=client();c.getWorkflowRun=async()=>({id:20,repository:{full_name:repository},head_repository:{full_name:'other/repo'}});
 c.listLatestDeploymentStatuses=async()=>[];
 const x=await readIssueEvidence(c,repository,5,{workflowRuns:[20],deployments:[30]});
 assert.equal(x.complete,false);assert.equal(x.unavailable.length,2);assert.equal(x.facts.length,0);
});
test('concurrent change invalidates snapshot',async()=>{
 const c=client();let i=0;c.getIssue=async()=>({...issue,body:i++?'edited':issue.body});
 const x=await readIssueEvidence(c,repository,5);
 assert.equal(x.stable,false);assert.equal(x.complete,false);
});
test('invalid references fail before network reads',async()=>{
 await assert.rejects(readIssueEvidence({},repository,5,{pullRequests:[1,1]}),/Invalid evidence references/);
 await assert.rejects(readIssueEvidence({},repository,5,{workflowRuns:['20']}),/Invalid evidence references/);
});
