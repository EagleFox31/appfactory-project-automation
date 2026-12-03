# GitHub evidence source reader

The shared GitHub REST client now exposes GET-only repository-scoped endpoints for issue, branch, pull request, workflow run, deployment and latest deployment status records. The reader collects explicitly requested numeric IDs (maximum 50 per type), verifies repository identity, checks exact revision matches, distinguishes prior merged revisions from current head, and rechecks the issue and branch at the end. Missing or inaccessible facts are reported, not guessed.

This is a factual-source adapter, not the trusted semantic acceptance adapter. A green arbitrary workflow is not necessarily product CI, and a successful deployment status does not prove a feature's acceptance. Even a complete collection returns blocked and acceptanceAuthority=not-verified. A later reviewed policy must bind required workflow identities, environment, criterion-specific tests, exact approved record and authenticated review provenance before passing facts to planAcceptance. Existing issue text is not an authority.

## Pilot observations

On 2026-12-03 the live GitHub connector confirmed SEO Monitor main at 2458c60d4ed7255db02747df7aff4d8ee73b50b2, and workflow run 47091900973 at the same SHA, completed successfully with workflow path .github/workflows/project-automation.yml and event workflow_dispatch. This proves the audit workflow, not product CI. PRs #19 and #23 are merged but on earlier revisions. Deployment endpoints were not available through the connector; no deployment/acceptance assertion is made. The new adapter has fixture-based tests and is not yet wired into the live workflow or apply mode.
