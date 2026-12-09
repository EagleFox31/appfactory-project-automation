import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {validateConfig,bootstrapFieldDefinitions,issueMetadata,normalize} from '../src/lib.mjs';
import {runEditedFastPath,editedFallbackEnabled,assertUniqueFallbackProject} from '../src/project-fast-sync.mjs';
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

function setup(number=1){
  const f=ready();f.config.project.fastPath=true;
  const issue={...f.before.nodes[0],id:'I'+number,number,updatedAt:'2026-12-08T09:00:00Z'};
  const item=f.items.nodes[0];item.id='X'+number;item.content.id=issue.id;
  const field=f.project.fields.nodes.find(x=>x.name===f.config.fields.priority);
  const wrong=field.options.find(x=>x.name==='P1');
  item.fieldValues.nodes.find(x=>x.field.id===field.id).optionId=wrong.id;
  const status=f.project.fields.nodes.find(x=>x.name===f.config.fields.status);
  const statusId=item.fieldValues.nodes.find(x=>x.field.id===status.id).optionId;
  const state={writes:[],issue,project:f.project,items:f.items,reads:0,configOK:true,proof:true};
  const args={config:f.config,eventName:'issues',event:{action:'edited',issue:{node_id:issue.id,number}},repository:{id:'R'},projectId:'P',configDigest:'a'.repeat(64),
    collectProof:async()=>state.proof?{proof:{verified:true,complete:true,projectId:'P',repositoryId:'R',configDigest:'a'.repeat(64)}}:{proof:null},
    readIssue:async()=>{state.reads++;return structuredClone(state.issue);},
    readProject:async()=>structuredClone(state.project),
    readItems:async()=>structuredClone(state.items),
    recheckConfig:async()=>state.configOK,
    writeField:async v=>{state.writes.push(v);const value=item.fieldValues.nodes.find(x=>x.field.id===v.fieldId);assert.ok(value);value.optionId=v.optionId;}
  };
  return {f,state,args,statusId,statusField:status.id,priorityField:field.id};
}
test('eligible edited issue changes only divergent metadata and preserves noninitial status',async()=>{
  const s=setup();const r=await runEditedFastPath(s.args);
  assert.equal(r.decision,'done');assert.equal(r.writes,1);
  assert.deepEqual(s.state.writes.map(x=>x.fieldId),[s.priorityField]);
  assert.equal(s.state.items.nodes[0].fieldValues.nodes.find(x=>x.field.id===s.statusField).optionId,s.statusId);
  assert.equal((await runEditedFastPath(s.args)).writes,0);
});
test('prewrite failures return fallback without mutation',async()=>{
  for(const mutate of [
    s=>s.args.config.project.fastPath=false,
    s=>s.args.event.action='opened',
    s=>s.args.event.action='closed',
    s=>s.args.eventName='pull_request',
    s=>s.state.issue.state='CLOSED',
    s=>s.state.issue.id='other',
    s=>s.state.proof=false,
    s=>s.state.project.fields.pageInfo.hasNextPage=true,
    s=>s.state.project.fields.nodes.find(x=>x.id===s.priorityField).options=[],
    s=>s.state.items=conn([]),
    s=>s.state.items.nodes[0].isArchived=true,
    s=>s.state.configOK=false,
    s=>{const original=s.args.readIssue;s.args.readIssue=async()=>{const x=await original();if(s.state.reads>1)x.body='new';return x;};},
    s=>s.args.config.fields.priority=s.args.config.fields.status
  ]){
    const s=setup();mutate(s);const r=await runEditedFastPath(s.args);
    assert.equal(r.decision,'fallback');assert.equal(s.state.writes.length,0);
  }
});
test('ambiguous writes, readback mismatch and concurrent edits never return success',async()=>{
  for(const mode of ['unacknowledged','lost-write','concurrent-edit','schema-change','config-change']){
    const s=setup(),write=s.args.writeField;
    s.args.writeField=async v=>{
      if(mode==='lost-write'){s.state.writes.push(v);return;}
      await write(v);
      if(mode==='unacknowledged')throw Error('connection lost after write');
      if(mode==='concurrent-edit')s.state.issue.body='new live text';
      if(mode==='schema-change')s.state.project.views.nodes[0].id='changed';
      if(mode==='config-change')s.state.configOK=false;
    };
    assert.equal((await runEditedFastPath(s.args)).decision,'fallback',mode);
    assert.equal(s.state.writes.length,1);
    assert.equal(s.state.items.nodes[0].fieldValues.nodes.find(x=>x.field.id===s.statusField).optionId,s.statusId);
  }
});
test('12 independent edited issues converge without status or cross-item writes',async()=>{
  const rows=Array.from({length:12},(_,i)=>setup(i+1));
  const results=await Promise.all(rows.map(s=>runEditedFastPath(s.args)));
  assert.equal(results.filter(x=>x.decision==='done').length,12);
  for(const [i,s] of rows.entries()){
    assert.equal(s.state.writes.length,1);
    assert.equal(s.state.writes[0].itemId,'X'+(i+1));
    assert.equal(s.state.items.nodes[0].fieldValues.nodes.find(x=>x.field.id===s.statusField).optionId,s.statusId);
  }
});
const workflow=fs.readFileSync(new URL('../.github/workflows/reusable-project-automation-fast-path.yml',import.meta.url),'utf8');
const index=fs.readFileSync(new URL('../src/index.mjs',import.meta.url),'utf8');
function job(name){
  const start=workflow.indexOf('  '+name+':\n');assert.ok(start>=0);
  const tail=workflow.slice(start+name.length+4),next=tail.search(/^  [a-z0-9-]+:\n/m);
  return next<0?tail:tail.slice(0,next);
}
test('one-job path is opt-in and done suppresses serialized fallback',()=>{
  assert.match(workflow,/edited_fast_path:[\s\S]*?type: boolean\n        default: false/);
  for(const suffix of ['token','github-app-user']){
    const fast=job('fast-'+suffix),bootstrap=job('bootstrap-'+suffix),sync=job('sync-'+suffix);
    assert.ok(fast.includes("inputs.edited_fast_path && inputs.compact_validation && github.event_name == 'issues' && github.event.action == 'edited'"));
    assert.match(fast,/actions: read/);
    assert.doesNotMatch(fast,/group: project-bootstrap-/);
    assert.match(fast,/fast-path-only: 'true'/);
    assert.ok(bootstrap.includes("needs.fast-"+suffix+".result == 'skipped'"));
    assert.ok(bootstrap.includes("needs.fast-"+suffix+".outputs.result != 'done'"));
    assert.ok(sync.includes("needs.bootstrap-"+suffix+".result == 'success'"));
  }
  assert.doesNotMatch(job('fast-token'),/id-token: write/);
  assert.match(job('fast-github-app-user'),/id-token: write/);
  assert.match(workflow,/group: project-automation-/);
});
test('edited fallback reconciles schema without importing all backlog',()=>{
  const start=index.indexOf("async function runProjectBootstrapPhase()");
  const body=index.slice(start,index.indexOf('  const resolution = await resolveProject({ allowCreate: true });',start));
  assert.match(body,/allowCreate:false,waitForExisting:false,requireUnique:true/);
  assert.match(body,/ensureProjectSchema\(existing.project,issues,\{freshProject:false\}\)/);
  assert.doesNotMatch(body,/bootstrapProject\(|importOpenIssues\(/);
  assert.match(index,/if\(strict\)throw Error\('Required Project field or option unavailable/);
});


test('experimental edited fallback needs explicit workflow and configuration opt-in',()=>{
  const good={input:'true',config:{project:{fastPath:true}},eventName:'issues',event:{action:'edited'},executionMode:'bootstrap',governanceMode:'off',fastPathOnly:'false',receiptPilot:'false',manualIssueNumber:undefined};
  assert.equal(editedFallbackEnabled(good),true);
  assert.equal(editedFallbackEnabled({...good,executionMode:'sync'}),true);
  assert.equal(editedFallbackEnabled({...good,input:'false'}),false);
  for(const bad of [{input:'invalid'},{config:{project:{fastPath:false}}},{eventName:'pull_request'},{event:{action:'opened'}},{executionMode:'auto'},{governanceMode:'plan'},{fastPathOnly:'true'},{receiptPilot:'true'},{manualIssueNumber:1}]) assert.throws(()=>editedFallbackEnabled({...good,...bad}));
  for(const suffix of ['token','github-app-user']) for(const phase of ['bootstrap','sync']) assert.match(job(phase+'-'+suffix),/edited-fallback:.*inputs\.edited_fast_path && inputs\.compact_validation/);
});
test('experimental fallback refuses incomplete, missing and ambiguous Projects before mutation',()=>{
  const project={id:'P',title:'Example'};
  assert.equal(assertUniqueFallbackProject(conn([project]),'Example'),project);
  for(const inventory of [conn([]),conn([{id:'P',title:'Other'}]),conn([project,{id:'Q',title:'Example'}]),{...conn([project]),pageInfo:{hasNextPage:true}},{...conn([project]),totalCount:2},conn([{title:'Example'}])]) assert.throws(()=>assertUniqueFallbackProject(inventory,'Example'));
  assert.match(index,/requireUnique: useEditedFallback/);
  assert.match(index,/assertUniqueFallbackProject\(context.owner.projectsV2, config.project.title\)/);
});
