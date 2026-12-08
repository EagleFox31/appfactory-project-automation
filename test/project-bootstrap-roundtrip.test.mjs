import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {validateConfig,bootstrapFieldDefinitions,issueMetadata,normalize} from '../src/lib.mjs';
import {executeObservation} from '../src/project-bootstrap-observation-runtime.mjs';
import {createBootstrapReader} from '../src/github/bootstrap-reader.mjs';
import {collectBootstrapProof} from '../src/project-bootstrap-provider.mjs';
import {assessFastPath} from '../src/project-fast-path.mjs';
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

const hash=(x,a='sha256')=>createHash(a).update(x).digest('hex');
const blob=x=>hash(Buffer.concat([Buffer.from('blob '+x.length+'\0'),x]),'sha1');
const json=x=>new Response(JSON.stringify(x));
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',timeout:10000}).trim();
async function checkout(dir,files){
  await mkdir(dir,{recursive:true});
  git(dir,'init','-q','-b','main');git(dir,'config','user.name','Synthetic Test');git(dir,'config','user.email','synthetic@example.invalid');
  for(const [path,bytes] of Object.entries(files)){await mkdir(join(dir,path,'..'),{recursive:true});await writeFile(join(dir,path),bytes);}
  git(dir,'add','.');git(dir,'commit','-qm','synthetic fixture');
  return git(dir,'rev-parse','HEAD');
}
test('integrated read-only observation, real Git/ZIP, REST collector and eligibility',async()=>{
  const root=await mkdtemp(join(tmpdir(),'bootstrap-roundtrip-'));
  try{
    const f=ready(),initial=structuredClone(f),consumer=join(root,'consumer'),runtime=join(root,'runtime'),temp=join(root,'runner');
    await mkdir(temp);
    const configPath='.github/project-config.json',workflowPath='.github/workflows/bootstrap-proof.yml';
    const configBytes=Buffer.from(JSON.stringify(f.config));
    const runtimeSha=await checkout(runtime,{'README.md':'synthetic runtime identity'});
    const workflowBytes=Buffer.from('synthetic reviewed workflow '+runtimeSha);
    const headSha=await checkout(consumer,{[configPath]:configBytes,[workflowPath]:workflowBytes});
    const env={GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:'example/repo',GITHUB_REF:'refs/heads/main',GITHUB_SHA:headSha,GITHUB_WORKFLOW_SHA:headSha,GITHUB_WORKFLOW_REF:'example/repo/'+workflowPath+'@refs/heads/main',GITHUB_REPOSITORY_ID:'123',GITHUB_RUN_ID:'1000',GITHUB_RUN_ATTEMPT:'1',PROJECT_READ_TOKEN:'synthetic-project-read',GITHUB_TOKEN:'synthetic-rest-read',RUNNER_TEMP:temp};
    const identity={repositoryId:123,repositoryNodeId:'R',projectId:'P',configDigest:hash(configBytes),runtimeSha,workflowBlobSha:blob(workflowBytes),runId:1000,runAttempt:1,headSha};
    const policy={receiptKind:'read-only-observation',defaultBranch:'main',workflowPath,configPath,workflowBlobSha:identity.workflowBlobSha,runtimeSha,jobName:'bootstrap',maxAgeSeconds:604800};
    const run={id:1000,run_attempt:1,run_number:1,workflow_id:10,repository:{id:123},head_repository:{id:123},head_branch:'main',path:workflowPath,event:'workflow_dispatch',head_sha:headSha,status:'completed',conclusion:'success',run_started_at:'2026-12-08T09:00:00Z',updated_at:'2026-12-08T09:10:00Z'};
    const state={archive:null,run,branchSha:headSha,artifactDigest:null,graphCalls:0,restCalls:0,downloads:0};
    const fetchImpl=async(input,init)=>{
      const url=new URL(input);
      if(url.origin==='https://api.github.com'&&url.pathname==='/graphql'){
        assert.equal(init.method,'POST');assert.equal(init.headers.Authorization,'Bearer synthetic-project-read');
        const {query,variables}=JSON.parse(init.body);assert.match(query,/^query /);state.graphCalls++;
        const op=query.match(/^query (\w+)/)[1];
        const node={id:'P'};
        if(op==='ObservationInventory')return json({data:{repositoryOwner:{id:'O',__typename:'Organization',projectsV2:conn([{id:'P',title:f.config.project.title}])}}});
        if(op==='BootstrapIssues')return json({data:{repository:{id:'R',issues:f.before}}});
        if(op==='BootstrapRepos')return json({data:{node:{...node,repositories:f.project.repositories}}});
        if(op==='BootstrapViews')return json({data:{node:{...node,views:f.project.views}}});
        if(op==='BootstrapFields')return json({data:{node:{...node,fields:f.project.fields}}});
        if(op==='BootstrapItems')return json({data:{node:{...node,items:conn(f.items.nodes.map(({fieldValues,...item})=>item))}}});
        if(op==='BootstrapValues'){
          const item=f.items.nodes.find(x=>x.id===variables.id);
          const edges=item.fieldValues.nodes.map((value,i)=>({cursor:'edge'+i,node:{id:'value'+i,...value}}));
          edges.push({cursor:'unrelated',node:{__typename:'ProjectV2ItemIssueFieldValue'}});
          return json({data:{node:{id:item.id,isArchived:item.isArchived,project:node,content:item.content,fieldValues:{edges,totalCount:edges.length,pageInfo:{hasNextPage:false}}}}});
        }
        throw Error('unexpected GraphQL operation');
      }
      if(url.hostname==='synthetic.blob.core.windows.net'){
        assert.equal(init.headers,undefined);state.downloads++;return new Response(state.archive);
      }
      assert.equal(url.origin,'https://api.github.com');assert.equal(init.method,'GET');assert.equal(init.headers.Authorization,'Bearer synthetic-rest-read');state.restCalls++;
      const path=url.pathname.slice('/repos/example/repo'.length);
      if(path==='')return json({id:123,node_id:'R',default_branch:'main'});
      if(path==='/branches/main')return json({commit:{sha:state.branchSha}});
      if(path.startsWith('/contents/')){
        assert.equal(url.searchParams.get('ref'),headSha);
        const file=path.slice('/contents/'.length),bytes=file===configPath?configBytes:workflowBytes;
        return json({type:'file',path:file,encoding:'base64',sha:blob(bytes),size:bytes.length,content:bytes.toString('base64')});
      }
      if(path==='/actions/workflows/bootstrap-proof.yml')return json({id:10,path:workflowPath,state:'active'});
      if(path==='/actions/workflows/10/runs')return json({total_count:1,workflow_runs:[state.run]});
      if(path==='/actions/runs/1000')return json(state.run);
      if(path==='/actions/runs/1000/attempts/1/jobs')return json({total_count:1,jobs:[{id:3000,name:'bootstrap',run_id:1000,run_attempt:1,status:'completed',conclusion:'success'}]});
      if(path==='/actions/runs/1000/artifacts')return json({total_count:1,artifacts:[{id:2000,size_in_bytes:state.archive.length,name:'appfactory-bootstrap-proof-1',expired:false,digest:state.artifactDigest,created_at:'2026-12-08T09:09:00Z',expires_at:'2026-12-15T09:09:00Z',workflow_run:{id:1000,repository_id:123,head_repository_id:123,head_sha:headSha,head_branch:'main'}}]});
      if(path==='/actions/artifacts/2000/zip')return new Response(null,{status:302,headers:{location:'https://synthetic.blob.core.windows.net/receipt'}});
      throw Error('unexpected REST operation');
    };
    const receipt=await executeObservation({env,consumerRoot:consumer,runtimeRoot:runtime,fetchImpl});
    assert.equal(receipt.kind,'read-only-observation');assert.equal(receipt.openIssuesObserved,1);
    assert.deepEqual(f,initial);assert.equal(state.graphCalls,8);
    assert.equal(await readFile(join(temp,'bootstrap-receipt.json'),'utf8'),JSON.stringify(receipt));
    execFileSync('zip',['-q','receipt.zip','bootstrap-receipt.json'],{cwd:temp,timeout:5000});
    state.archive=await readFile(join(temp,'receipt.zip'));state.artifactDigest='sha256:'+hash(state.archive);
    const reader=createBootstrapReader({repository:'example/repo',token:env.GITHUB_TOKEN,fetchImpl});
    const nowSeconds=Date.parse('2026-12-08T10:00:00Z')/1000;
    const collect=()=>collectBootstrapProof({reader,policy,context:identity,nowSeconds});
    const callsBefore=state.restCalls;
    const verified=await collect();
    assert.equal(verified.reason,'verified-bootstrap-receipt');
    // Count actual adapter HTTP requests; archive host is tracked separately.
    assert.equal(state.restCalls-callsBefore,13);
    assert.equal(state.downloads,1);
    const decision=assessFastPath({optIn:true,eventName:'issues',action:'edited',bootstrapEnabled:true,liveIssueVerified:true,snapshotComplete:true,project:f.project,repository:{id:'R'},proof:verified.proof,configDigest:identity.configDigest,definitions:bootstrapFieldDefinitions(f.config,f.before.nodes),boardName:'AppFactory Board'});
    assert.equal(decision.decision,'item-sync-candidate');
    state.artifactDigest='sha256:'+'0'.repeat(64);assert.equal((await collect()).proof,null);
    state.artifactDigest='sha256:'+hash(state.archive);state.run={...run,conclusion:'failure'};assert.equal((await collect()).reason,'latest-producer-not-successful');
    state.run=run;state.branchSha='f'.repeat(40);assert.equal((await collect()).proof,null);
    assert.deepEqual(f,initial);
  }finally{await rm(root,{recursive:true,force:true});}
});
