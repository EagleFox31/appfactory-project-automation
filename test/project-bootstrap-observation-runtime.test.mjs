import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createObservationTransport,assertObservationScope,resolveObservationProject} from '../src/project-bootstrap-observation-runtime.mjs';
import {BOOTSTRAP_READ_QUERIES} from '../src/project-bootstrap-graphql.mjs';
const conn=nodes=>({nodes,totalCount:nodes.length,pageInfo:{hasNextPage:false}});
test('transport accepts only fixed read documents',async()=>{
  let calls=0;
  const gql=createObservationTransport({token:'synthetic-read',fetchImpl:async(url,init)=>{
    calls++;assert.equal(url,'https://api.github.com/graphql');assert.equal(init.redirect,'error');
    assert.equal(init.headers.Authorization,'Bearer synthetic-read');
    return new Response(JSON.stringify({data:{ok:true}}));
  }});
  for(const query of BOOTSTRAP_READ_QUERIES)assert.deepEqual(await gql(query,{}),{ok:true});
  for(const query of ['mutation Example { fake }','query Other { viewer { login } }',BOOTSTRAP_READ_QUERIES[0]+' mutation Other { fake }'])await assert.rejects(gql(query,{}),/unsupported/);
  assert.equal(calls,BOOTSTRAP_READ_QUERIES.length);
});
test('owner inventory rejects ambiguous projects or incomplete data',async()=>{
  const config={project:{owner:'example',title:'Pilot'}};
  for(const rows of [[{id:'P',title:'Pilot'}],[],[{id:'P',title:'Pilot'},{id:'Q',title:'Pilot'}]]){
    const gql=createObservationTransport({token:'synthetic',fetchImpl:async()=>new Response(JSON.stringify({data:{repositoryOwner:{id:'O',__typename:'Organization',projectsV2:conn(rows)}}}))});
    if(rows.length===1)assert.equal(await resolveObservationProject({graphql:gql,config}),'P');
    else await assert.rejects(resolveObservationProject({graphql:gql,config}));
  }
});
test('scope is manual, explicit and uses separate credential',()=>{
  const f=()=>({config:{project:{bootstrap:true,bootstrapProofObservation:true}},env:{GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:'example/repo',GITHUB_REF:'refs/heads/main',GITHUB_WORKFLOW_REF:'example/repo/.github/workflows/bootstrap-proof.yml@refs/heads/main',GITHUB_SHA:'a'.repeat(40),GITHUB_WORKFLOW_SHA:'a'.repeat(40),GITHUB_REPOSITORY_ID:'123',GITHUB_RUN_ID:'1000',GITHUB_RUN_ATTEMPT:'1',PROJECT_READ_TOKEN:'synthetic-read',GITHUB_TOKEN:'synthetic-rest'}});
  assert.doesNotThrow(()=>assertObservationScope(f()));
  for(const mutate of [x=>x.config.project.bootstrapProofObservation=false,x=>x.env.GITHUB_EVENT_NAME='issues',x=>x.env.GITHUB_WORKFLOW_SHA='b'.repeat(40),x=>x.env.PROJECT_READ_TOKEN=x.env.GITHUB_TOKEN,x=>delete x.env.PROJECT_READ_TOKEN,x=>x.env.GITHUB_RUN_ATTEMPT='0']){
    const x=f();mutate(x);assert.throws(()=>assertObservationScope(x));
  }
});
test('pilot example is manual and only invokes observation CLI',async()=>{
  const yaml=await readFile(new URL('../examples/bootstrap-observation-pilot.yml',import.meta.url),'utf8');
  assert.match(yaml,/workflow_dispatch:/);
  assert.doesNotMatch(yaml,/schedule:|pull_request:|id-token: write|issues: write|contents: write/);
  assert.match(yaml,/run: node \.appfactory-runtime\/scripts\/observe-project-bootstrap\.mjs/);
  assert.match(yaml,/ref: RUNTIME_SHA/);
  assert.match(yaml,/if-no-files-found: error/);
});
