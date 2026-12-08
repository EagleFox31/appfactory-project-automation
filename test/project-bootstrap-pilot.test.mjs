import test from 'node:test';
import assert from 'node:assert/strict';
import {validateConfig} from '../src/lib.mjs';
import {assertPilotScope,runBootstrapReceiptPilot,emitPilotReceipt} from '../src/project-bootstrap-pilot.mjs';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const conn=nodes=>({nodes,totalCount:nodes.length,pageInfo:{hasNextPage:false}});
function fixture(){
  const config=validateConfig({project:{owner:'example',title:'Pilot',template:'appfactory-product',bootstrap:true,bootstrapProofPilot:true}});
  const env={GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:'example/repo',GITHUB_REF:'refs/heads/main',GITHUB_SHA:'a'.repeat(40),GITHUB_WORKFLOW_SHA:'a'.repeat(40),GITHUB_WORKFLOW_REF:'example/repo/.github/workflows/bootstrap-proof.yml@refs/heads/main',GITHUB_REPOSITORY_ID:'123',GITHUB_RUN_ID:'1000',GITHUB_RUN_ATTEMPT:'1'};
  return {config,env,manualIssueNumber:null,executionMode:'bootstrap',governanceMode:'off'};
}
test('only explicit manual isolated pilot is eligible',()=>{
  assert.doesNotThrow(()=>assertPilotScope(fixture()));
  for(const mutate of [f=>f.config.project.bootstrapProofPilot=false,f=>f.config.project.bootstrap=false,f=>f.config.project.importOpenIssues=false,f=>f.config.project.linkRepository=false,f=>f.config.project.createBoardView=false,f=>f.manualIssueNumber=1,f=>f.executionMode='sync',f=>f.governanceMode='apply',f=>f.env.GITHUB_EVENT_NAME='issues',f=>f.env.GITHUB_ACTIONS='false',f=>f.env.GITHUB_WORKFLOW_SHA='b'.repeat(40),f=>f.env.GITHUB_WORKFLOW_REF='example/repo/.github/workflows/other.yml@refs/heads/main',f=>f.env.GITHUB_RUN_ATTEMPT='0']){
    const f=fixture();mutate(f);assert.throws(()=>assertPilotScope(f));
  }
});
test('nonempty or foreign-linked project never calls bootstrap',async()=>{
  for(const mode of ['nonempty','foreign','wrong-project','incomplete']){
    let calls=0;
    const reader={readItems:async()=>mode==='nonempty'?conn([{id:'existing'}]):mode==='incomplete'?{...conn([]),pageInfo:{hasNextPage:true}}:conn([]),readProject:async()=>({id:mode==='wrong-project'?'other':'P',repositories:conn(mode==='foreign'?[{id:'foreign'}]:[])})};
    await assert.rejects(runBootstrapReceiptPilot({identity:{projectId:'P',repositoryNodeId:'R'},config:fixture().config,reader,bootstrap:async()=>calls++,emit:async()=>calls++}));
    assert.equal(calls,0);
  }
});
test('receipt file is exclusive and is not overwritten',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'receipt-pilot-'));
  try{
    await emitPilotReceipt('{"version":1}',{RUNNER_TEMP:dir});
    await assert.rejects(emitPilotReceipt('{"version":2}',{RUNNER_TEMP:dir}));
    assert.equal(await readFile(join(dir,'bootstrap-receipt.json'),'utf8'),'{"version":1}');
  }finally{await rm(dir,{recursive:true,force:true});}
});
