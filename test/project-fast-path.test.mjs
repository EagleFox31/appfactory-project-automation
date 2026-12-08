import test from 'node:test';
import {assessFastPath} from '../src/project-fast-path.mjs';
function fixture(){
  const digest="a".repeat(64);
  return {optIn:true,eventName:"issues",action:"edited",bootstrapEnabled:true,liveIssueVerified:true,snapshotComplete:true,
    project:{id:"P",repositories:{nodes:[{id:"R"}]},views:{nodes:[{id:"B",name:"AppFactory Board",layout:"BOARD_LAYOUT"}]},
      fields:{nodes:[{id:"F",name:"Status",__typename:"ProjectV2SingleSelectField",options:[{id:"O1",name:"Backlog"},{id:"O2",name:"Done"}]},
        {id:"G",name:"Phase",__typename:"ProjectV2SingleSelectField",options:[{id:"O3",name:"Build"},{id:"O4",name:"Verify"}]}]}},
    repository:{id:"R"},proof:{verified:true,complete:true,projectId:"P",repositoryId:"R",configDigest:digest},configDigest:digest,boardName:"AppFactory Board",
    definitions:[{name:"Status",options:[{name:"Backlog"},{name:"Done"}]},{name:"Phase",options:[{name:"Build"}]}]};
}
function checks(){
  const eq=(x,y)=>{if(x!==y)throw Error(`expected ${y}, got ${x}`);};
  for(const action of ["opened","reopened","edited","closed"]){const f=fixture();f.action=action;eq(assessFastPath(f).decision,"item-sync-candidate");}
  const f=fixture();f.definitions[1].options[0].name=" build ";eq(assessFastPath(f).decision,"item-sync-candidate");
  const negatives=[
    [x=>x.optIn=false,"not-opted-in"],
    [x=>x.eventName="pull_request_target","unsupported-event"],
    [x=>x.action="deleted","unsupported-event"],
    [x=>x.bootstrapEnabled=false,"incomplete-live-evidence"],
    [x=>x.liveIssueVerified=false,"incomplete-live-evidence"],
    [x=>x.snapshotComplete=false,"incomplete-live-evidence"],
    [x=>x.configDigest="b".repeat(64),"bootstrap-proof-missing-or-stale"],
    [x=>x.proof=null,"bootstrap-proof-missing-or-stale"],
    [x=>x.proof.verified=false,"bootstrap-proof-missing-or-stale"],
    [x=>x.proof.complete=false,"bootstrap-proof-missing-or-stale"],
    [x=>x.proof.projectId="other","bootstrap-proof-missing-or-stale"],
    [x=>x.proof.repositoryId="other","bootstrap-proof-missing-or-stale"],
    [x=>x.project.repositories.nodes=[],"repository-not-linked"],
    [x=>x.project.views.nodes=[],"board-unverified"],
    [x=>x.project.views.nodes[0].layout="TABLE_LAYOUT","board-unverified"],
    [x=>x.project.views.nodes.push({...x.project.views.nodes[0],id:"B2"}),"board-unverified"],
    [x=>x.definitions=[],"schema-unverified"],
    [x=>x.project.fields.nodes.pop(),"field-missing-or-ambiguous"],
    [x=>x.project.fields.nodes[0].__typename="ProjectV2Field","field-missing-or-ambiguous"],
    [x=>x.project.fields.nodes.push({...x.project.fields.nodes[0],id:"F2"}),"field-missing-or-ambiguous"],
    [x=>x.definitions[1].options.push({name:"New phase"}),"option-missing"],
    [x=>x.project.fields.nodes[0].options[0].id="","invalid-options"],
    [x=>x.project.fields.nodes[0].options[1].id="O1","invalid-options"],
    [x=>x.project.fields.nodes[0].options[1].name=" BACKLOG ","invalid-options"],
    [x=>x.definitions[1].options.push({name:"BUILD"}),"invalid-definition"],
    [x=>x.definitions.push(x.definitions[0]),"invalid-definition"]
  ];
  for(const [mutate,reason] of negatives){const x=fixture();mutate(x);const got=assessFastPath(x);eq(got.decision,"serialized-bootstrap");eq(got.reason,reason);}
  return {nominal:5,negative:negatives.length};
}
test('conservative project fast-path decision matrix',()=>checks());
