import test from 'node:test';
import {collectBootstrapProof} from '../src/project-bootstrap-provider.mjs';
import {verifyBootstrapReceipt} from '../src/project-bootstrap-receipt.mjs';
function fixture(){
 const nowSeconds=Date.parse("2026-12-08T10:00:00Z")/1000;
 const policy={defaultBranch:"main",workflowPath:".github/workflows/bootstrap-proof.yml",configPath:".github/project-config.json",workflowBlobSha:"a".repeat(40),runtimeSha:"b".repeat(40),jobName:"bootstrap",maxAgeSeconds:604800};
 const context={repositoryId:123,repositoryNodeId:"R_node",projectId:"P_node",configDigest:"c".repeat(64)};
 const run={id:1000,run_attempt:1,run_number:5,workflow_id:10,repository:{id:123},head_repository:{id:123},head_branch:"main",path:policy.workflowPath+"@main",event:"workflow_dispatch",head_sha:"d".repeat(40),status:"completed",conclusion:"success",run_started_at:"2026-12-08T09:00:00Z",updated_at:"2026-12-08T09:10:00Z"};
 const artifact={id:2000,size_in_bytes:400,name:"appfactory-bootstrap-proof-1",expired:false,digest:"sha256:"+"e".repeat(64),created_at:"2026-12-08T09:09:00Z",expires_at:"2026-12-15T09:09:00Z",workflow_run:{id:1000,repository_id:123,head_repository_id:123,head_sha:run.head_sha,head_branch:"main"}};
 const receipt={version:1,...context,runtimeSha:policy.runtimeSha,workflowBlobSha:policy.workflowBlobSha,runId:1000,runAttempt:1,headSha:run.head_sha,phases:{repositoryLinked:true,schemaReconciled:true,backlogImported:true,boardEnsured:true,finalReadback:true},openIssuesExpected:2,openIssuesImported:2};
 const state={run,rows:[run],artifact,jobs:[{id:3000,name:"bootstrap",run_id:1000,run_attempt:1,status:"completed",conclusion:"success"}],config:context.configDigest,historicalConfig:context.configDigest,branchSha:"f".repeat(40),receipt,runReads:0,branchReads:0};
 const reader={
  repository:async()=>({id:123,node_id:"R_node",default_branch:"main"}),
  branch:async()=>({commit:{sha:state.branchSha}}),
  file:async(path,sha)=>path===policy.workflowPath?{blobSha:policy.workflowBlobSha}:{digest:sha===run.head_sha?state.historicalConfig:state.config},
  workflow:async()=>({id:10,path:policy.workflowPath,state:"active"}),
  runs:async()=>({total_count:state.rows.length,workflow_runs:state.rows}),
  run:async()=>state.run,
  jobs:async()=>({total_count:state.jobs.length,jobs:state.jobs}),
  artifacts:async()=>({total_count:1,artifacts:[state.artifact]}),
  receiptArchive:async()=>({receipt:state.receipt,digest:"e".repeat(64),entries:["bootstrap-receipt.json"]})
 };
 return {policy,context,nowSeconds,state,reader};
}
async function checks(verify){
 const eq=(x,y)=>{if(x!==y)throw Error(`expected ${y}, got ${x}`);};
 let f=fixture();eq((await collectBootstrapProof({...f,verify})).reason,"verified-bootstrap-receipt");
 const mutations=[
  [f=>f.state.run.conclusion="failure","latest-producer-not-successful"],
  [f=>f.state.rows.push({...f.state.run,id:1001,run_number:6,status:"queued",conclusion:null}),"latest-producer-not-successful"],
  [f=>f.reader.runs=async()=>({total_count:2,workflow_runs:[f.state.run]}),"provider-evidence-unavailable"],
  [f=>f.state.rows.push({...f.state.run,id:1001,run_number:4,status:"in_progress"}),"provider-evidence-unavailable"],
  [f=>f.state.config="1".repeat(64),"current-config-or-workflow-changed"],
  [f=>f.state.historicalConfig="1".repeat(64),"historical-config-or-workflow-changed"],
  [f=>f.reader.repository=async()=>({id:999}),"repository-mismatch"],
  [f=>f.reader.workflow=async()=>({id:10,path:f.policy.workflowPath,state:"disabled_manually"}),"producer-unavailable"],
  [f=>f.state.artifact.size_in_bytes=65537,"invalid-artifact-metadata"],
  [f=>f.reader.artifacts=async()=>({total_count:0,artifacts:[]}),"ambiguous-artifact"],
  [f=>f.reader.receiptArchive=async()=>{throw Error("bad zip");},"provider-evidence-unavailable"],
  [f=>f.reader.branch=async()=>({commit:{sha:(++f.state.branchReads===1?"f":"1").repeat(40)}}),"branch-changed-during-read"],
  [f=>f.reader.run=async()=>({...f.state.run,run_attempt:++f.state.runReads}),"producer-changed-during-read"],
  [f=>f.reader.jobs=async()=>({total_count:2,jobs:f.state.jobs}),"provider-evidence-unavailable"]
 ];
 for(const [mutate,reason] of mutations){f=fixture();mutate(f);const x=await collectBootstrapProof({...f,verify});eq(x.reason,reason);eq(x.proof,null);}
 return {nominal:1,negative:mutations.length};
}
test('provider collection and race rejection with actual receipt verifier',()=>checks(verifyBootstrapReceipt));

test('immutable reads deduplicate only matching revisions; mutable evidence is reread',async()=>{
  for(const sameRevision of [true,false]){
    const f=fixture(),counts={file:0,run:0,runs:0,branch:0};
    if(sameRevision)f.state.branchSha=f.state.run.head_sha;
    for(const name of Object.keys(counts)){
      const read=f.reader[name];
      f.reader[name]=async(...args)=>{counts[name]++;return read(...args);};
    }
    const result=await collectBootstrapProof(f);
    if(!result.proof)throw Error(result.reason);
    if(counts.file!==(sameRevision?2:4)||counts.run!==2||counts.runs!==2||counts.branch!==2)throw Error(JSON.stringify(counts));
  }
});
test('old reruns and oversized history are refused',async()=>{
  for(const mode of ['old-active','old-completed-later','too-many','old-attempt-changed']){
    const f=fixture();
    const old={...f.state.run,id:999,run_number:1,created_at:'2026-01-01T00:00:00Z',run_attempt:2};
    let calls=0;
    f.reader.runs=async(...args)=>{
      if(args.length!==2)throw Error('freshness filter must not hide old runs');
      calls++;
      if(mode==='too-many')return {total_count:101,workflow_runs:[f.state.run]};
      if(mode==='old-active')old.status='in_progress';
      if(mode==='old-completed-later'||(mode==='old-attempt-changed'&&calls===2))old.updated_at='2026-12-08T09:30:00Z';
      return {total_count:2,workflow_runs:[f.state.run,old]};
    };
    const result=await collectBootstrapProof(f);
    if(result.proof)throw Error('unexpected accepted '+mode);
  }
});
