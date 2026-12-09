import test from 'node:test';
import assert from 'node:assert/strict';
import {collectConnection,createBootstrapGraphqlReader} from '../src/project-bootstrap-graphql.mjs';
const conn=(nodes,totalCount=nodes.length,hasNextPage=false,endCursor=null)=>({nodes,totalCount,pageInfo:{hasNextPage,endCursor}});
const nodes=(start,count)=>Array.from({length:count},(_,i)=>({id:'N'+(start+i)}));
test('complete bounded pagination including empty collection',async()=>{
  assert.equal((await collectConnection(async()=>conn([]))).totalCount,0);
  const seen=[];
  const result=await collectConnection(async after=>{seen.push(after);return after===null?conn(nodes(0,100),101,true,'c1'):conn(nodes(100,1),101);},{limit:200});
  assert.equal(result.nodes.length,101);assert.deepEqual(seen,[null,'c1']);
});
test('reject incomplete, inconsistent or duplicate pages',async()=>{
  const cases=[
    [conn(nodes(0,1),2)],
    [conn(nodes(0,1),1,true,'c1')],
    [conn([],2,true,'c1')],
    [conn(nodes(0,1),2,true,null)],
    [conn(nodes(0,1),2,true,'c1'),conn(nodes(1,1),3)],
    [conn(nodes(0,1),2,true,'c1'),conn(nodes(0,1),2)],
    [conn(nodes(0,1),3,true,'c1'),conn(nodes(1,1),3,true,'c1')],
    [conn(nodes(0,101))],
    [conn([{id:''}])],
    [null]
  ];
  for(const pages of cases){let i=0;await assert.rejects(collectConnection(async()=>pages[i++],{limit:200,maxPages:3}));}
  await assert.rejects(collectConnection(async()=>conn(nodes(0,1),201,true,'c1'),{limit:200}));
  await assert.rejects(collectConnection(async()=>conn(nodes(0,1),2,true,'c1'),{limit:200,maxPages:1}));
});
function fixture(){
  const issue={id:'I',number:1,title:'Example',body:'',state:'OPEN'};
  const item={id:'X',isArchived:false,content:{id:'I',__typename:'Issue'}};
  const calls=[];
  const state={repoId:'R',projectId:'P',itemProject:'P',itemContent:'I',items:[item,{id:'Y',isArchived:false,content:{id:'J',__typename:'Issue'}}],fields:[{id:'F',name:'Status',__typename:'ProjectV2SingleSelectField',options:[{id:'O',name:'Backlog'}]}]};
  const graphql=async(query,v)=>{
    const operation=query.match(/^query (\w+)/)[1];calls.push({operation,v});
    switch(operation){
      case 'BootstrapIssues':return {repository:{id:state.repoId,issues:conn([issue])}};
      case 'BootstrapRepos':return {node:{id:state.projectId,repositories:conn([{id:'R',nameWithOwner:'example/repo'}])}};
      case 'BootstrapViews':return {node:{id:state.projectId,views:conn([{id:'B',name:'AppFactory Board',layout:'BOARD_LAYOUT'}])}};
      case 'BootstrapFields':return {node:{id:state.projectId,fields:conn(state.fields)}};
      case 'BootstrapItems':return {node:{id:state.projectId,items:conn(structuredClone(state.items))}};
      case 'BootstrapValues':return {node:{id:v.id,isArchived:false,project:{id:state.itemProject},content:{id:state.itemContent,__typename:'Issue'},fieldValues:{totalCount:2,pageInfo:{hasNextPage:false},edges:[{cursor:'e1',node:{id:'V',__typename:'ProjectV2ItemFieldSingleSelectValue',field:{id:'F'},optionId:'O'}},{cursor:'e2',node:{__typename:'ProjectV2ItemIssueFieldValue'}}]}}};
      default:throw Error('unexpected operation');
    }
  };
  return {state,calls,reader:createBootstrapGraphqlReader({graphql,owner:'example',name:'repo',repositoryNodeId:'R',projectId:'P'})};
}
test('real reader contract with synthetic GraphQL responses',async()=>{
  const f=fixture();
  assert.equal((await f.reader.readOpenIssues()).nodes[0].id,'I');
  assert.equal((await f.reader.readProject()).fields.nodes[0].id,'F');
  const items=await f.reader.readItems(['I']);
  assert.equal(items.nodes[0].fieldValues.nodes[0].optionId,'O');
  assert.equal(items.nodes[0].fieldValues.nodes[1].__typename,'ProjectV2ItemIssueFieldValue');
  assert.equal(items.nodes[1].fieldValues,undefined);
  assert.equal(f.calls.filter(x=>x.operation==='BootstrapValues').length,1);
});
test('reject cross-project observations, absent or ambiguous items',async()=>{
  const mutations=[
    [f=>f.state.repoId='other',f=>f.reader.readOpenIssues()],
    [f=>f.state.projectId='other',f=>f.reader.readProject()],
    [f=>f.state.itemProject='other',f=>f.reader.readItems(['I'])],
    [f=>f.state.itemContent='other',f=>f.reader.readItems(['I'])],
    [f=>f.state.items.shift(),f=>f.reader.readItems(['I'])],
    [f=>f.state.items[0].isArchived=true,f=>f.reader.readItems(['I'])],
    [f=>f.state.items.push({...f.state.items[0],id:'Z'}),f=>f.reader.readItems(['I'])],
    [()=>{},f=>f.reader.readItems(['I','I'])]
  ];
  for(const [mutate,read] of mutations){const f=fixture();mutate(f);await assert.rejects(read(f));}
});
