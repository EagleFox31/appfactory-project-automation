import test from 'node:test';
import assert from 'node:assert/strict';
import {validateConfig,bootstrapFieldDefinitions,issueMetadata,normalize} from '../src/lib.mjs';
import {buildObservationReceipt,buildBootstrapReceipt,observeBootstrapReceipt} from '../src/project-bootstrap-producer.mjs';
import {verifyBootstrapReceipt} from '../src/project-bootstrap-receipt.mjs';
const conn=nodes=>({nodes,totalCount:nodes.length,pageInfo:{hasNextPage:false}});
function fixture(){
  const identity={repositoryId:123,repositoryNodeId:'R',projectId:'P',configDigest:'a'.repeat(64),runtimeSha:'b'.repeat(40),workflowBlobSha:'c'.repeat(40),runId:1000,runAttempt:1,headSha:'d'.repeat(40)};
  const config=validateConfig({project:{owner:'example',title:'Example',template:'appfactory-product',bootstrap:true}});
  const issue={id:'I',number:1,title:'[Feature] Example',body:'<!-- appfactory-project\npriority: P0\nphase: Verify\nsize: M\n-->',state:'OPEN'};
  const before=conn([issue]),after=structuredClone(before);
  const fields=bootstrapFieldDefinitions(config,[issue]).map((d,i)=>({id:'F'+i,name:d.name,__typename:'ProjectV2SingleSelectField',options:d.options.map((o,j)=>({id:'O'+i+'-'+j,name:o.name}))}));
  const project={id:'P',repositories:conn([{id:'R'}]),views:conn([{id:'B',name:'AppFactory Board',layout:'BOARD_LAYOUT'}]),fields:conn(fields)};
  const values={...issueMetadata(issue,config),status:config.statusTransitions.issueOpened};
  const item={id:'X',isArchived:false,content:{id:'I',__typename:'Issue'},fieldValues:conn(Object.entries(values).map(([k,v])=>{const f=fields.find(x=>x.name===config.fields[k]);return {__typename:'ProjectV2ItemFieldSingleSelectValue',field:{id:f.id},optionId:f.options.find(o=>normalize(o.name)===normalize(v)).id};}))};
  return {identity,config,before,after,project,items:conn([item])};
}

function ready(){
  const f=fixture();
  f.config.project.bootstrapProofObservation=true;
  const status=f.project.fields.nodes.find(x=>x.name===f.config.fields.status);
  const value=f.items.nodes[0].fieldValues.nodes.find(x=>x.field.id===status.id);
  value.optionId=status.options.find(x=>x.name==='In Progress').id;
  return f;
}
function evidence(f,receipt,kind){
  const policy={receiptKind:kind,defaultBranch:'main',workflowPath:'.github/workflows/bootstrap-proof.yml',workflowBlobSha:f.identity.workflowBlobSha,runtimeSha:f.identity.runtimeSha,jobName:'bootstrap',maxAgeSeconds:604800};
  const run={id:1000,run_attempt:1,repository:{id:123},head_repository:{id:123},head_branch:'main',path:policy.workflowPath,event:'workflow_dispatch',head_sha:f.identity.headSha,status:'completed',conclusion:'success',run_started_at:'2026-12-08T09:00:00Z',updated_at:'2026-12-08T09:10:00Z'};
  const archiveDigest='e'.repeat(64);
  return {policy,context:f.identity,nowSeconds:Date.parse('2026-12-08T10:00:00Z')/1000,evidence:{providerVerified:true,latestProducerRunVerified:true,jobsComplete:true,artifactsComplete:true,workflowBlobSha:policy.workflowBlobSha,runtimeSha:policy.runtimeSha,run,jobs:[{name:'bootstrap',run_id:1000,run_attempt:1,status:'completed',conclusion:'success'}],artifacts:[{id:2000,name:'appfactory-bootstrap-proof-1',expired:false,created_at:'2026-12-08T09:09:00Z',expires_at:'2026-12-15T09:09:00Z',digest:'sha256:'+archiveDigest,workflow_run:{id:1000,repository_id:123,head_repository_id:123,head_sha:run.head_sha,head_branch:'main'}}],archiveDigest,archiveEntries:['bootstrap-receipt.json'],receipt}};
}
test('read-only observation accepts existing valid noninitial status without mutation',async()=>{
  const f=ready(),initial=structuredClone(f),steps=[];
  const receipt=await observeBootstrapReceipt({identity:f.identity,config:f.config,
    readOpenIssues:async()=>{steps.push('issues');return f.before;},
    readProject:async()=>{steps.push('project');return f.project;},
    readItems:async()=>{steps.push('items');return f.items;},
    emit:async raw=>{steps.push('emit');assert.equal(JSON.parse(raw).kind,'read-only-observation');},
    bootstrap:()=>{throw Error('must never call bootstrap');}
  });
  assert.deepEqual(f,initial);
  assert.deepEqual(steps,['issues','project','items','issues','emit']);
  assert.equal(receipt.version,2);assert.equal(receipt.openIssuesObserved,1);
  assert.equal(receipt.phases,undefined);assert.equal(receipt.openIssuesImported,undefined);
  assert.throws(()=>buildBootstrapReceipt(f),/field mismatch/);
  assert.ok(verifyBootstrapReceipt(evidence(f,receipt,'read-only-observation')).proof);
  assert.equal(verifyBootstrapReceipt(evidence(f,receipt,'bootstrap')).proof,null);
});
test('read-only evidence refuses drift, missing values or missing membership',()=>{
  for(const mutate of [
    f=>f.after.nodes[0].body='changed',
    f=>f.items=conn([]),
    f=>f.items.nodes[0].isArchived=true,
    f=>f.items.nodes[0].fieldValues.nodes.find(x=>x.field.id===f.project.fields.nodes[0].id).optionId='bad',
    f=>f.items.nodes[0].fieldValues.nodes=f.items.nodes[0].fieldValues.nodes.filter(x=>x.field.id!==f.project.fields.nodes[0].id),
    f=>f.project.fields.pageInfo.hasNextPage=true,
    f=>f.items.nodes[0].fieldValues.nodes.find(x=>x.field.id===f.project.fields.nodes[1].id).optionId='bad',
    f=>f.project.repositories=conn([])
  ]){const f=ready();mutate(f);assert.throws(()=>buildObservationReceipt(f));}
});
test('read-only evidence cannot be interpreted as a full bootstrap receipt',()=>{
  const f=ready(),r=buildObservationReceipt(f);
  for(const mutate of [r=>r.kind='bootstrap',r=>r.checks.statusesValid=false,r=>r.openIssuesObserved=0,r=>r.phases={},r=>r.openIssuesImported=1]){
    const c=structuredClone(r);mutate(c);
    assert.equal(verifyBootstrapReceipt(evidence(f,c,'read-only-observation')).proof,null);
  }
  assert.equal(verifyBootstrapReceipt(evidence(f,buildBootstrapReceipt(fixture()),'read-only-observation')).proof,null);
});
test('no opt-in or failed observation never emits a proof',async()=>{
  for(const mode of ['disabled','read-error','changed']){
    const f=ready();let count=0,reads=0;
    if(mode==='disabled')f.config.project.bootstrapProofObservation=false;
    await assert.rejects(observeBootstrapReceipt({identity:f.identity,config:f.config,readOpenIssues:async()=>{if(++reads===2&&mode==='changed')return conn([]);return f.before;},readProject:async()=>{if(mode==='read-error')throw Error('offline');return f.project;},readItems:async()=>f.items,emit:async()=>count++}));
    assert.equal(count,0);
  }
});
