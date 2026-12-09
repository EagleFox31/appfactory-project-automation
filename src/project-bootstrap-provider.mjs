import {verifyBootstrapReceipt} from './project-bootstrap-receipt.mjs';
async function collectBootstrapProof({reader,policy,context,nowSeconds,verify=verifyBootstrapReceipt}={}){
  const reject=reason=>({proof:null,reason});
  const sha=x=>typeof x==="string"&&/^[a-f0-9]{40}$/.test(x);
  const digest=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
  const positive=x=>Number.isSafeInteger(x)&&x>0;
  try{
    if(!reader||!policy||!context||!positive(nowSeconds)||!positive(context.repositoryId)||!digest(context.configDigest)||!sha(policy.workflowBlobSha)||!sha(policy.runtimeSha)||!positive(policy.maxAgeSeconds)||policy.maxAgeSeconds>30*86400||!/^\.github\/workflows\/[a-zA-Z0-9_.-]+\.ya?ml$/.test(policy.workflowPath??"")||typeof policy.defaultBranch!=="string"||!policy.defaultBranch||typeof policy.configPath!=="string"||!policy.configPath) return reject("invalid-collection-policy");
    const complete=(payload,key,max)=>{
      if(!payload||!Array.isArray(payload[key])||!Number.isSafeInteger(payload.total_count)||payload.total_count!==payload[key].length||payload.total_count>max)throw Error("incomplete-collection");
      const items=payload[key];if(items.some(x=>!positive(x?.id))||new Set(items.map(x=>x.id)).size!==items.length)throw Error("ambiguous-collection");
      return items;
    };
    const repo=await reader.repository();
    if(repo?.id!==context.repositoryId||repo.node_id!==context.repositoryNodeId||repo.default_branch!==policy.defaultBranch)return reject("repository-mismatch");
    const branch=await reader.branch(policy.defaultBranch);
    const currentSha=branch?.commit?.sha;
    if(!sha(currentSha))return reject("branch-unavailable");
    // Memoize only verified immutable file contents within this collection.
    // Never cache mutable run, artifact, workflow state or branch observations.
    const files=new Map();
    const immutableFile=(path,revision)=>{
      const key=JSON.stringify([path,revision]);
      if(!files.has(key))files.set(key,reader.file(path,revision));
      return files.get(key);
    };
    const [currentConfig,currentWorkflow]=await Promise.all([
      immutableFile(policy.configPath,currentSha),immutableFile(policy.workflowPath,currentSha)
    ]);
    if(currentConfig?.digest!==context.configDigest||currentWorkflow?.blobSha!==policy.workflowBlobSha)return reject("current-config-or-workflow-changed");
    const workflow=await reader.workflow(policy.workflowPath);
    if(!positive(workflow?.id)||workflow.path!==policy.workflowPath||workflow.state!=="active")return reject("producer-unavailable");
    // Include all dispatch runs within the bounded inventory, not merely
    // recently created runs: an older run can be retried after a newer run.
    // If more than 100 exist, refuse the fast path rather than hide a retry.
    const newest=async()=>{
      const rows=complete(await reader.runs(workflow.id,policy.defaultBranch),"workflow_runs",100);
      if(!rows.length)throw Error("no-producer-run");
      if(rows.some(r=>r.workflow_id!==workflow.id||r.head_branch!==policy.defaultBranch||r.event!=="workflow_dispatch"||!positive(r.run_number)||!positive(r.run_attempt)||!Number.isFinite(Date.parse(r.updated_at))))throw Error("unexpected-producer-run");
      if(new Set(rows.map(r=>r.run_number)).size!==rows.length)throw Error("ambiguous-producer-order");
      const latest=rows.reduce((a,b)=>a.run_number>b.run_number?a:b);
      if(rows.some(r=>r.id!==latest.id&&(r.status!=="completed"||Date.parse(r.updated_at)>Date.parse(latest.updated_at))))throw Error("concurrent-or-retried-producer");
      return latest;
    };
    const fingerprint=r=>JSON.stringify([r.id,r.run_number,r.workflow_id,r.run_attempt,r.head_sha,r.head_branch,r.path,r.event,r.status,r.conclusion,r.updated_at,r.run_started_at,r.repository?.id,r.head_repository?.id]);
    const latest=await newest();
    if(latest.status!=="completed"||latest.conclusion!=="success")return reject("latest-producer-not-successful");
    const run=await reader.run(latest.id);
    if(fingerprint(run)!==fingerprint(latest)||!sha(run.head_sha))return reject("run-changed");
    const [historicalWorkflow,historicalConfig]=await Promise.all([
      immutableFile(policy.workflowPath,run.head_sha),immutableFile(policy.configPath,run.head_sha)
    ]);
    // Exact approved workflow blob is a reviewed mapping to the pinned runtime.
    if(historicalWorkflow?.blobSha!==policy.workflowBlobSha||historicalConfig?.digest!==context.configDigest)return reject("historical-config-or-workflow-changed");
    const [jobPayload,artifactPayload]=await Promise.all([
      reader.jobs(run.id,run.run_attempt),reader.artifacts(run.id)
    ]);
    const jobs=complete(jobPayload,"jobs",100);
    const artifacts=complete(artifactPayload,"artifacts",100);
    if(artifacts.length!==1)return reject("ambiguous-artifact");
    const artifact=artifacts[0];
    if(artifact.expired!==false||artifact.name!==`appfactory-bootstrap-proof-${run.run_attempt}`||!positive(artifact.size_in_bytes)||artifact.size_in_bytes>65536||!/^sha256:[a-f0-9]{64}$/.test(artifact.digest??""))return reject("invalid-artifact-metadata");
    const archive=await reader.receiptArchive(artifact.id,artifact.digest);
    const result=verify({policy,context,nowSeconds,evidence:{providerVerified:true,latestProducerRunVerified:true,jobsComplete:true,artifactsComplete:true,workflowBlobSha:historicalWorkflow.blobSha,runtimeSha:policy.runtimeSha,run,jobs,artifacts,receipt:archive.receipt,archiveDigest:archive.digest,archiveEntries:archive.entries}});
    if(!result.proof)return result;
    // Refuse stale observations instead of using an old successful receipt.
    const [finalLatest,finalRun,finalBranch]=await Promise.all([
      newest(),reader.run(run.id),reader.branch(policy.defaultBranch)
    ]);
    if(fingerprint(finalLatest)!==fingerprint(run)||fingerprint(finalRun)!==fingerprint(run))return reject("producer-changed-during-read");
    if(finalBranch?.commit?.sha!==currentSha)return reject("branch-changed-during-read");
    return result;
  }catch{return reject("provider-evidence-unavailable");}
}
export {collectBootstrapProof};
