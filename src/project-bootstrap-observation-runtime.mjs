import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {validateConfig} from './lib.mjs';
import {createBootstrapGraphqlReader,BOOTSTRAP_READ_QUERIES,collectConnection} from './project-bootstrap-graphql.mjs';
import {observeBootstrapReceipt} from './project-bootstrap-producer.mjs';
import {pilotIdentity,emitPilotReceipt} from './project-bootstrap-pilot.mjs';

const inventoryQuery='query ObservationInventory($owner:String!,$after:String){repositoryOwner(login:$owner){__typename ... on User{id projectsV2(first:100,after:$after){totalCount nodes{id title} pageInfo{hasNextPage endCursor}}} ... on Organization{id projectsV2(first:100,after:$after){totalCount nodes{id title} pageInfo{hasNextPage endCursor}}}}}';
const readDocuments=new Set([inventoryQuery,...BOOTSTRAP_READ_QUERIES]);
export function createObservationTransport({token,fetchImpl=globalThis.fetch}={}){
  if(typeof token!=='string'||!token.trim()||typeof fetchImpl!=='function')throw Error('dedicated read-only Projects credential required');
  return async(query,variables)=>{
    if(!readDocuments.has(query))throw Error('unsupported observation document');
    const r=await fetchImpl('https://api.github.com/graphql',{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','User-Agent':'AppFactory-Bootstrap-Observation'},body:JSON.stringify({query,variables})});
    if(!r.ok)throw Error('observation GraphQL unavailable');
    // Do not echo provider errors or issue content into logs.
    const result=await r.json();
    if(result?.errors?.length||!result?.data)throw Error('observation GraphQL incomplete');
    return result.data;
  };
}
export function assertObservationScope({config,env}){
  if(config?.project?.bootstrapProofObservation!==true||config.project.bootstrap!==true||config.project.linkRepository===false||config.project.importOpenIssues===false||config.project.createBoardView===false)throw Error('explicit observation required');
  if(env.GITHUB_ACTIONS!=='true'||env.GITHUB_EVENT_NAME!=='workflow_dispatch'||!env.GITHUB_REPOSITORY||!/^refs\/heads\/[a-zA-Z0-9_.\/-]+$/.test(env.GITHUB_REF??'')||env.GITHUB_WORKFLOW_REF!==env.GITHUB_REPOSITORY+'/.github/workflows/bootstrap-proof.yml@'+env.GITHUB_REF||env.GITHUB_WORKFLOW_SHA!==env.GITHUB_SHA||!/^[a-f0-9]{40}$/.test(env.GITHUB_SHA??''))throw Error('dedicated manual observation workflow required');
  if(!env.PROJECT_READ_TOKEN||!env.GITHUB_TOKEN||env.PROJECT_READ_TOKEN===env.GITHUB_TOKEN)throw Error('separate read-only Projects credential required');
  for(const key of ['GITHUB_REPOSITORY_ID','GITHUB_RUN_ID','GITHUB_RUN_ATTEMPT'])if(!/^[1-9]\d*$/.test(env[key]??'')||!Number.isSafeInteger(Number(env[key])))throw Error('invalid runner identity');
}
export async function resolveObservationProject({graphql,config}){
  let ownerId=null;
  const projects=await collectConnection(async after=>{
    const d=await graphql(inventoryQuery,{owner:config.project.owner,after});
    const owner=d?.repositoryOwner;
    if(!owner?.id||!['User','Organization'].includes(owner.__typename)||ownerId&&owner.id!==ownerId)throw Error('owner identity changed');
    ownerId=owner.id;
    return owner.projectsV2;
  },{limit:1000});
  const matches=projects.nodes.filter(x=>x.title===config.project.title);
  if(matches.length!==1)throw Error('unique existing project required');
  return matches[0].id;
}
export async function executeObservation({env=process.env,consumerRoot,runtimeRoot,fetchImpl=globalThis.fetch}={}){
  const configFile=resolve(consumerRoot,'.github/project-config.json');
  const bytes=await readFile(configFile);
  if(bytes.length>65536)throw Error('configuration exceeds limit');
  const config=validateConfig(JSON.parse(bytes.toString('utf8')));
  assertObservationScope({config,env});
  const identity=await pilotIdentity({env,consumerRoot,runtimeRoot,configFile,fetchImpl});
  const graphql=createObservationTransport({token:env.PROJECT_READ_TOKEN,fetchImpl});
  const projectId=await resolveObservationProject({graphql,config});
  const [owner,name]=env.GITHUB_REPOSITORY.split('/');
  const reader=createBootstrapGraphqlReader({graphql,owner,name,repositoryNodeId:identity.repositoryNodeId,projectId});
  return observeBootstrapReceipt({identity:{...identity,projectId},config,readOpenIssues:reader.readOpenIssues,readProject:reader.readProject,readItems:reader.readItems,emit:raw=>emitPilotReceipt(raw,env)});
}
