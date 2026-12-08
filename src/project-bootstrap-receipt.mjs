/** Pure receipt decision contract; trusted adapter and producer not yet integrated. */
function verifyBootstrapReceipt({policy,context,evidence,nowSeconds}={}){
  const reject=reason=>({proof:null,reason});
  const sha=x=>typeof x==="string"&&/^[a-f0-9]{40}$/.test(x);
  const digest=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
  const id=x=>typeof x==="string"&&x.length>0&&x.length<=200;
  const numeric=x=>Number.isSafeInteger(x)&&x>0;
  const instant=x=>typeof x==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(x)?Date.parse(x)/1000:NaN;
  if(!numeric(nowSeconds)||!policy||!context||!evidence)return reject("missing-context");
  const {repositoryId,repositoryNodeId,projectId,configDigest}=context;
  const kind=policy.receiptKind??'bootstrap';
  if(!['bootstrap','read-only-observation'].includes(kind))return reject('invalid-policy');
  const expectedVersion=kind==='bootstrap'?1:2;
  if(!numeric(repositoryId)||!id(repositoryNodeId)||!id(projectId)||!digest(configDigest))return reject("invalid-context");
  if(!id(policy.defaultBranch)||!id(policy.workflowPath)||!policy.workflowPath.startsWith(".github/workflows/")||!sha(policy.workflowBlobSha)||!sha(policy.runtimeSha)||!id(policy.jobName)||!numeric(policy.maxAgeSeconds)||policy.maxAgeSeconds>30*86400)return reject("invalid-policy");
  // Only a trusted read-only adapter can supply these observations. No flag
  // is a substitute for provider authentication or a complete provider query.
  if(evidence.providerVerified!==true||evidence.latestProducerRunVerified!==true||evidence.jobsComplete!==true||evidence.artifactsComplete!==true||evidence.workflowBlobSha!==policy.workflowBlobSha||evidence.runtimeSha!==policy.runtimeSha)return reject("incomplete-provider-evidence");
  const {run,jobs,artifacts,receipt,archiveDigest,archiveEntries}=evidence;
  if(!run||!numeric(run.id)||!numeric(run.run_attempt)||run.repository?.id!==repositoryId||run.head_repository?.id!==repositoryId||run.head_branch!==policy.defaultBranch||![policy.workflowPath,`${policy.workflowPath}@${policy.defaultBranch}`,`${policy.workflowPath}@refs/heads/${policy.defaultBranch}`].includes(run.path)||run.event!=="workflow_dispatch"||!sha(run.head_sha)||run.status!=="completed"||run.conclusion!=="success")return reject("untrusted-or-incomplete-run");
  const started=instant(run.run_started_at),finished=instant(run.updated_at);
  if(!Number.isFinite(started)||!Number.isFinite(finished)||started>finished||finished>nowSeconds||nowSeconds-finished>policy.maxAgeSeconds)return reject("stale-or-invalid-run-time");
  // Dedicated producer: one job, exact attempt, success. An arbitrary
  // multi-job caller's run cannot establish which job produced an artifact.
  if(!Array.isArray(jobs)||jobs.length!==1)return reject("ambiguous-producer-job");
  const job=jobs[0];
  if(job?.name!==policy.jobName||job.run_id!==run.id||job.run_attempt!==run.run_attempt||job.status!=="completed"||job.conclusion!=="success")return reject("producer-job-not-successful");
  if(!Array.isArray(artifacts)||artifacts.length!==1)return reject("ambiguous-artifact");
  const a=artifacts[0],expectedName=`appfactory-bootstrap-proof-${run.run_attempt}`;
  if(!numeric(a?.id)||a.name!==expectedName||a.expired!==false||a.workflow_run?.id!==run.id||a.workflow_run?.repository_id!==repositoryId||a.workflow_run?.head_repository_id!==repositoryId||a.workflow_run?.head_sha!==run.head_sha||a.workflow_run?.head_branch!==policy.defaultBranch)return reject("artifact-identity-mismatch");
  const created=instant(a.created_at),expires=instant(a.expires_at);
  if(!Number.isFinite(created)||!Number.isFinite(expires)||created<started||created>finished||expires<=nowSeconds)return reject("artifact-expired-or-invalid-time");
  if(!digest(archiveDigest)||a.digest!==`sha256:${archiveDigest}`||!Array.isArray(archiveEntries)||archiveEntries.length!==1||archiveEntries[0]!=="bootstrap-receipt.json")return reject("artifact-integrity-mismatch");
  if(!receipt||receipt.version!==expectedVersion||receipt.repositoryId!==repositoryId||receipt.repositoryNodeId!==repositoryNodeId||receipt.projectId!==projectId||receipt.configDigest!==configDigest||receipt.runtimeSha!==policy.runtimeSha||receipt.workflowBlobSha!==policy.workflowBlobSha||receipt.runId!==run.id||receipt.runAttempt!==run.run_attempt||receipt.headSha!==run.head_sha)return reject("receipt-binding-mismatch");
  if(!Number.isSafeInteger(receipt.openIssuesExpected)||receipt.openIssuesExpected<0)return reject("incomplete-backlog");
  if(kind==='bootstrap'){
    const phases=receipt.phases;
    if(receipt.kind!==undefined||!phases||phases.repositoryLinked!==true||phases.schemaReconciled!==true||phases.backlogImported!==true||phases.boardEnsured!==true||phases.finalReadback!==true)return reject("bootstrap-not-complete");
    if(receipt.openIssuesImported!==receipt.openIssuesExpected)return reject("incomplete-backlog");
  }else{
    const c=receipt.checks;
    if(receipt.kind!==kind||receipt.phases!==undefined||receipt.openIssuesImported!==undefined||!c||c.repositoryLinked!==true||c.schemaObserved!==true||c.backlogPresent!==true||c.boardObserved!==true||c.statusesValid!==true||c.finalReadback!==true)return reject("observation-not-complete");
    if(receipt.openIssuesObserved!==receipt.openIssuesExpected)return reject("incomplete-backlog");
  }
  return {proof:{verified:true,complete:true,projectId,repositoryId:repositoryNodeId,configDigest},reason:"verified-bootstrap-receipt",provenance:{runId:run.id,runAttempt:run.run_attempt,artifactId:a.id,archiveDigest,finishedAt:run.updated_at}};
}
export {verifyBootstrapReceipt};
