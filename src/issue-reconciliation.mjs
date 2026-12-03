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

// Collect repository evidence using an injected read-only GraphQL client.
// Bounds are explicit; an incomplete scan is never treated as a clean backlog.
export async function collectIssueEvidence(graphql, repository, knownIssues) {
  const [owner, name, ...extra] = repository.split('/');
  if (!owner || !name || extra.length) throw new Error('Invalid repository.');
  const issues = knownIssues ? [...knownIssues] : [];
  let incomplete = false;
  if (!knownIssues) {
    let after = null;
    for (let page = 0; page < 20; page++) {
      const result = await graphql(`query OpenIssueEvidence($owner: String!, $name: String!, $after: String) {
        repository(owner: $owner, name: $name) {
          issues(first: 100, after: $after, states: OPEN) {
            nodes { number state body }
            pageInfo { hasNextPage endCursor }
          }
        }
      }`, {owner, name, after});
      const c = result.repository?.issues;
      if (!c || !Array.isArray(c.nodes) || !c.pageInfo) throw new Error('Open issue evidence unavailable.');
      issues.push(...c.nodes);
      if (!c.pageInfo.hasNextPage) break;
      if (page === 19) { incomplete = true; break; }
      if (!c.pageInfo.endCursor || c.pageInfo.endCursor === after) throw new Error('Issue pagination did not advance.');
      after = c.pageInfo.endCursor;
    }
  }
  const pulls = [];
  let after = null;
  let defaultBranch;
  for (let page = 0; page < 20; page++) {
    const result = await graphql(`query MergedEvidence($owner: String!, $name: String!, $after: String) {
      repository(owner: $owner, name: $name) {
        defaultBranchRef { name }
        pullRequests(first: 25, after: $after, states: MERGED, orderBy: {field: UPDATED_AT, direction: DESC}) {
          nodes {
            number state baseRefName title body
            closingIssuesReferences(first: 50) {
              nodes { number repository { nameWithOwner } }
              pageInfo { hasNextPage }
            }
          }
          pageInfo { hasNextPage endCursor }
        }
      }
    }`, {owner, name, after});
    const r = result.repository;
    const c = r?.pullRequests;
    if (!r?.defaultBranchRef?.name || !c || !Array.isArray(c.nodes) || !c.pageInfo) throw new Error('Merged PR evidence unavailable.');
    if (defaultBranch && defaultBranch !== r.defaultBranchRef.name) throw new Error('Default branch changed during scan.');
    defaultBranch = r.defaultBranchRef.name;
    for (const pr of c.nodes) {
      incomplete ||= Boolean(pr.closingIssuesReferences?.pageInfo?.hasNextPage);
      pulls.push({...pr, defaultBranch});
    }
    if (!c.pageInfo.hasNextPage) break;
    if (page === 19) { incomplete = true; break; }
    if (!c.pageInfo.endCursor || c.pageInfo.endCursor === after) throw new Error('Merged PR pagination did not advance.');
    after = c.pageInfo.endCursor;
  }
  return { findings: reconcileIssueEvidence(issues, pulls, repository), incomplete, issueCount: issues.length, pullCount: pulls.length };
}
