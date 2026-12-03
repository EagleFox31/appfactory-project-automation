import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconcileIssueEvidence, formatIssueEvidence } from '../src/issue-reconciliation.mjs';
const repo = 'org/repo';
const issues = [{number:1,state:'OPEN',body:'- [ ] acceptance\n- [x] built'}, {number:2,state:'CLOSED'}, {number:3,state:'OPEN'}, {number:4,state:'OPEN'}];
const pr = {number:10,state:'MERGED',baseRefName:'main',defaultBranch:'main',title:'Ref #1 and org/other#3',body:'See #2 and #4',closingIssuesReferences:{nodes:[{number:1,repository:{nameWithOwner:repo}},{number:3,repository:{nameWithOwner:'other/repo'}}]}};
test('reports only open same-repository issues, prioritizes structured evidence', () => {
  assert.deepEqual(reconcileIssueEvidence(issues,[pr],repo), [
    {number:1,pendingTasks:1,prs:[{number:10,relationship:'closing-reference'}]},
    {number:4,pendingTasks:0,prs:[{number:10,relationship:'text-reference'}]}
  ]);
});
test('unmerged and non-default-branch PRs never qualify', () => {
  assert.deepEqual(reconcileIssueEvidence(issues,[{...pr,state:'OPEN'},{...pr,baseRefName:'dev'}],repo),[]);
});
test('incomplete scan is explicit and report cannot assert completion', () => {
  const report = formatIssueEvidence([], {incomplete:true});
  assert.match(report,/Partial scan/);
  assert.match(report,/No issue is closed/);
});
