// Opt-in only. A missing or ambiguous receipt NEVER authorizes skipping.
const SHA = /^[a-f0-9]{40}$/;
export function receiptForPr({event, checkout, tree, parents, repository, workflowPath, attempt}) {
  const pr=event.pull_request;
  if(!pr || pr.head.repo?.full_name!==repository || pr.base.repo?.full_name!==repository ||
     ![checkout,tree,pr.head.sha,pr.base.sha].every(v=>SHA.test(v??"")) ||
     parents.length!==2 || parents[0]!==pr.base.sha || parents[1]!==pr.head.sha) return null;
  return {version:1,repository,workflowPath,pr:pr.number,base:pr.base.sha,head:pr.head.sha,
    checkout,tree,attempt:Number(attempt)};
}
export function candidatePr(pr,{repository,branch,after}) {
  return pr?.merged_at && pr.merge_commit_sha===after && pr.base?.ref===branch &&
    pr.base?.repo?.full_name===repository && pr.head?.repo?.full_name===repository &&
    SHA.test(pr.head?.sha??"");
}
export function candidateRun(run,{repository,workflowPath,pr}) {
  return run.event==="pull_request" && run.status==="completed" && run.conclusion==="success" &&
    run.head_sha===pr.head.sha && run.head_repository?.full_name===repository &&
    run.path?.split("@")[0]===workflowPath &&
    Date.parse(run.updated_at)<=Date.parse(pr.merged_at) &&
    run.pull_requests?.some(p=>p.number===pr.number);
}
export function acceptsReceipt({receipt,run,pr,repository,workflowPath,before,tree,checkoutCommit,jobs,summaryJob,proofJob}) {
  if(!receipt || receipt.version!==1 || receipt.repository!==repository || receipt.workflowPath!==workflowPath ||
    receipt.pr!==pr.number || receipt.base!==before || receipt.head!==pr.head.sha ||
    receipt.tree!==tree || receipt.attempt!==run.run_attempt || !SHA.test(receipt.checkout??"")) return false;
  if(checkoutCommit?.sha!==receipt.checkout || checkoutCommit.commit?.tree?.sha!==tree ||
    checkoutCommit.parents?.length!==2 || checkoutCommit.parents[0]?.sha!==before ||
    checkoutCommit.parents[1]?.sha!==pr.head.sha) return false;
  return [summaryJob,proofJob].every(name=>{
    const matches=jobs.filter(j=>j.name===name);
    return matches.length===1 && matches[0].status==="completed" && matches[0].conclusion==="success";
  });
}
