# Merge-driven issue reconciliation (implementation only)

Opt in via protected default-branch policy mergeDrivenImplementation:true, reviewerIds (allowed maintainer numeric IDs), exact repository and ciWorkflow. A successful push CI run on main reads the exact immutable commit diff. It discovers exactly one newly added reconciliation record, then retrieves that PR directly and verifies its merge SHA, repository and base branch. No PR association index is needed. Large/truncated, ambiguous or reused records fail closed. The actual merging user must be allowlisted. A PR without a reconciliation record is ignored. No PR code is executed by the writer.

For an implementation-only issue, add the standalone marker `<!-- appfactory-reconciliation: implementation -->` and mark its criteria using existing appfactory-criterion IDs. In the delivery PR, add `.appfactory/reconciliation/pr-<PR number>.json` containing version:1, repository, pr, issue, issueBodySha256, issueUpdatedAt, evidenceMode:"implementation", scope:"partial" or "full", closeIssue:boolean, criteria:[criterion IDs]. Exact record bytes must be present on the PR head and merge commit. Use Refs #N instead of native Closes #N when closure must await successful main CI. Maintainer merge approves the recorded implementation scope; it is not an assertion of deployment.

The runtime reuses the checklist planner and existing bounded writer. Full scope requires all criteria and no unmapped tasks; partial scope leaves the issue open. Main advancement or issue edit blocks stale writes. The deployment/operational acceptance route remains strict and separate. No automatic consumer activation until the existing workflow calls this runtime on successful main CI; explicitly resync the confirmed issue through existing Project automation. The GitHub REST race between final read and PATCH cannot be entirely eliminated. Unconfirmed writes must not be retried blindly.

## Reliability and remaining limits (2026-12-03)

Use native GitHub Actions `queue: max` for the serialized repository write lane (100 pending, not an unlimited durable queue). Ordinary merges still skip; an advanced main revision still blocks a new issue mutation. On a transport/5xx failure after PATCH, perform one exact readback of issue identity, proposed SHA-256, target state and completed reason where applicable. If confirmed, emit the same successful outcome and synchronize the Project. Otherwise fail visibly without another PATCH. Explicit client errors (including rate limits) do not initiate readback or retries.

References:
- GitHub Actions concurrency and limits: https://docs.github.com/en/actions/concepts/workflows-and-actions/concurrency ; https://docs.github.com/en/actions/reference/limits
- GitHub REST API best practices: https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api (conditional unsafe methods not generally supported).
- AWS Builders' Library, Making retries safe with idempotent APIs: https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/
- Ding Yuan et al., OSDI 2014, Simple Testing Can Prevent Most Critical Failures: https://www.eecg.toronto.edu/failureAnalysis/ (fault-handling tests; this is a targeted application, not proof of identical failure distributions).

This does not guarantee exactly-once semantics or recovery after a runner is killed between write and output. Replays of stale main commits remain blocked, queue overflow can cancel jobs, and the read/PATCH race persists. Operators can resync the actual issue state using the existing explicit issue-number workflow. Automatic cross-run recovery requires separate qualified work; never infer success from a failed run.
