import test from "node:test";
import assert from "node:assert/strict";
import {receiptForPr,candidatePr,candidateRun,acceptsReceipt} from "../src/impact/merge-proof.mjs";
const repository="Trigenys/demo",workflowPath=".github/workflows/ci.yml";
const base="a".repeat(40),head="b".repeat(40),checkout="c".repeat(40),tree="d".repeat(40),after="e".repeat(40);
const pr={number:7,head:{sha:head,repo:{full_name:repository}},base:{sha:base,ref:"main",repo:{full_name:repository}},merged_at:"2026-12-02T10:00:00Z",merge_commit_sha:after};
const run={event:"pull_request",status:"completed",conclusion:"success",head_sha:head,head_repository:{full_name:repository},path:workflowPath,updated_at:"2026-12-02T09:50:00Z",pull_requests:[{number:7}],run_attempt:1};
const receipt=receiptForPr({event:{pull_request:pr},checkout,tree,parents:[base,head],repository,workflowPath,attempt:1});
const job=(name)=>({name,status:"completed",conclusion:"success"});
const args={receipt,run,pr,repository,workflowPath,before:base,tree,checkoutCommit:{sha:checkout,commit:{tree:{sha:tree}},parents:[{sha:base},{sha:head}]},jobs:[job("validate"),job("merge-proof / proof")],summaryJob:"validate",proofJob:"merge-proof / proof"};
test("identical verified merge qualifies",()=>{
 assert.ok(candidatePr(pr,{repository,branch:"main",after}));
 assert.ok(candidateRun(run,{repository,workflowPath,pr}));
 assert.ok(acceptsReceipt(args));
});
test("base advance, mismatched tree, missing summary and old attempt fail closed",()=>{
 assert.equal(acceptsReceipt({...args,before:"f".repeat(40)}),false);
 assert.equal(acceptsReceipt({...args,tree:"f".repeat(40)}),false);
 assert.equal(acceptsReceipt({...args,jobs:[job("merge-proof / proof")]}),false);
 assert.equal(acceptsReceipt({...args,run:{...run,run_attempt:2}}),false);
 assert.equal(acceptsReceipt({...args,checkoutCommit:{...args.checkoutCommit,parents:[{sha:head},{sha:base}]}}),false);
});
test("direct pushes, forks, failed CI and ambiguous association do not qualify",()=>{
 assert.ok(!candidatePr(pr,{repository,branch:"main",after:"f".repeat(40)}));
 assert.equal(receiptForPr({event:{pull_request:{...pr,head:{...pr.head,repo:{full_name:"fork/demo"}}}},checkout,tree,parents:[base,head],repository,workflowPath,attempt:1}),null);
 for(const r of [{...run,conclusion:"failure"},{...run,pull_requests:[]},{...run,event:"push"},{...run,updated_at:"2026-12-02T11:00:00Z"}])assert.ok(!candidateRun(r,{repository,workflowPath,pr}));
});
