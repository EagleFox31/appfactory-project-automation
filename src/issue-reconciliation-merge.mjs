import {createHash} from 'node:crypto';
import {validateRequiredCiJobs,verifyRequiredCiJobs} from './issue-reconciliation-ci-jobs.mjs';
import {issueBodyDigest} from './issue-acceptance.mjs';
import {planChecklistReconciliation} from './issue-checklist-reconciliation.mjs';
const sha=/^[a-f0-9]{40}$/;
const id=n=>Number.isSafeInteger(n)&&n>0;
const blocked=reason=>({decision:'blocked',reason});
const skipped=reason=>({decision:'skipped',reason});
const hash=b=>createHash('sha256').update(b).digest('hex');
const kinds=['implementation','ci','acceptance'];
const matchesRun=(run,repository,branch,path,runId)=>run?.id===runId&&run.repository?.full_name===repository&&run.head_repository?.full_name===repository&&run.head_branch===branch&&run.event==='push'&&run.path===path&&run.status==='completed'&&run.conclusion==='success'&&sha.test(run.head_sha??'');

// Scope: explicitly opted-in implementation-only issues. Deployment and
// operational acceptance still use the existing strict approved writer.
export async function reconcileMergedIssue({client,repository,runId,policy,apply=false}){
  if(policy?.repository!==repository||policy.mergeDrivenImplementation!==true||
    !validateRequiredCiJobs(policy.requiredCiJobs)||!Array.isArray(policy.reviewerIds)||!policy.reviewerIds.length||!policy.reviewerIds.every(id)||
    typeof policy.ciWorkflow!=='string'||!/^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/.test(policy.ciWorkflow)||!id(runId))return blocked('POLICY_INVALID');
  let writeStarted=false;
  try{
    const meta=await client.getRepository(repository);
    if(meta?.full_name!==repository||!meta.default_branch)return blocked('REPOSITORY_INVALID');
    const branch=meta.default_branch, run=await client.getWorkflowRun(repository,runId);
    if(!matchesRun(run,repository,branch,policy.ciWorkflow,runId))return skipped('NOT_SUCCESSFUL_MAIN_CI');
    const revision=run.head_sha;
    if(!await verifyRequiredCiJobs({client,repository,run,required:policy.requiredCiJobs}))return blocked('REQUIRED_CI_JOBS_UNVERIFIED');
    // Discover the candidate from the actual immutable commit diff, not an
    // eventually consistent PR association index. The filename is only a
    // locator; the full PR record is independently verified below.
    const commit=await client.getCommit(repository,revision);
    if(commit?.sha!==revision||!Array.isArray(commit.files)||commit.files.length>=300)return blocked('COMMIT_DIFF_INCOMPLETE');
    const records=commit.files.filter(f=>typeof f?.filename==='string'&&/^\.appfactory\/reconciliation\/pr-[1-9]\d*\.json$/.test(f.filename)&&f.status!=='removed');
    if(records.length===0)return skipped('NO_RECONCILIATION_RECORD');
    if(records.length!==1||records[0].status!=='added')return blocked('AMBIGUOUS_OR_REUSED_RECORD');
    const candidate=Number(records[0].filename.match(/pr-(\d+)\.json$/)[1]);
    if(!id(candidate))return blocked('RECORD_SCOPE_INVALID');
    const scopeFailures=p=>[
      ['PR_NUMBER',p?.number===candidate],
      ['MERGED',p?.merged===true],
      ['MERGE_SHA',p?.merge_commit_sha===revision],
      ['BASE_BRANCH',p?.base?.ref===branch],
      ['BASE_REPOSITORY',p?.base?.repo?.full_name===repository],
      ['HEAD_REPOSITORY',p?.head?.repo?.full_name===repository],
      ['HEAD_SHA',sha.test(p?.head?.sha??'')]
    ].filter(([,ok])=>!ok).map(([name])=>name);
    let pr=await client.getPullRequest(repository,candidate);
    const restFailures=scopeFailures(pr);
    // Missing/incorrect REST representation never authorizes a write.
    // A separate authoritative GraphQL response must establish every
    // identity field and maintainer identity independently.
    if(restFailures.length){
      if(typeof client.getPullRequestMergeEvidence!=='function')return {...blocked('MERGE_SCOPE_INVALID'),restFailures};
      try{
        const other=await client.getPullRequestMergeEvidence(repository,candidate);
        const graphqlFailures=scopeFailures(other);
        if(graphqlFailures.length)return {...blocked('MERGE_SCOPE_INVALID'),restFailures,graphqlFailures};
        pr=other;
      }catch{return {...blocked('MERGE_EVIDENCE_UNAVAILABLE'),restFailures};}
    }
    const file=await client.getMergedReconciliationRecord(repository,revision,pr.number);
    if(file===null)return skipped('NO_RECONCILIATION_RECORD');
    if(pr.merged_by?.type!=='User'||!policy.reviewerIds.includes(pr.merged_by.id))return blocked('UNAUTHORIZED_MERGE');
    const path='.appfactory/reconciliation/pr-'+pr.number+'.json';
    if(file?.type!=='file'||file.path!==path||file.encoding!=='base64'||typeof file.content!=='string'||file.content.length>100000||!id(file.size)||file.size>65536)return blocked('RECORD_INVALID');
    const bytes=Buffer.from(file.content,'base64');
    if(bytes.length!==file.size)return blocked('RECORD_INVALID');
    const source=JSON.parse(bytes.toString('utf8'));
    // The record must also exist byte-for-byte on the merged PR head.
    if(!sha.test(pr.head.sha??''))return blocked('PR_HEAD_INVALID');
    const headFile=await client.getMergedReconciliationRecord(repository,pr.head.sha,pr.number);
    if(headFile?.type!=='file'||headFile.path!==path||headFile.encoding!=='base64'||typeof headFile.content!=='string'||headFile.content.length>100000||headFile.size!==file.size||hash(Buffer.from(headFile.content,'base64'))!==hash(bytes))return blocked('RECORD_NOT_ON_PR_HEAD');
    if(source?.version!==1||source.repository!==repository||source.pr!==pr.number||!id(source.issue)||
      source.evidenceMode!=='implementation'||typeof source.closeIssue!=='boolean'||!['partial','full'].includes(source.scope)||
      (source.closeIssue&&source.scope!=='full')||!Array.isArray(source.criteria)||source.criteria.length<1||source.criteria.length>50||
      !source.criteria.every(c=>typeof c==='string'))return blocked('RECORD_INVALID');
    const issue=await client.getIssue(repository,source.issue);
    if(issue?.number!==source.issue||issue.pull_request||typeof issue.body!=='string'||Buffer.byteLength(issue.body,'utf8')>65536)return blocked('ISSUE_INVALID');
    const optedIn=issue.body.split(/\r?\n/).includes('<!-- appfactory-reconciliation: implementation -->');
    if(issue.state==='closed'){
      // Recovery is a Project convergence signal, not proof that this run
      // closed the issue. Trust the current completed state, never replay PATCH.
      // The existing Project sync independently re-reads current issue state.
      if(!source.closeIssue||source.scope!=='full'||issue.state_reason!=='completed'||!optedIn)return skipped('ALREADY_CLOSED');
      if(!/^[a-f0-9]{64}$/.test(source.issueBodySha256??'')||typeof source.issueUpdatedAt!=='string'||!source.issueUpdatedAt||
        !source.criteria.every(c=>/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(c))||new Set(source.criteria).size!==source.criteria.length)return blocked('RECORD_INVALID');
      return apply?{decision:'project-resync',issue:issue.number,pr:pr.number,runId,revision,reason:'ALREADY_COMPLETED'}:{decision:'planned-project-resync',issue:issue.number,pr:pr.number,runId,revision};
    }
    if(issue.state!=='open'||!optedIn)return blocked('ISSUE_NOT_OPTED_IN');
    if((await client.getBranch(repository,branch))?.commit?.sha!==revision)return blocked('MAIN_ADVANCED');
    const record={...source,revision,criteria:source.criteria.map(id=>({id,status:'passed',evidence:kinds}))};
    const recordDigest=hash(bytes);
    // A trusted maintainer's actual merge approves the exact immutable record
    // for implementation-only criteria; this is not deployment evidence.
    const observed={repository,complete:true,issue:{number:issue.number,state:'OPEN',body:issue.body,updatedAt:issue.updated_at},
      defaultBranchRevision:revision,recordDigest,review:{authorized:true,recordDigest,revision,criterionIds:source.criteria},
      proofs:kinds.map(kind=>({id:kind,kind,verified:true,result:'success',repository,issue:issue.number,revision,criterionIds:source.criteria}))};
    const plan=planChecklistReconciliation(record,observed,{implementationOnly:true});
    if(!['eligible-for-review','no-change'].includes(plan.decision))return blocked('CHECKLIST_PLAN_BLOCKED');
    if(source.closeIssue&&/\[ \]/.test(plan.proposedBody))return blocked('UNCHECKED_TASKS_REMAIN');
    if(!apply)return {decision:'planned',issue:source.issue,pr:pr.number,changes:plan.changes,close:source.closeIssue};
    if(plan.decision==='no-change'&&!source.closeIssue)return skipped('NO_CHANGE');
    if((await client.getBranch(repository,branch))?.commit?.sha!==revision)return blocked('MAIN_ADVANCED');
    const current=await client.getIssue(repository,issue.number);
    if(current?.state!=='open'||current.number!==issue.number||current.updated_at!==plan.expectedUpdatedAt||issueBodyDigest(current.body)!==plan.expectedBodySha256)return blocked('STALE_ISSUE');
    if(policy.requiredCiJobs!==undefined){
      const latest=await client.getWorkflowRun(repository,runId);
      if(!matchesRun(latest,repository,branch,policy.ciWorkflow,runId)||latest.head_sha!==revision||
         latest.run_attempt!==run.run_attempt||latest.updated_at!==run.updated_at||
         !await verifyRequiredCiJobs({client,repository,run:latest,required:policy.requiredCiJobs}))return blocked('REQUIRED_CI_JOBS_CHANGED');
      // Keep stale-state checks adjacent to the write after provider rechecks.
      if((await client.getBranch(repository,branch))?.commit?.sha!==revision)return blocked('MAIN_ADVANCED');
      const finalIssue=await client.getIssue(repository,issue.number);
      if(finalIssue?.state!=='open'||finalIssue.number!==issue.number||finalIssue.updated_at!==plan.expectedUpdatedAt||issueBodyDigest(finalIssue.body)!==plan.expectedBodySha256)return blocked('STALE_ISSUE');
    }
    writeStarted=true;
    let ambiguousResponse=false;
    try {
      await client.updateReconciledIssue(repository,issue.number,{body:plan.proposedBody,close:source.closeIssue});
    } catch(error) {
      // Transport loss or server failure may occur after the server commits.
      // Never repeat PATCH. Explicit HTTP client/rate-limit errors stop here.
      if(Number.isInteger(error?.status)&&error.status<500)return {decision:'write-unconfirmed',reason:'WRITE_HTTP_REJECTED'};
      ambiguousResponse=true;
    }
    const after=await client.getIssue(repository,issue.number);
    if(after?.number!==issue.number||after.pull_request||typeof after.body!=='string'||issueBodyDigest(after.body)!==plan.proposedBodySha256||after.state!==(source.closeIssue?'closed':'open')||(source.closeIssue&&after.state_reason!=='completed'))return {decision:'write-unconfirmed',reason:'READBACK_FAILED'};
    return {decision:source.closeIssue?'closed':'checklist-updated',issue:issue.number,pr:pr.number,runId,revision,changes:plan.changes,...(ambiguousResponse?{recoveredByReadback:true}:{})};
  }catch{return writeStarted?{decision:'write-unconfirmed',reason:'WRITE_OR_READBACK_FAILED'}:blocked('EVIDENCE_UNAVAILABLE');}
}
