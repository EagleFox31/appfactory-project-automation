import {readIssueEvidence} from './issue-evidence-reader.mjs';

// Bounded, read-only enrichment of the existing candidate report.
// An advisory PR link is not an accepted criterion. No approval is inferred.
export async function enrichReconciliationCandidates(client, repository, scan, {limit=5}={}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10) throw new Error('Invalid enrichment limit.');
  const findings=Array.isArray(scan?.findings)?scan.findings:[];
  const rows=[];
  for (const finding of findings.slice(0,limit)) {
    const requested=[...new Set(finding.prs.map(pr=>pr.number))];
    if (requested.length>50) {
      rows.push({issue:finding.number,decision:'blocked',reason:'PR_REFERENCE_LIMIT',facts:[]});
      continue;
    }
    try {
      const evidence=await readIssueEvidence(client,repository,finding.number,{pullRequests:requested});
      const reasons=['ACCEPTANCE_AUTHORITY_NOT_VERIFIED','CI_AND_DEPLOYMENT_PROOFS_NOT_COLLECTED','APPLY_DISABLED'];
      if (!evidence.complete || scan.incomplete) reasons.push('EVIDENCE_INCOMPLETE');
      if (evidence.issue.state!=='OPEN') reasons.push('ISSUE_NO_LONGER_OPEN');
      if (finding.pendingTasks===0) reasons.push('NO_UNCHECKED_TASKS_NOT_ACCEPTANCE');
      if (finding.prs.every(pr=>pr.relationship==='text-reference')) reasons.push('ADVISORY_LINKS_ONLY');
      rows.push({issue:finding.number,decision:'blocked',reasons,revision:evidence.revision,
        facts:evidence.facts.map(f=>({id:f.id,merged:f.merged,defaultBranch:f.defaultBranch,exactRevision:f.exactRevision})),
        unavailable:evidence.unavailable.map(f=>f.id),stable:evidence.stable});
    } catch {
      rows.push({issue:finding.number,decision:'blocked',reason:'EVIDENCE_READ_FAILED',facts:[]});
    }
  }
  return {rows,limited:findings.length>limit,incomplete:scan.incomplete===true||findings.length>limit||rows.some(r=>r.reason||!r.stable||r.unavailable?.length)};
}

export function formatReconciliationDryRun(result) {
  const lines=['## Evidence dry-run (no writes)','',
    'No issue is authorized for modification or closure. CI, deployment and independent criterion acceptance are not established by this scan.',''];
  if (result.incomplete) lines.push('Partial evidence enrichment: unavailable facts or scan limits.','');
  if (result.limited) lines.push('Candidate limit reached; remaining issues were not enriched.','');
  for (const row of result.rows) {
    lines.push('### Issue #'+row.issue+' — blocked','');
    for (const fact of row.facts) lines.push('- PR #'+fact.id+': merged='+fact.merged+', default branch='+fact.defaultBranch+', exact current revision='+fact.exactRevision);
    if (row.unavailable?.length) lines.push('- Unavailable PR facts: '+row.unavailable.map(n=>'#'+n).join(', '));
    lines.push('- Reasons: '+(row.reasons??[row.reason]).join(', '),'');
  }
  if (!result.rows.length) lines.push('No candidate to enrich.','');
  return lines.join('\n')+'\n';
}
