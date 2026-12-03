const sha=/^[a-f0-9]{40}$/;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const count=n=>Number.isSafeInteger(n)&&n>=0;
const allowedReasons=new Set(['ACCEPTANCE_AUTHORITY_NOT_VERIFIED','CI_AND_DEPLOYMENT_PROOFS_NOT_COLLECTED','APPLY_DISABLED','EVIDENCE_INCOMPLETE','ISSUE_NO_LONGER_OPEN','NO_UNCHECKED_TASKS_NOT_ACCEPTANCE','ADVISORY_LINKS_ONLY','PR_REFERENCE_LIMIT','EVIDENCE_READ_FAILED']);
export function buildReconciliationSnapshot({repository,runId,runAttempt,workflowRevision,runtimeRevision,startedAt,finishedAt,scan,enrichment}) {
  if (typeof repository!=='string'||!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)||
    !positive(runId)||!positive(runAttempt)||!sha.test(workflowRevision??'')||!sha.test(runtimeRevision??'')||
    !Number.isFinite(Date.parse(startedAt))||!Number.isFinite(Date.parse(finishedAt))||Date.parse(finishedAt)<Date.parse(startedAt)||
    !count(scan?.issueCount)||!count(scan?.pullCount)||!Array.isArray(scan?.findings)||!Array.isArray(enrichment?.rows)) throw Error('Invalid reconciliation snapshot metadata');
  const candidates=scan.findings.slice(0,100).map(row=>{
    if(!positive(row.number)||!count(row.pendingTasks)||!Array.isArray(row.prs))throw Error('Invalid candidate');
    const prs=row.prs.slice(0,50).map(pr=>{
      if(!positive(pr.number)||!['text-reference','closing-reference'].includes(pr.relationship))throw Error('Invalid PR evidence');
      return {number:pr.number,relationship:pr.relationship};
    });
    return {issue:row.number,uncheckedTasks:row.pendingTasks,prs,prsTruncated:row.prs.length>prs.length};
  });
  const issueNumbers=new Set(candidates.map(c=>c.issue));
  if(issueNumbers.size!==candidates.length)throw Error('Duplicate candidate');
  const evidence=enrichment.rows.slice(0,5).map(row=>{
    const reasons=row.reasons??[row.reason];
    if(!issueNumbers.has(row.issue)||row.decision!=='blocked'||!Array.isArray(reasons)||!reasons.length||!reasons.every(x=>allowedReasons.has(x))||!Array.isArray(row.facts))throw Error('Invalid enrichment');
    const facts=row.facts.slice(0,50).map(f=>{
      if(!positive(f.id)||![f.merged,f.defaultBranch,f.exactRevision].every(x=>typeof x==='boolean'))throw Error('Invalid evidence fact');
      return {pr:f.id,merged:f.merged,defaultBranch:f.defaultBranch,exactRevision:f.exactRevision};
    });
    const unavailable=row.unavailable??[];
    if(!Array.isArray(unavailable)||unavailable.length>50||!unavailable.every(positive))throw Error('Invalid unavailable references');
    return {issue:row.issue,decision:'blocked',reasons:[...new Set(reasons)],revision:sha.test(row.revision??'')?row.revision:null,stable:row.stable===true,facts,unavailable};
  });
  if(new Set(evidence.map(e=>e.issue)).size!==evidence.length)throw Error('Duplicate enrichment');
  return {schemaVersion:1,repository,runId,runAttempt,workflowRevision,runtimeRevision,startedAt,finishedAt,
    mode:'read-only',applyEnabled:false,scan:{issues:scan.issueCount,mergedPullRequests:scan.pullCount,candidateCount:scan.findings.length,incomplete:scan.incomplete===true||scan.findings.length>candidates.length||candidates.some(c=>c.prsTruncated)},candidates,
    enrichment:{incomplete:enrichment.incomplete===true||enrichment.rows.length>evidence.length,rows:evidence}};
}
