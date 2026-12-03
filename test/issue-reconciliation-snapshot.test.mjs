import test from 'node:test';
import assert from 'node:assert/strict';
import {buildReconciliationSnapshot} from '../src/issue-reconciliation-snapshot.mjs';
function fixture(){return {repository:'org/repo',runId:123,runAttempt:1,workflowRevision:'a'.repeat(40),runtimeRevision:'b'.repeat(40),startedAt:'2026-12-03T10:00:00Z',finishedAt:'2026-12-03T10:01:00Z',scan:{issueCount:23,pullCount:37,incomplete:false,findings:[{number:3,pendingTasks:10,body:'private text',prs:[{number:21,relationship:'text-reference',title:'private title'}]}]},enrichment:{incomplete:false,rows:[{issue:3,decision:'blocked',reasons:['APPLY_DISABLED'],revision:'c'.repeat(40),stable:true,facts:[{id:21,merged:true,defaultBranch:true,exactRevision:false}],unavailable:[]}]}}}
test('snapshot is versioned and exposes only allowlisted evidence fields',()=>{
 const s=buildReconciliationSnapshot(fixture());assert.equal(s.schemaVersion,1);assert.equal(s.applyEnabled,false);assert.equal(s.scan.candidateCount,1);assert.equal(s.enrichment.rows[0].decision,'blocked');assert.doesNotMatch(JSON.stringify(s),/private text|private title/);
});
test('unknown decisions, reasons and scope are rejected',()=>{
 for(const mutate of [f=>f.repository='invalid',f=>f.enrichment.rows[0].decision='close',f=>f.enrichment.rows[0].reasons=['untrusted text'],f=>f.enrichment.rows[0].issue=99]){
 const f=fixture();mutate(f);assert.throws(()=>buildReconciliationSnapshot(f));
 }
});
test('candidate truncation is explicit and bounded',()=>{
 const f=fixture();f.scan.findings=Array.from({length:101},(_,i)=>({number:i+1,pendingTasks:0,prs:[]}));const s=buildReconciliationSnapshot(f);assert.equal(s.scan.candidateCount,101);assert.equal(s.candidates.length,100);assert.equal(s.scan.incomplete,true);
});
test('run and revision metadata must be present',()=>{const f=fixture();f.runId=0;assert.throws(()=>buildReconciliationSnapshot(f));});
