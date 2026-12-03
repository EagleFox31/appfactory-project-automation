# Issue reconciliation

The existing manual full Project resync (workflow_dispatch with no issue number) produces a read-only evidence report in the Actions step summary. It reuses the existing Project credential and default-branch runtime, with no new token, cron, worker or Project.

The report enumerates open issues and up to 500 merged pull requests targeting the repository's current default branch. Structured same-repository closing references are stronger evidence than textual `#number` references, which can be ambiguous. It counts unchecked Markdown tasks as an advisory signal, not acceptance. Limits and failures are explicit. No issue or Project item is mutated by the reporting module.

Reviewers must reconcile criteria against the actual implementation, CI, deployment and acceptance evidence; retain remaining work, close only completed issues through the existing GitHub issue lifecycle, and let canonical Project sync update the board. Never equate merged with validated. No auto-close or cross-repository mutation in this increment.

Next increments: explicit versioned acceptance evidence, read-only scheduled audit using existing governance automation, approved apply mode with state recheck, idempotency and audit trail, then pilot and pinned consumer rollout. Do not introduce a parallel synchronization service.

## Read-only pilot mode

Call the existing reusable Project Automation workflow with `report_only: true` and matching immutable workflow/runtime revisions. The report uses the caller's built-in read-only GitHub token; it bypasses the Project broker, bootstrap, schema updates and item synchronization. Up to 2,000 open issues and 500 merged PRs are scanned, with explicit incomplete status. It never changes issue state or Project fields. Pilot acceptance requires a real consumer workflow run; text references remain advisory.

### Isolated reusable workflow boundary

Consumers granting only repository read permissions should call `.github/workflows/reusable-issue-reconciliation.yml` at an immutable reviewed revision, with the same `appfactory_ref`. Keep the existing consumer workflow and mutually exclusive manual dispatch conditions. The standalone reusable entrypoint shares the exact report collector and CLI; it declares no OIDC or Project write capability. The original mixed workflow also declares broker jobs, whose permissions may be validated before job conditions are evaluated. Do not grant additional permissions to the audit caller to work around startup validation. The earlier report_only input remains backward compatible for existing callers; use the isolated entrypoint for least privilege.
