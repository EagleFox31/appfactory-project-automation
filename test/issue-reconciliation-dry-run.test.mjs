import {test} from 'node:test';
import assert from 'node:assert/strict';
import {enrichReconciliationCandidates,formatReconciliationDryRun} from '../src/issue-reconciliation-dry-run.mjs';
const repository='org/repo',sha='a'.repeat(40);
const scan={incomplete:false,findings:[{number:3,pendingTasks:0,prs:[{number:21,relationship:'text-reference'}]}]};
function client(){
 return {
  getRepository:async()=>({full_name:repository,default_branch:'main'}),
  getBranch:async()=>({name:'main',commit:{sha}}),
  getIssue:async(_,number)=>({number,state:'open',body:'- [x] shipped',updated_at:'2026-12-03T11:00:00Z'}),
  getPullRequest:async(_,number)=>({number,merged:true,base:{ref:'main',repo:{full_name:repository}},merge_commit_sha:sha})
 };
}
test('successful exact-revision PR remains blocked without acceptance',async()=>{
 const x=await enrichReconciliationCandidates(client(),repository,scan);
 assert.equal(x.incomplete,false);
 assert.equal(x.rows[0].decision,'blocked');
 assert.equal(x.rows[0].facts[0].exactRevision,true);
 assert.ok(x.rows[0].reasons.includes('ADVISORY_LINKS_ONLY'));
 assert.ok(x.rows[0].reasons.includes('NO_UNCHECKED_TASKS_NOT_ACCEPTANCE'));
 assert.match(formatReconciliationDryRun(x),/No issue is authorized/);
});
test('bounded enrichment is explicit',async()=>{
 const x=await enrichReconciliationCandidates(client(),repository,{findings:[...scan.findings,{number:4,pendingTasks:2,prs:[]}]},{limit:1});
 assert.equal(x.rows.length,1);assert.equal(x.incomplete,true);assert.equal(x.limited,true);
});
test('unavailable source and concurrent issue change remain blocked',async()=>{
 const c=client();c.getPullRequest=async()=>{throw Error('403')};
 let x=await enrichReconciliationCandidates(c,repository,scan);
 assert.deepEqual(x.rows[0].unavailable,[21]);assert.equal(x.incomplete,true);
 c.getIssue=async()=>{throw Error('404')};
 x=await enrichReconciliationCandidates(c,repository,scan);
 assert.equal(x.rows[0].reason,'EVIDENCE_READ_FAILED');
});
test('incomplete original scan is visible even with no candidates',async()=>{
 const x=await enrichReconciliationCandidates(client(),repository,{findings:[],incomplete:true});
 assert.equal(x.incomplete,true);
 assert.match(formatReconciliationDryRun(x),/Partial evidence enrichment/);
});
