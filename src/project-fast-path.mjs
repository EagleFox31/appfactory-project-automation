/** Read-only eligibility planner. A candidate is NOT authorization to skip bootstrap. */
function assessFastPath(input) {
  const fallback = reason => ({decision:"serialized-bootstrap",reason});
  if (!input || input.optIn !== true) return fallback("not-opted-in");
  if (input.eventName !== "issues" || !["opened","reopened","edited","closed"].includes(input.action)) return fallback("unsupported-event");
  if (input.bootstrapEnabled !== true || input.liveIssueVerified !== true || input.snapshotComplete !== true) return fallback("incomplete-live-evidence");
  const {project,repository,proof,configDigest,definitions}=input;
  const validId=x=>typeof x==="string"&&x.trim().length>0;
  if (!validId(project?.id)||!validId(repository?.id)||!(/^[a-f0-9]{64}$/.test(configDigest??""))) return fallback("invalid-identity");
  // A proof must originate in the trusted orchestration layer after a completed
  // bootstrap; the event payload, board existence, or user metadata is not proof.
  if (proof?.verified!==true||proof?.complete!==true||proof.projectId!==project.id||proof.repositoryId!==repository.id||proof.configDigest!==configDigest) return fallback("bootstrap-proof-missing-or-stale");
  if (!Array.isArray(project.repositories?.nodes)||!project.repositories.nodes.some(x=>x?.id===repository.id)) return fallback("repository-not-linked");
  if (!validId(input.boardName)||!Array.isArray(project.views?.nodes)) return fallback("board-unverified");
  const norm=x=>String(x??"").trim().toLowerCase();
  const boards=project.views.nodes.filter(x=>norm(x?.name)===norm(input.boardName));
  if (boards.length!==1||!validId(boards[0].id)||boards[0].layout!=="BOARD_LAYOUT") return fallback("board-unverified");
  if (!Array.isArray(definitions)||definitions.length===0||!Array.isArray(project.fields?.nodes)) return fallback("schema-unverified");
  const fieldNames=new Set();
  for(const definition of definitions){
    if (!validId(definition?.name)||fieldNames.has(definition.name)||!Array.isArray(definition.options)||!definition.options.length||definition.options.length>50) return fallback("invalid-definition");
    fieldNames.add(definition.name);
    const matches=project.fields.nodes.filter(x=>x?.name===definition.name);
    if(matches.length!==1||matches[0].__typename!=="ProjectV2SingleSelectField"||!validId(matches[0].id)||!Array.isArray(matches[0].options))return fallback("field-missing-or-ambiguous");
    const options=matches[0].options;
    const ids=new Set(),names=new Set();
    if(options.length>50)return fallback("invalid-options");
    for(const o of options){
      if(!validId(o?.id)||!validId(o?.name)||ids.has(o.id)||names.has(norm(o.name)))return fallback("invalid-options");
      ids.add(o.id);names.add(norm(o.name));
    }
    const desired=new Set();
    for(const o of definition.options){
      if(!validId(o?.name)||desired.has(norm(o.name)))return fallback("invalid-definition");
      desired.add(norm(o.name));
      if(!names.has(norm(o.name)))return fallback("option-missing");
    }
  }
  return {decision:"item-sync-candidate",reason:"live-schema-and-bootstrap-proof-match"};
}
export {assessFastPath};
