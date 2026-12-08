import {bootstrapFieldDefinitions, issueMetadata, normalize, isBootstrapEnabled} from './lib.mjs';

const id=x=>typeof x==='string'&&x.trim().length>0;
const positive=x=>Number.isSafeInteger(x)&&x>0;
const sha=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);

function complete(connection,limit=100){
  if(!connection||!Array.isArray(connection.nodes)||!Number.isSafeInteger(connection.totalCount)||connection.totalCount!==connection.nodes.length||connection.nodes.length>limit||connection.pageInfo?.hasNextPage!==false)throw Error('incomplete readback');
  return connection.nodes;
}
function unique(nodes,key){
  const map=new Map();
  for(const node of nodes){
    const value=key(node);
    if(!id(value)||map.has(value))throw Error('ambiguous readback identity');
    map.set(value,node);
  }
  return map;
}
function issueSnapshot(connection){
  const rows=complete(connection,2000);
  const mapped=unique(rows,x=>x?.id);
  const numbers=new Set();
  for(const row of rows){
    if(row.state!=='OPEN'||!positive(row.number)||numbers.has(row.number)||typeof row.title!=='string'||typeof row.body!=='string')throw Error('invalid open issue snapshot');
    numbers.add(row.number);
  }
  return mapped;
}
function sameIssues(a,b){
  if(a.size!==b.size)return false;
  for(const [key,x] of a){
    const y=b.get(key);
    if(!y||x.number!==y.number||x.title!==y.title||x.body!==y.body||x.state!==y.state)return false;
  }
  return true;
}
export function buildBootstrapReceipt({identity,config,before,after,project,items}={}){
  if(!identity||!positive(identity.repositoryId)||!id(identity.repositoryNodeId)||!id(identity.projectId)||!digest(identity.configDigest)||!sha(identity.runtimeSha)||!sha(identity.workflowBlobSha)||!positive(identity.runId)||!positive(identity.runAttempt)||!sha(identity.headSha))throw Error('invalid producer identity');
  if(!isBootstrapEnabled(config)||config.project.linkRepository===false||config.project.importOpenIssues===false||config.project.createBoardView===false)throw Error('full bootstrap required');
  const expected=issueSnapshot(before), observed=issueSnapshot(after);
  if(!sameIssues(expected,observed))throw Error('open issue snapshot changed');
  if(project?.id!==identity.projectId)throw Error('project identity mismatch');
  const repositories=unique(complete(project.repositories),x=>x?.id);
  if(!repositories.has(identity.repositoryNodeId))throw Error('repository linkage missing');
  const views=complete(project.views);
  unique(views,x=>x?.id);
  const boards=views.filter(x=>normalize(x.name)===normalize(config.bootstrap?.boardViewName||'AppFactory Board'));
  if(boards.length!==1||boards[0].layout!=='BOARD_LAYOUT')throw Error('board missing or ambiguous');
  const fields=complete(project.fields);
  unique(fields,x=>x?.id);
  const definitions=bootstrapFieldDefinitions(config,[...expected.values()]);
  const desiredFields=new Map();
  for(const definition of definitions){
    const matching=fields.filter(x=>x.name===definition.name);
    if(matching.length!==1||matching[0].__typename!=='ProjectV2SingleSelectField'||!Array.isArray(matching[0].options)||matching[0].options.length>50)throw Error('field missing or ambiguous');
    const field=matching[0];
    unique(field.options,x=>x?.id);
    const options=unique(field.options,x=>normalize(x?.name));
    for(const option of definition.options)if(!options.has(normalize(option.name)))throw Error('required option missing');
    if(desiredFields.has(definition.key))throw Error('duplicate configured field');
    desiredFields.set(definition.key,{field,options});
  }
  if(new Set([...desiredFields.values()].map(x=>x.field.id)).size!==desiredFields.size)throw Error('configured field aliases overlap');
  const allItems=complete(items,10000);
  unique(allItems,x=>x?.id);
  const imported=new Map();
  for(const item of allItems){
    const key=item?.content?.id;
    if(!expected.has(key))continue;
    if(imported.has(key)||item.isArchived!==false||item.content.__typename!=='Issue')throw Error('ambiguous or archived issue item');
    imported.set(key,item);
  }
  if(imported.size!==expected.size)throw Error('backlog import incomplete');
  for(const [key,issue] of expected){
    const values=complete(imported.get(key).fieldValues);
    const actual=unique(values.filter(x=>x?.field?.id&&x.__typename==='ProjectV2ItemFieldSingleSelectValue'),x=>x.field.id);
    const desired={...issueMetadata(issue,config),status:config.statusTransitions.issueOpened};
    for(const [name,value] of Object.entries(desired)){
      if(!value||!desiredFields.has(name))continue;
      const {field,options}=desiredFields.get(name);
      const option=options.get(normalize(value));
      if(!option||actual.get(field.id)?.optionId!==option.id)throw Error('imported issue field mismatch');
    }
  }
  return {version:1,repositoryId:identity.repositoryId,repositoryNodeId:identity.repositoryNodeId,projectId:identity.projectId,configDigest:identity.configDigest,runtimeSha:identity.runtimeSha,workflowBlobSha:identity.workflowBlobSha,runId:identity.runId,runAttempt:identity.runAttempt,headSha:identity.headSha,phases:{repositoryLinked:true,schemaReconciled:true,backlogImported:true,boardEnsured:true,finalReadback:true},openIssuesExpected:expected.size,openIssuesImported:imported.size};
}

// A trusted adapter supplies provider readbacks. No proof on errors or partial success.
export async function produceBootstrapReceipt({identity,config,readOpenIssues,bootstrap,readProject,readItems,emit}){
  if(!isBootstrapEnabled(config)||config.project.linkRepository===false||config.project.importOpenIssues===false||config.project.createBoardView===false)throw Error('full bootstrap required');
  if([readOpenIssues,bootstrap,readProject,readItems,emit].some(x=>typeof x!=='function'))throw Error('incomplete producer adapter');
  const before=await readOpenIssues();
  issueSnapshot(before);
  await bootstrap(before.nodes);
  const project=await readProject();
  const items=await readItems(before.nodes.map(x=>x.id));
  const after=await readOpenIssues();
  const receipt=buildBootstrapReceipt({identity,config,before,after,project,items});
  await emit(JSON.stringify(receipt));
  return receipt;
}
