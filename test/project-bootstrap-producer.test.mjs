import test from 'node:test';
import assert from 'node:assert/strict';
import {validateConfig,bootstrapFieldDefinitions,issueMetadata,normalize} from '../src/lib.mjs';
import {buildBootstrapReceipt,produceBootstrapReceipt} from '../src/project-bootstrap-producer.mjs';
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
test('producer verifies imported values and emits compatible receipt',async()=>{
  const f=fixture(),steps=[];
  const receipt=await produceBootstrapReceipt({identity:f.identity,config:f.config,
    readOpenIssues:async()=>{steps.push('issues');return steps.length===1?f.before:f.after;},
    bootstrap:async(rows)=>{steps.push('bootstrap');assert.equal(rows.length,1);},
    readProject:async()=>{steps.push('project');return f.project;},
    readItems:async(ids)=>{steps.push('items');assert.deepEqual(ids,['I']);return f.items;},
    emit:async(raw)=>{steps.push('emit');assert.equal(raw,JSON.stringify(buildBootstrapReceipt(f)));}
  });
  assert.deepEqual(steps,['issues','bootstrap','project','items','issues','emit']);
  assert.equal(receipt.openIssuesImported,1);
  assert.equal(receipt.phases.finalReadback,true);
  const p={defaultBranch:'main',workflowPath:'.github/workflows/bootstrap-proof.yml',workflowBlobSha:f.identity.workflowBlobSha,runtimeSha:f.identity.runtimeSha,jobName:'bootstrap',maxAgeSeconds:604800};
  const run={id:1000,run_attempt:1,repository:{id:123},head_repository:{id:123},head_branch:'main',path:p.workflowPath,event:'workflow_dispatch',head_sha:f.identity.headSha,status:'completed',conclusion:'success',run_started_at:'2026-12-08T09:00:00Z',updated_at:'2026-12-08T09:10:00Z'};
  const archiveDigest='e'.repeat(64);
  const result=verifyBootstrapReceipt({policy:p,context:f.identity,nowSeconds:Date.parse('2026-12-08T10:00:00Z')/1000,evidence:{providerVerified:true,latestProducerRunVerified:true,jobsComplete:true,artifactsComplete:true,workflowBlobSha:p.workflowBlobSha,runtimeSha:p.runtimeSha,run,jobs:[{name:'bootstrap',run_id:1000,run_attempt:1,status:'completed',conclusion:'success'}],artifacts:[{id:2000,name:'appfactory-bootstrap-proof-1',expired:false,created_at:'2026-12-08T09:09:00Z',expires_at:'2026-12-15T09:09:00Z',digest:'sha256:'+archiveDigest,workflow_run:{id:1000,repository_id:123,head_repository_id:123,head_sha:run.head_sha,head_branch:'main'}}],archiveDigest,archiveEntries:['bootstrap-receipt.json'],receipt}});
  assert.equal(result.reason,'verified-bootstrap-receipt');
});
test('empty backlog can be proven only with complete snapshots',()=>{
  const f=fixture();f.before=conn([]);f.after=conn([]);f.items=conn([]);
  assert.equal(buildBootstrapReceipt(f).openIssuesImported,0);
});
test('reject incomplete or changed live state',()=>{
  const mutations=[
    f=>f.config.project.bootstrap=false,
    f=>f.config.project.linkRepository=false,
    f=>f.config.project.importOpenIssues=false,
    f=>f.config.project.createBoardView=false,
    f=>f.identity.configDigest='bad',
    f=>f.before.pageInfo.hasNextPage=true,
    f=>f.before.totalCount=2,
    f=>f.after.nodes[0].body='changed',
    f=>f.after.nodes[0].state='CLOSED',
    f=>f.project.id='other',
    f=>f.project.repositories=conn([]),
    f=>f.project.views.nodes[0].layout='TABLE_LAYOUT',
    f=>f.project.views=conn([...f.project.views.nodes,{id:'B2',name:'AppFactory Board',layout:'BOARD_LAYOUT'}]),
    f=>f.project.fields.pageInfo.hasNextPage=true,
    f=>f.project.fields.nodes[0].options=[],
    f=>f.project.fields.nodes[0].__typename='ProjectV2Field',
    f=>f.items=conn([]),
    f=>f.items.nodes[0].isArchived=true,
    f=>f.items=conn([...f.items.nodes,{...f.items.nodes[0],id:'X2'}]),
    f=>f.items.nodes[0].fieldValues.pageInfo.hasNextPage=true,
    f=>f.items.nodes[0].fieldValues.nodes[0].optionId='wrong',
    f=>f.items.nodes[0].fieldValues=conn([]),
    f=>f.items.nodes[0].fieldValues=conn([...f.items.nodes[0].fieldValues.nodes,f.items.nodes[0].fieldValues.nodes[0]])
  ];
  for(const mutate of mutations){const f=fixture();mutate(f);assert.throws(()=>buildBootstrapReceipt(f));}
});
test('failed bootstrap and failed readback cannot publish a receipt',async()=>{
  for(const fail of ['bootstrap','readProject','readItems','second-read','emit']){
    const f=fixture();let published=0,reads=0;
    await assert.rejects(produceBootstrapReceipt({identity:f.identity,config:f.config,
      readOpenIssues:async()=>{if(++reads===2&&fail==='second-read')throw Error('unavailable');return f.before;},
      bootstrap:async()=>{if(fail==='bootstrap')throw Error('bootstrap failed');},
      readProject:async()=>{if(fail==='readProject')throw Error('unavailable');return f.project;},
      readItems:async()=>{if(fail==='readItems')throw Error('unavailable');return f.items;},
      emit:async()=>{if(fail==='emit')throw Error('write failed');published++;}
    }));
    assert.equal(published,0);
  }
});
