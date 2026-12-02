import {readFile,writeFile,appendFile,mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {receiptForPr,candidatePr,candidateRun,acceptsReceipt} from "../../src/impact/merge-proof.mjs";
const env=process.env;
const git=(...args)=>execFileSync("git",args,{encoding:"utf8",timeout:10000}).trim();
const event=JSON.parse(await readFile(env.GITHUB_EVENT_PATH,"utf8"));
const repository=env.GITHUB_REPOSITORY, workflowPath=env.CI_WORKFLOW_PATH;
const attempt=Number(env.GITHUB_RUN_ATTEMPT);
const output=async(name,value)=>appendFile(env.GITHUB_OUTPUT,name+"="+value+"\n");
await output("reuse","false");
await output("receipt","false");
let reason="not-eligible";
const api=async(path,raw=false)=>{
  const res=await fetch(env.GITHUB_API_URL+"/repos/"+repository+path,{
    headers:{Authorization:"Bearer "+env.GH_TOKEN,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"},
    redirect:"manual",signal:AbortSignal.timeout(10000)});
  if(raw){
    if(res.status!==302) throw Error("artifact redirect unavailable");
    const url=new URL(res.headers.get("location"));
    if(url.protocol!=="https:" || url.username || url.password) throw Error("invalid artifact redirect");
    // Never forward GitHub credentials to the artifact storage host.
    const download=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(10000)});
    if(!download.ok) throw Error("artifact download failed");
    const reader=download.body.getReader();let n=0;const chunks=[];
    try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>65536)throw Error("artifact too large");chunks.push(Buffer.from(value));}}
    finally{await reader.cancel().catch(()=>{});}
    return Buffer.concat(chunks);
  }
  if(!res.ok)throw Error("GitHub API "+res.status);
  return res.json();
};
try{
  const checkout=git("rev-parse","HEAD"),tree=git("rev-parse","HEAD^{tree}");
  if(!/^\.github\/workflows\/[a-zA-Z0-9_.-]+\.ya?ml$/.test(workflowPath))throw Error("invalid workflow path");
  if(env.GITHUB_EVENT_NAME==="pull_request"){
    const receipt=receiptForPr({event,checkout,tree,parents:git("show","-s","--format=%P","HEAD").split(" "),repository,workflowPath,attempt});
    if(receipt){
      await writeFile(join(env.RUNNER_TEMP,"appfactory-ci-proof.json"),JSON.stringify(receipt));
      await output("receipt","true");reason="receipt-recorded";
    }
  }else if(env.GITHUB_EVENT_NAME==="push" && env.GITHUB_REF==="refs/heads/"+env.DEFAULT_BRANCH &&
    event.after===checkout && /^[a-f0-9]{40}$/.test(event.before??"") && !event.forced &&
    git("rev-parse","HEAD^1")===event.before){
    // Do not reuse a result on changes to workflow policy itself.
    if(git("diff","--name-only",event.before,checkout,"--",".github"))throw Error("CI policy changed");
    const prs=await api("/commits/"+checkout+"/pulls?per_page=100");
    const matches=prs.filter(pr=>candidatePr(pr,{repository,branch:env.DEFAULT_BRANCH,after:checkout}));
    if(matches.length!==1)throw Error("no unambiguous merged PR");
    const pr=matches[0];
    const workflow=encodeURIComponent(workflowPath.split("/").at(-1));
    const runs=await api("/actions/workflows/"+workflow+"/runs?event=pull_request&head_sha="+pr.head.sha+"&per_page=30");
    const candidates=runs.workflow_runs.filter(run=>candidateRun(run,{repository,workflowPath,pr}));
    // Bound the search; an expired/missing receipt simply runs the regular CI.
    for(const run of candidates.slice(0,3)){
      try{
        const artifacts=await api("/actions/runs/"+run.id+"/artifacts?per_page=100");
        const hits=artifacts.artifacts.filter(a=>a.name==="appfactory-ci-proof-"+run.run_attempt&&!a.expired&&a.size_in_bytes<=65536);
        if(hits.length!==1)continue;
        const archive=await api("/actions/artifacts/"+hits[0].id+"/zip",true);
        const dir=await mkdtemp(join(tmpdir(),"appfactory-proof-"));
        let receipt;
        try{const file=join(dir,"receipt.zip");await writeFile(file,archive);receipt=JSON.parse(execFileSync("unzip",["-p",file,"appfactory-ci-proof.json"],{encoding:"utf8",maxBuffer:65536,timeout:5000}));}
        finally{await rm(dir,{recursive:true,force:true});}
        if(!/^[a-f0-9]{40}$/.test(receipt.checkout??""))continue;
        const commit=await api("/commits/"+receipt.checkout);
        const jobs=await api("/actions/runs/"+run.id+"/attempts/"+run.run_attempt+"/jobs?per_page=100");
        if(jobs.total_count>100)continue;
        if(acceptsReceipt({receipt,run,pr,repository,workflowPath,before:event.before,tree,checkoutCommit:commit,jobs:jobs.jobs,summaryJob:env.CI_SUMMARY_JOB,proofJob:env.CI_PROOF_JOB})){
          await output("reuse","true");reason="verified PR #"+pr.number+" run "+run.id;break;
        }
      }catch{ /* No evidence: continue conservatively. */ }
    }
  }
}catch{reason="proof-unavailable: ordinary CI required";}
console.log("AppFactory merge verification: "+reason);
if(env.GITHUB_STEP_SUMMARY)await appendFile(env.GITHUB_STEP_SUMMARY,"## Main CI proof\n\n"+reason+"\n");
