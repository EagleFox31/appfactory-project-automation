// Read-only evidence reconciliation; a merged PR is not acceptance evidence.
export function reconcileIssueEvidence(issues, pulls, repository) {
  const open = new Map(issues.filter(i => i.state === 'OPEN').map(i => [i.number, i]));
  const findings = new Map();
  for (const pr of pulls) {
    if (pr.state !== 'MERGED' || pr.baseRefName !== pr.defaultBranch) continue;
    const links = new Map();
    for (const issue of pr.closingIssuesReferences?.nodes ?? []) {
      if (issue.repository?.nameWithOwner === repository) links.set(issue.number, 'closing-reference');
    }
    // Text references are advisory only. Ignore qualified cross-repo references.
    const text = (pr.title ?? '') + '\n' + (pr.body ?? '');
    for (const match of text.matchAll(/(?:^|[\s(])#([1-9]\d*)\b/g)) {
      const n = Number(match[1]);
      if (!links.has(n)) links.set(n, 'text-reference');
    }
    for (const [number, relationship] of links) {
      if (!open.has(number)) continue;
      const issue = open.get(number);
      const row = findings.get(number) ?? { number, pendingTasks: (issue.body ?? '').split(/\r?\n/).filter(line => /^\s*[-*+]\s+\[ \]/.test(line)).length, prs: [] };
      row.prs.push({ number: pr.number, relationship });
      findings.set(number, row);
    }
  }
  return [...findings.values()].sort((a,b) => a.number-b.number).map(row => ({...row, prs: row.prs.sort((a,b) => a.number-b.number)}));
}

export function formatIssueEvidence(findings, { incomplete = false } = {}) {
  const lines = ['## Issue reconciliation (read-only)', '', incomplete ? 'Partial scan: pagination limit or truncated closing references. Do not infer absence of evidence.' : 'Scan completed within configured bounds.', '', 'Merged PRs are candidates for review, never proof of deployment or acceptance. No issue is closed by this report.', '', '| Open issue | Merged PR evidence | Unchecked Markdown tasks |', '| --- | --- | ---: |'];
  for (const row of findings) lines.push('| #' + row.number + ' | ' + row.prs.map(pr => '#' + pr.number + ' (' + pr.relationship + ')').join(', ') + ' | ' + row.pendingTasks + ' |');
  if (!findings.length) lines.push('| — | No matching evidence in this scan | — |');
  return lines.join('\n') + '\n';
}
