# Apply issue reconciliation

The existing pure planning, GitHub evidence reader and independent review authorization are now connected to a real bounded GitHub issue PATCH. The reusable apply workflow is opt-in; callers must pin this runtime and give only the listed permissions.

## Trusted inputs

Commit .github/issue-reconciliation-policy.json on the protected default branch: repository (exact owner/name), reviewerIds (numeric GitHub user IDs), ciWorkflow (exact .github/workflows/CI file path), deploymentEnvironment (exact GitHub deployment environment). No policy from the approval PR is trusted.

Open a same-repository, non-draft approval PR with .appfactory/issue-reconciliation.json at its head. Do not merge this approval PR before applying. Record fields: version:1, repository, issue, issueBodySha256, issueUpdatedAt, revision (exact current default branch SHA), scope ("partial" or "full"), closeIssue (boolean), criteria (unique IDs matching appfactory-criterion markers, status:"passed", evidence:["implementation","ci","deployment","acceptance"]), proofRefs:{pullRequest,workflowRun,deployment} (positive IDs). The delivery PR must have merged at the exact revision, main push CI must succeed at that SHA on the policy workflow, and the latest deployment status must succeed in the policy environment. The independent reviewer attests the mapping of these proofs to each criterion and actual acceptance, not just a generic code review.

Run mode plan, then an allowed independent human reviewer approves the exact approval PR head with body "AppFactory checklist approval: <digest from plan>". Run mode apply or wire an approved-review event to the existing project automation workflow. The runtime re-reads all proof sources, verifies exact review and issue snapshot, writes only marked boxes, and closes only explicitly approved full records with no remaining or unmapped checklist tasks. It confirms the write by reading the issue again. Partial records leave the issue open.

GitHub Actions GITHUB_TOKEN edits generally do not trigger another workflow. After a confirmed apply, pass the issue_number output to the existing Project synchronization path (manual issue-number input or an explicitly wired caller). The normal merged-PR Project path now consults live issue state rather than treating a merge as Done. No automatic consumer rollout is included here; a pilot with real verified deployment and acceptance is required.

Limitations: REST issue PATCH has no documented atomic compare-and-swap; repository concurrency serializes applies but does not eliminate human edits or review dismissal between the final read and write. Never blindly retry an unconfirmed write. Legacy unmarked tasks remain manual; no deployments or acceptance are fabricated.
