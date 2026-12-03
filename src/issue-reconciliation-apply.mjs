import {createHash} from 'node:crypto';
import {issueBodyDigest} from './issue-acceptance.mjs';
import {readIssueEvidence} from './issue-evidence-reader.mjs';
import {planChecklistReconciliation} from './issue-checklist-reconciliation.mjs';
import {authorizeChecklistPlan,reconciliationApprovalDigest} from './issue-reconciliation-authorization.mjs';

const sha=/^[a-f0-9]{40}$/;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const blocked=reason=>({decision:'blocked',reason});
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const path='.appfactory/issue-reconciliation.json';
const kinds=['implementation','ci','deployment','acceptance'];

function parseRecord(file) {
  if(file?.type!=='file'||file.path!==path||file.encoding!=='base64'||typeof file.content!=='string'||file.content.length>100000||!positive(file.size)||file.size>65536)throw Error('RECORD_INVALID');
  const bytes=Buffer.from(file.content,'base64');
  if(bytes.length!==file.size)throw Error('RECORD_INVALID');
  const record=JSON.parse(bytes.toString('utf8'));
  return {record,recordDigest:digest(bytes)};
}

// No caller-provided trusted observations. Only the fixed record path on the
// exact same-repository approval PR head and independently queried GitHub facts.
export async function reconcileApprovedIssue({client,repository,approvalPr,policy,apply=false}){
  if(policy?.repository!==repository||!Array.isArray(policy.reviewerIds)||!policy.reviewerIds.length||
     !policy.reviewerIds.every(positive)||new Set(policy.reviewerIds).size!==policy.reviewerIds.length||
     typeof policy.ciWorkflow!=='string'||!/^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/.test(policy.ciWorkflow)||
     typeof policy.deploymentEnvironment!=='string'||!policy.deploymentEnvironment||
     !positive(approvalPr)||typeof apply!=='boolean')return blocked('POLICY_INVALID');
  let writeStarted=false;
  try{
    const [meta,pr]=await Promise.all([client.getRepository(repository),client.getPullRequest(repository,approvalPr)]);
    if(meta?.full_name!==repository||!meta.default_branch||pr?.number!==approvalPr||pr.state!=='open'||pr.draft!==false||
       pr.base?.ref!==meta.default_branch||pr.base?.repo?.full_name!==repository||pr.head?.repo?.full_name!==repository||!sha.test(pr.head?.sha??''))return blocked('APPROVAL_PR_INVALID');
    const {record,recordDigest}=parseRecord(await client.getReconciliationRecord(repository,pr.head.sha));
    if(record?.version!==1||record.repository!==repository||!positive(record.issue)||!sha.test(record.revision??'')||
       typeof record.closeIssue!=='boolean'||!['partial','full'].includes(record.scope)||(record.closeIssue&&record.scope!=='full')||
       !Array.isArray(record.criteria)||record.criteria.length<1||record.criteria.length>50)return blocked('RECORD_INVALID');
    const refs=record.proofRefs;
    if(!refs||!positive(refs.pullRequest)||!positive(refs.workflowRun)||!positive(refs.deployment)||record.criteria.some(c=>!Array.isArray(c?.evidence)||c.evidence.length!==4||!kinds.every(k=>c.evidence.includes(k))))return blocked('PROOF_REFERENCES_INVALID');
    const issue=await client.getIssue(repository,record.issue);
    if(issue?.number!==record.issue||issue.pull_request||issue.state!=='open'||typeof issue.body!=='string'||Buffer.byteLength(issue.body,'utf8')>65536)return blocked('ISSUE_NOT_OPEN');
    const evidence=await readIssueEvidence(client,repository,record.issue,{pullRequests:[refs.pullRequest],workflowRuns:[refs.workflowRun],deployments:[refs.deployment]});
    const merged=evidence.facts.find(f=>f.kind==='implementation'),ci=evidence.facts.find(f=>f.kind==='ci'),deployment=evidence.facts.find(f=>f.kind==='deployment');
    if(!evidence.complete||evidence.revision!==record.revision||evidence.issue.bodySha256!==issueBodyDigest(issue.body)||evidence.issue.updatedAt!==issue.updated_at||
       !merged?.merged||!merged.defaultBranch||!merged.exactRevision||
       !ci?.completed||ci.conclusion!=='success'||!ci.exactRevision||ci.event!=='push'||ci.path!==policy.ciWorkflow||
       !deployment?.exactRevision||deployment.state!=='success'||deployment.environment!==policy.deploymentEnvironment)return blocked('DELIVERY_PROOFS_UNVERIFIED');
    const ids=record.criteria.map(c=>c.id);
    // This is a provisional planning observation, not authorization. The
    // independent exact-digest human review below is the acceptance proof.
    // No operation is permitted until that review is fetched and verified.
    const observation={repository,complete:true,issue:{number:issue.number,state:'OPEN',body:issue.body,updatedAt:issue.updated_at},defaultBranchRevision:evidence.revision,recordDigest,
      review:{authorized:true,recordDigest,revision:record.revision,criterionIds:ids},
      proofs:kinds.map(kind=>({id:kind,kind,verified:true,result:'success',repository,issue:record.issue,revision:record.revision,criterionIds:ids}))};
    const plan=planChecklistReconciliation(record,observation);
    if(!['eligible-for-review','no-change'].includes(plan.decision))return blocked('CHECKLIST_PLAN_BLOCKED');
    if(record.closeIssue&&/\[ \]/.test(plan.proposedBody))return blocked('UNCHECKED_TASKS_REMAIN');
    const approvalDigest=reconciliationApprovalDigest(record,observation,plan,approvalPr,pr.head.sha);
    if(!apply)return {decision:'ready-for-approval',issue:record.issue,approvalDigest,changes:plan.changes,close:record.closeIssue};
    if(plan.decision==='no-change'&&!record.closeIssue)return {decision:'no-change',issue:record.issue};
    const authority=await authorizeChecklistPlan({client,record,observation,policy,approvalPr});
    if(authority.decision!=='authorized-plan-only'||authority.approvalDigest!==approvalDigest||authority.approvalHead!==pr.head.sha||authority.proposedBodySha256!==plan.proposedBodySha256)return blocked(authority.reason??'APPROVAL_UNVERIFIED');
    // A final read narrows but cannot eliminate the REST concurrent-edit race.
    const current=await client.getIssue(repository,record.issue);
    if(current?.state!=='open'||current.number!==record.issue||current.updated_at!==plan.expectedUpdatedAt||issueBodyDigest(current.body)!==plan.expectedBodySha256)return blocked('STALE_ISSUE');
    writeStarted=true;
    await client.updateReconciledIssue(repository,record.issue,{body:plan.proposedBody,close:record.closeIssue});
    const after=await client.getIssue(repository,record.issue);
    if(after?.number!==record.issue||issueBodyDigest(after.body)!==plan.proposedBodySha256||after.state!==(record.closeIssue?'closed':'open'))return {decision:'write-unconfirmed',issue:record.issue,reason:'POST_WRITE_VERIFICATION_FAILED'};
    return {decision:record.closeIssue?'closed':'checklist-updated',issue:record.issue,revision:record.revision,approvalPr,reviewId:authority.reviewId,changes:plan.changes};
  }catch{
    return writeStarted?{decision:'write-unconfirmed',reason:'WRITE_OR_READBACK_FAILED'}:blocked('EVIDENCE_OR_AUTHORITY_UNAVAILABLE');
  }
}
