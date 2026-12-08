import test from 'node:test';
import assert from 'node:assert/strict';
import {createBootstrapGraphqlReader} from '../src/project-bootstrap-graphql.mjs';
const conn=nodes=>({nodes,totalCount:nodes.length,pageInfo:{hasNextPage:false}});
function fixture(){
  const member={id:'X',isArchived:false,project:{id:'P'},content:{id:'I',__typename:'Issue'}};
  const foreign={...member,id:'Y',project:{id:'Q'}};
  const p={id:'P',repositories:conn([{id:'R'}]),views:conn([{id:'B',name:'Board',layout:'BOARD_LAYOUT'}]),fields:conn([{id:'F',name:'Priority',__typename:'ProjectV2SingleSelectField',options:[{id:'O',name:'P0'}]}])};
  const state={project:p,related:conn([member,foreign]),repository:'R',valueProject:'P',valueArchived:false,calls:[]};
  const reader=createBootstrapGraphqlReader({owner:'example',name:'repo',repositoryNodeId:'R',projectId:'P',graphql:async(query,variables)=>{
    const op=query.match(/^query (\w+)/)[1];state.calls.push({op,variables});
    if(op==='FastProjectSchema')return {node:state.project};
    if(op==='FastIssueItems'){assert.match(query,/includeArchived:true/);return {node:{id:'I',repository:{id:state.repository},projectItems:state.related}};}
    if(op==='BootstrapValues')return {node:{id:'X',isArchived:state.valueArchived,project:{id:state.valueProject},content:{id:'I',__typename:'Issue'},fieldValues:{totalCount:1,pageInfo:{hasNextPage:false},edges:[{cursor:'e',node:{id:'V',__typename:'ProjectV2ItemFieldSingleSelectValue',field:{id:'F'},optionId:'O'}}]}}};
    throw Error('unnecessary project scan');
  }});
  return {state,reader};
}
test('targeted read needs three GraphQL operations irrespective of project backlog size',async()=>{
  for(const size of [10,100,1000,10000]){
    const f=fixture();f.state.project.items={totalCount:size};
    const p=await f.reader.readCompactProject(),c=await f.reader.readTargetItem(['I']);
    assert.equal(p.id,'P');assert.equal(c.totalCount,1);assert.equal(c.nodes[0].id,'X');assert.equal(c.nodes[0].fieldValues.nodes[0].optionId,'O');
    assert.deepEqual(f.state.calls.map(x=>x.op),['FastProjectSchema','FastIssueItems','BootstrapValues']);
  }
});
test('targeted reader rejects ambiguous, missing and stale membership',async()=>{
  const changes=[
    s=>s.repository='Q',
    s=>s.related=conn([]),
    s=>s.related=conn([s.related.nodes[1]]),
    s=>s.related=conn([...s.related.nodes,{...s.related.nodes[0],id:'Z'}]),
    s=>s.related.nodes[0].isArchived=true,
    s=>s.related.nodes[0].project=null,
    s=>s.related.nodes[0].content.id='J',
    s=>s.related.pageInfo.hasNextPage=true,
    s=>s.related.totalCount=3,
    s=>s.valueArchived=true,
    s=>s.valueProject='Q'
  ];
  for(const mutate of changes){const f=fixture();mutate(f.state);await assert.rejects(f.reader.readTargetItem(['I']));}
});
test('compact schema still rejects incomplete or duplicated observations',async()=>{
  for(const mutate of [s=>s.project.id='Q',s=>s.project.fields.pageInfo.hasNextPage=true,s=>s.project.views.totalCount=2,s=>s.project.repositories=conn([{id:'R'},{id:'R'}])]){
    const f=fixture();mutate(f.state);await assert.rejects(f.reader.readCompactProject());
  }
});
