import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectIssueEvidence } from '../src/issue-reconciliation.mjs';
const repository='org/repo';
test('uses only queries, paginates open issues, and returns advisory evidence', async()=>{
  const calls=[];
  const result=await collectIssueEvidence(async(q,v)=>{
    calls.push([q,v]);
    assert.match(q,/^query /);
    if(q.includes('OpenIssueEvidence')) return {repository:{issues:{nodes:[{number:v.after?2:1,state:'OPEN',body:'- [ ] validation'}],pageInfo:{hasNextPage:!v.after,endCursor:'next'}}}};
    return {repository:{defaultBranchRef:{name:'main'},pullRequests:{nodes:[{number:9,state:'MERGED',baseRefName:'main',body:'Ref #2',closingIssuesReferences:{nodes:[],pageInfo:{hasNextPage:false}}}],pageInfo:{hasNextPage:false}}}};
  },repository);
  assert.equal(calls.length,3);
  assert.equal(result.issueCount,2);
  assert.equal(result.pullCount,1);
  assert.equal(result.incomplete,false);
  assert.deepEqual(result.findings,[{number:2,pendingTasks:1,prs:[{number:9,relationship:'text-reference'}]}]);
});
test('truncated references are explicitly incomplete',async()=>{
 const result=await collectIssueEvidence(async()=>({repository:{defaultBranchRef:{name:'main'},pullRequests:{nodes:[{number:1,state:'MERGED',baseRefName:'main',closingIssuesReferences:{nodes:[],pageInfo:{hasNextPage:true}}}],pageInfo:{hasNextPage:false}}}}),repository,[]);
 assert.equal(result.incomplete,true);
});
test('fails closed when pagination does not advance',async()=>{
 await assert.rejects(collectIssueEvidence(async()=>({repository:{issues:{nodes:[],pageInfo:{hasNextPage:true,endCursor:null}}}}),repository),/pagination/);
});
