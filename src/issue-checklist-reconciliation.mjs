import { issueBodyDigest, planAcceptance } from './issue-acceptance.mjs';

// Only explicit, unique criterion markers are machine-editable.
// Legacy Markdown lists remain manual; no text similarity or PR mention
// can establish a mapping between an acceptance proof and a checkbox.
const marker = /^(\s*[-*+]\s+\[)([ xX])(\]\s+.*?\s+<!--\s*appfactory-criterion:([A-Za-z0-9][A-Za-z0-9_.-]{0,79})\s*-->\s*)$/;
const markerHint = /<!--\s*appfactory-criterion\s*:/i;

export function planChecklistReconciliation(record, observed, options) {
  const gate = planAcceptance(record, observed, options);
  const body = observed?.issue?.body;
  const blocked = new Set(gate.reasons);
  if (gate.decision !== 'eligible-for-review' || typeof body !== 'string') {
    return {decision:'blocked', reasons:[...blocked].sort(), changes:[]};
  }
  const parts = body.split(/(\r\n|\n|\r)/);
  const entries = new Map();
  let fenced = false;
  let fenceChar = '';
  let fenceSize = 0;
  for (let i=0;i<parts.length;i+=2) {
    const line = parts[i];
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (!fenced) { fenced = true; fenceChar = fence[1][0]; fenceSize = fence[1].length; }
      else if (fence[1][0] === fenceChar && fence[1].length >= fenceSize && !fence[2].trim()) fenced = false;
      continue;
    }
    if (fenced) continue;
    if (!markerHint.test(line)) continue;
    const match = line.match(marker);
    if (!match || /^ {4}|^\t/.test(line)) { blocked.add('INVALID_CHECKLIST_MARKER'); continue; }
    const criterionId = match[4];
    if (entries.has(criterionId)) { blocked.add('DUPLICATE_CHECKLIST_MARKER'); continue; }
    entries.set(criterionId,{ index:i, match });
  }
  const ids = record.criteria.map(c=>c.id);
  // Partial, explicitly approved records may update a subset; full closure
  // still requires every marked criterion and forbids unmarked tasks.
  const partial=record.scope==='partial' && record.closeIssue!==true;
  if ((!partial && entries.size !== ids.length) || !ids.every(id=>entries.has(id))) blocked.add('CHECKLIST_CRITERIA_MISMATCH');
  if(record.closeIssue===true){
    for(let i=0;i<parts.length;i+=2){
      if(/\[[ xX]\]/.test(parts[i]) && ![...entries.values()].some(e=>e.index===i)) blocked.add('UNMAPPED_CHECKLIST_TASK');
    }
  }
  if (blocked.size) return {decision:'blocked',reasons:[...blocked].sort(),changes:[]};
  const changes = [];
  for (const id of ids) {
    const {index,match} = entries.get(id);
    if (match[2] !== ' ') continue;
    parts[index] = match[1]+'x'+match[3];
    changes.push({criterionId:id,line:index/2+1});
  }
  const proposedBody=parts.join('');
  return {decision:changes.length?'eligible-for-review':'no-change',reasons:[],changes,
    expectedBodySha256:issueBodyDigest(body),expectedUpdatedAt:observed.issue.updatedAt,
    proposedBodySha256:issueBodyDigest(proposedBody),proposedBody};
}
