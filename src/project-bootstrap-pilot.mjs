import {createHash} from 'node:crypto';
import {writeFile,readFile,realpath} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createBootstrapReader} from './github/bootstrap-reader.mjs';
import {produceBootstrapReceipt} from './project-bootstrap-producer.mjs';
import {isBootstrapEnabled} from './lib.mjs';

const sha=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const textId=x=>typeof x==='string'&&x.trim().length>0;
const hash=x=>createHash('sha256').update(x).digest('hex');
const workflowPath='.github/workflows/bootstrap-proof.yml';
const configPath='.github/project-config.json';

export function assertPilotScope({config,env,manualIssueNumber,executionMode,governanceMode}){
  if(config?.project?.bootstrapProofPilot!==true||!isBootstrapEnabled(config)||config.project.linkRepository===false||config.project.importOpenIssues===false||config.project.createBoardView===false)throw Error('explicit isolated full-bootstrap pilot required');
  if(executionMode!=='bootstrap'||governanceMode!=='off'||manualIssueNumber||env.GITHUB_ACTIONS!=='true'||env.GITHUB_EVENT_NAME!=='workflow_dispatch')throw Error('manual bootstrap-only pilot required');
  if(!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(env.GITHUB_REPOSITORY??'')||!/^refs\/heads\/[a-zA-Z0-9_.\/-]+$/.test(env.GITHUB_REF??'')||!sha(env.GITHUB_SHA)||env.GITHUB_WORKFLOW_SHA!==env.GITHUB_SHA||env.GITHUB_WORKFLOW_REF!==env.GITHUB_REPOSITORY+'/'+workflowPath+'@'+env.GITHUB_REF)throw Error('unexpected pilot workflow identity');
  for(const key of ['GITHUB_REPOSITORY_ID','GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT'])if(!/^[1-9]\d*$/.test(env[key]??'')||!positive(Number(env[key])))throw Error('invalid runner identity');
}
export async function pilotIdentity({env,consumerRoot,runtimeRoot,configFile,fetchImpl=globalThis.fetch}){
  const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',timeout:10000,maxBuffer:65536}).trim();
  const consumer=await realpath(consumerRoot),runtime=await realpath(runtimeRoot);
  if(await realpath(git(consumer,'rev-parse','--show-toplevel'))!==consumer||await realpath(git(runtime,'rev-parse','--show-toplevel'))!==runtime||consumer===runtime)throw Error('distinct trusted checkouts required');
  if(git(consumer,'rev-parse','HEAD')!==env.GITHUB_SHA||git(consumer,'status','--porcelain','--untracked-files=no')||git(runtime,'status','--porcelain','--untracked-files=no'))throw Error('checkout differs from immutable revision');
  const runtimeSha=git(runtime,'rev-parse','HEAD');
  if(!sha(runtimeSha)||await realpath(configFile)!==await realpath(join(consumer,configPath)))throw Error('invalid runtime or configuration path');
  const bytes=await readFile(configFile);
  if(bytes.length>65536)throw Error('configuration exceeds limit');
  const configDigest=hash(bytes);
  const reader=createBootstrapReader({repository:env.GITHUB_REPOSITORY,token:env.GITHUB_TOKEN,fetchImpl});
  const repo=await reader.repository();
  if(repo.id!==Number(env.GITHUB_REPOSITORY_ID)||!textId(repo.node_id)||env.GITHUB_REF!=='refs/heads/'+repo.default_branch)throw Error('repository or default branch mismatch');
  const remoteConfig=await reader.file(configPath,env.GITHUB_SHA),workflow=await reader.file(workflowPath,env.GITHUB_SHA);
  if(remoteConfig.digest!==configDigest||!sha(workflow.blobSha))throw Error('immutable policy mismatch');
  const latest=await reader.branch(repo.default_branch);
  if(latest.commit?.sha!==env.GITHUB_SHA)throw Error('default branch advanced before pilot');
  return {repositoryId:repo.id,repositoryNodeId:repo.node_id,configDigest,runtimeSha,workflowBlobSha:workflow.blobSha,runId:Number(env.GITHUB_RUN_ID),runAttempt:Number(env.GITHUB_RUN_ATTEMPT),headSha:env.GITHUB_SHA};
}

// No recurring full bootstrap of active projects. Only a pre-provisioned,
// empty pilot Project can be used, under the existing serialized lane.
export async function runBootstrapReceiptPilot({identity,config,reader,bootstrap,emit}){
  const initial=await reader.readItems([]);
  if(initial.totalCount!==0||initial.nodes.length!==0||initial.pageInfo?.hasNextPage!==false)throw Error('pilot project must be empty; existing statuses will not be reset');
  // Check bounded project schema, views and links before any mutation.
  const snapshot=await reader.readProject();
  if(snapshot.id!==identity.projectId)throw Error('pilot project identity mismatch');
  // Reject linked foreign repositories before any bootstrap work.
  if(snapshot.repositories.nodes.some(x=>x.id!==identity.repositoryNodeId))throw Error('pilot project is linked to another repository');
  return produceBootstrapReceipt({identity,config,readOpenIssues:reader.readOpenIssues,bootstrap,readProject:reader.readProject,readItems:reader.readItems,emit});
}
export async function emitPilotReceipt(raw,env=process.env){
  if(!env.RUNNER_TEMP||typeof raw!=='string'||Buffer.byteLength(raw)>16384)throw Error('invalid receipt destination');
  const directory=await realpath(env.RUNNER_TEMP);
  const file=resolve(directory,'bootstrap-receipt.json');
  await writeFile(file,raw,{flag:'wx',mode:0o600});
}
