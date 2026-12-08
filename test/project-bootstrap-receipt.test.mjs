import test from 'node:test';
import {verifyBootstrapReceipt} from '../src/project-bootstrap-receipt.mjs';
function fixture(){
  const nowSeconds=Date.parse("2026-12-08T10:00:00Z")/1000;
  const policy={defaultBranch:"main",workflowPath:".github/workflows/bootstrap-proof.yml",workflowBlobSha:"a".repeat(40),runtimeSha:"b".repeat(40),jobName:"bootstrap",maxAgeSeconds:7*86400};
  const context={repositoryId:123,repositoryNodeId:"R_node",projectId:"P_node",configDigest:"c".repeat(64)};
  const run={id:1000,run_attempt:1,repository:{id:123},head_repository:{id:123},head_branch:"main",path:policy.workflowPath,event:"workflow_dispatch",head_sha:"d".repeat(40),status:"completed",conclusion:"success",run_started_at:"2026-12-08T09:00:00Z",updated_at:"2026-12-08T09:10:00Z"};
  const archiveDigest="e".repeat(64);
  const evidence={providerVerified:true,latestProducerRunVerified:true,jobsComplete:true,artifactsComplete:true,workflowBlobSha:policy.workflowBlobSha,runtimeSha:policy.runtimeSha,run,jobs:[{name:"bootstrap",run_id:1000,run_attempt:1,status:"completed",conclusion:"success"}],artifacts:[{id:2000,name:"appfactory-bootstrap-proof-1",expired:false,created_at:"2026-12-08T09:09:00Z",expires_at:"2026-12-15T09:09:00Z",digest:`sha256:${archiveDigest}`,workflow_run:{id:1000,repository_id:123,head_repository_id:123,head_sha:run.head_sha,head_branch:"main"}}],archiveDigest,archiveEntries:["bootstrap-receipt.json"],receipt:{version:1,...context,runtimeSha:policy.runtimeSha,workflowBlobSha:policy.workflowBlobSha,runId:1000,runAttempt:1,headSha:run.head_sha,phases:{repositoryLinked:true,schemaReconciled:true,backlogImported:true,boardEnsured:true,finalReadback:true},openIssuesExpected:12,openIssuesImported:12}};
  return {policy,context,evidence,nowSeconds};
}
function checks(){
  const eq=(x,y)=>{if(x!==y)throw Error(`expected ${y}, got ${x}`);};
  let x=fixture();let r=verifyBootstrapReceipt(x);eq(r.reason,"verified-bootstrap-receipt");eq(r.proof.repositoryId,"R_node");eq(r.proof.configDigest,x.context.configDigest);
  x=fixture();x.evidence.receipt.openIssuesExpected=0;x.evidence.receipt.openIssuesImported=0;eq(verifyBootstrapReceipt(x).reason,"verified-bootstrap-receipt");
  const bad=[
    [x=>x.evidence.providerVerified=false,"incomplete-provider-evidence"],
    [x=>x.evidence.latestProducerRunVerified=false,"incomplete-provider-evidence"],
    [x=>x.evidence.jobsComplete=false,"incomplete-provider-evidence"],
    [x=>x.evidence.artifactsComplete=false,"incomplete-provider-evidence"],
    [x=>x.evidence.workflowBlobSha="f".repeat(40),"incomplete-provider-evidence"],
    [x=>x.evidence.runtimeSha="f".repeat(40),"incomplete-provider-evidence"],
    [x=>x.evidence.run.head_repository.id=456,"untrusted-or-incomplete-run"],
    [x=>x.evidence.run.head_branch="other","untrusted-or-incomplete-run"],
    [x=>x.evidence.run.path=".github/workflows/other.yml","untrusted-or-incomplete-run"],
    [x=>x.evidence.run.event="pull_request","untrusted-or-incomplete-run"],
    [x=>x.evidence.run.conclusion="failure","untrusted-or-incomplete-run"],
    [x=>x.evidence.run.status="in_progress","untrusted-or-incomplete-run"],
    [x=>x.nowSeconds+=8*86400,"stale-or-invalid-run-time"],
    [x=>x.evidence.run.updated_at="2026-12-08T11:00:00Z","stale-or-invalid-run-time"],
    [x=>x.evidence.jobs.push({...x.evidence.jobs[0]}),"ambiguous-producer-job"],
    [x=>x.evidence.jobs[0].run_attempt=2,"producer-job-not-successful"],
    [x=>x.evidence.jobs[0].conclusion="skipped","producer-job-not-successful"],
    [x=>x.evidence.artifacts.push({...x.evidence.artifacts[0]}),"ambiguous-artifact"],
    [x=>x.evidence.artifacts[0].workflow_run.id=1001,"artifact-identity-mismatch"],
    [x=>x.evidence.artifacts[0].expired=true,"artifact-identity-mismatch"],
    [x=>x.evidence.artifacts[0].name="appfactory-bootstrap-proof-2","artifact-identity-mismatch"],
    [x=>x.evidence.artifacts[0].expires_at="2026-12-08T09:30:00Z","artifact-expired-or-invalid-time"],
    [x=>x.evidence.artifacts[0].created_at="2026-12-08T08:30:00Z","artifact-expired-or-invalid-time"],
    [x=>x.evidence.archiveDigest="f".repeat(64),"artifact-integrity-mismatch"],
    [x=>x.evidence.archiveEntries.push("other.json"),"artifact-integrity-mismatch"],
    [x=>x.evidence.receipt.runAttempt=2,"receipt-binding-mismatch"],
    [x=>x.evidence.receipt.projectId="other","receipt-binding-mismatch"],
    [x=>x.context.configDigest="f".repeat(64),"receipt-binding-mismatch"],
    [x=>x.evidence.receipt.phases.finalReadback=false,"bootstrap-not-complete"],
    [x=>x.evidence.receipt.openIssuesImported=11,"incomplete-backlog"],
    [x=>x.policy.maxAgeSeconds=31*86400,"invalid-policy"],
    [x=>x.context.repositoryId="123","invalid-context"]
  ];
  for(const [mutate,reason] of bad){const y=fixture();mutate(y);const result=verifyBootstrapReceipt(y);eq(result.reason,reason);eq(result.proof,null);}
  return {nominal:2,rejected:bad.length};
}
test('provider-bound receipt and invalidation cases',()=>checks());
