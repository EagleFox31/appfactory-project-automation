import {assessFastPath} from './project-fast-path.mjs';
import {bootstrapFieldDefinitions,issueMetadata,normalize,isBootstrapEnabled} from './lib.mjs';
const id=x=>typeof x==='string'&&x.trim().length>0;
const complete=c=>Array.isArray(c?.nodes)&&c.totalCount===c.nodes.length&&c.pageInfo?.hasNextPage===false;
const issueKey=i=>JSON.stringify([i.id,i.number,i.state,i.title,i.body,i.updatedAt]);
function validIssue(i,eventIssue){
  return i?.id===eventIssue?.node_id&&Number.isSafeInteger(i.number)&&i.number>0&&i.number===eventIssue.number&&i.state==='OPEN'&&typeof i.title==='string'&&typeof i.body==='string'&&typeof i.updatedAt==='string'&&Number.isFinite(Date.parse(i.updatedAt));
}
function metadataPlan(config,issue,project,item){
  if(!complete(item.fieldValues))throw Error('item fields incomplete');
  const current=new Map();
  for(const value of item.fieldValues.nodes){
    if(value.__typename!=='ProjectV2ItemFieldSingleSelectValue')continue;
    if(!id(value.field?.id)||!id(value.optionId)||current.has(value.field.id))throw Error('ambiguous item field');
    current.set(value.field.id,value.optionId);
  }
  const plan=[];
  const names=new Set();
  for(const [key,name] of Object.entries(config.fields??{})){
    if(!name)continue;
    if(names.has(name))throw Error('overlapping configured fields');
    names.add(name);
  }
  const metadata=issueMetadata(issue,config);
  // Edited issues must never write Status. Unspecified metadata remains intact,
  // matching the legacy edited event contract.
  for(const key of ['priority','workType','phase','size']){
    const name=config.fields[key],value=metadata[key];
    if(!name||!value)continue;
    const matches=project.fields.nodes.filter(x=>x.name===name&&x.__typename==='ProjectV2SingleSelectField');
    if(matches.length!==1)throw Error('field missing');
    const field=matches[0];
    const options=field.options.filter(x=>normalize(x.name)===normalize(value));
    if(options.length!==1||!id(options[0].id)||!id(field.id))throw Error('option missing');
    if(current.get(field.id)!==options[0].id)plan.push({fieldId:field.id,optionId:options[0].id});
  }
  return plan;
}
function member(connection,issueId){
  if(!complete(connection))throw Error('incomplete item inventory');
  const matches=connection.nodes.filter(x=>x.content?.id===issueId);
  if(matches.length!==1||matches[0].isArchived!==false||matches[0].content.__typename!=='Issue'||!id(matches[0].id))throw Error('existing item required');
  return matches[0];
}
function schemaFingerprint(p){
  return JSON.stringify([p.id,p.repositories.nodes.map(x=>x.id).sort(),p.views.nodes.map(x=>[x.id,x.name,x.layout]).sort(),p.fields.nodes.map(x=>[x.id,x.name,x.__typename,(x.options??[]).map(o=>[o.id,o.name]).sort()]).sort()]);
}
export async function runEditedFastPath({config,eventName,event,repository,projectId,configDigest,collectProof,readIssue,readProject,readItems,writeField,recheckConfig}={}){
  const fallback=reason=>({decision:'fallback',reason});
  if(config?.project?.fastPath!==true||!isBootstrapEnabled(config)||eventName!=='issues'||event?.action!=='edited'||!id(event.issue?.node_id)||!Number.isSafeInteger(event.issue?.number)||event.issue.number<1)return fallback('not-eligible');
  let writes=0;
  try{
    const issue=await readIssue(event.issue.number);
    if(!validIssue(issue,event.issue))return fallback('live-issue-mismatch');
    const verified=await collectProof();
    if(!verified?.proof)return fallback('proof-unavailable');
    const project=await readProject();
    if(project?.id!==projectId||![project.repositories,project.fields,project.views].every(complete))return fallback('incomplete-project');
    const definitions=bootstrapFieldDefinitions(config,[issue]);
    const decision=assessFastPath({optIn:true,eventName,action:'edited',bootstrapEnabled:true,liveIssueVerified:true,snapshotComplete:true,project,repository,proof:verified.proof,configDigest,definitions,boardName:config.bootstrap?.boardViewName||'AppFactory Board'});
    if(decision.decision!=='item-sync-candidate')return fallback(decision.reason);
    const item=member(await readItems([issue.id]),issue.id);
    const plan=metadataPlan(config,issue,project,item);
    if(issueKey(await readIssue(issue.number))!==issueKey(issue)||!await recheckConfig())return fallback('issue-or-config-changed');
    // No schema, project, issue lifecycle, or membership mutation.
    for(const entry of plan){
      await writeField({projectId,itemId:item.id,...entry});
      writes++;
    }
    const finalIssue=await readIssue(issue.number);
    const finalProject=await readProject();
    if(![finalProject.repositories,finalProject.fields,finalProject.views].every(complete)||schemaFingerprint(project)!==schemaFingerprint(finalProject)||issueKey(finalIssue)!==issueKey(issue)||!await recheckConfig())return fallback('state-changed-after-write');
    const finalItem=member(await readItems([issue.id]),issue.id);
    if(finalItem.id!==item.id||metadataPlan(config,finalIssue,finalProject,finalItem).length!==0)return fallback('readback-mismatch');
    if(issueKey(await readIssue(issue.number))!==issueKey(issue)||!await recheckConfig())return fallback('state-changed-after-readback');
    return {decision:'done',reason:'metadata-converged',writes};
  }catch{
    // Partial metadata writes are idempotent and can be reconciled on the
    // serialized fallback. Never report success after an ambiguous response.
    return fallback(writes?'partial-write-reconcile':'unavailable-or-write-ambiguous');
  }
}

// An explicit workflow input AND trusted repository opt-in are required.
// A missing opt-in on an experimental fallback is an error, not permission to
// silently enter the legacy create/import path.
export function editedFallbackEnabled({input='false',config,eventName,event,executionMode,governanceMode,fastPathOnly,receiptPilot,manualIssueNumber}={}) {
  if(input==='false') return false;
  if(input!=='true'||config?.project?.fastPath!==true||eventName!=='issues'||event?.action!=='edited'||!['bootstrap','sync'].includes(executionMode)||governanceMode!=='off'||fastPathOnly!=='false'||receiptPilot!=='false'||manualIssueNumber) throw Error('Experimental edited fallback requires explicit compatible opt-in');
  return true;
}

export function assertUniqueFallbackProject(connection,title) {
  if(!complete(connection)) throw Error('Incomplete fallback Project inventory');
  const matches=connection.nodes.filter(project=>project?.title===title);
  if(matches.length!==1||!id(matches[0].id)) throw Error('Unique existing fallback Project required');
  return matches[0];
}
