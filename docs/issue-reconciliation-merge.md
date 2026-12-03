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

## Resume after runner interruption

On rerun, an exact trusted full-close delivery whose issue currently is completed and still opted in returns `project-resync` with its issue number. This is a convergence signal, not a claim that the original write succeeded or that the checklist was written by this runner. It performs no issue PATCH and can recover even if main advanced. All historical PR, CI, immutable record and maintainer checks still apply; malformed records, partial deliveries, not-planned closures and missing opt-in never produce recovery. New issue mutations still require current main and exact original issue snapshot. The existing downstream Project sync re-reads issue state before applying fields.

GitHub reruns retain the original SHA and reusable workflow pin; retry failed jobs or the full workflow using the already deployed revision. An older run pinned before this capability cannot acquire the new code by rerun; use existing explicit issue-number Project resync in that case. No polling, new workflow, durable queue or background retry is introduced here. The scope is safe resumption when a rerun actually occurs, not guaranteed unattended recovery. References: https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs ; https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow ; https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/ .

## Operational runbook — final rollout (2026-12-03)

The first rollout qualified automatic checklist and completed-state closure on SEO Monitor issue #71 (workflow run 47153304654), then replay of the completed-state Project convergence path without an issue write (run 47162363241). The second observation did not simulate a killed runner. Existing consumers use the same pinned runtime; routine merges without an immutable reconciliation record must skip.

### Delayed delivery and advanced main

Keep MAIN_ADVANCED fail-closed for any new issue mutation. A successful CI for an older commit, or even proof of ancestry, does not prove that a later commit has preserved the implementation or its acceptance criteria. GitHub reruns use the original SHA/ref (https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs). Do not use a rerun or a green unrelated CI as authorization to close on stale evidence.

1. Inspect the failed workflow's JSON summary. For MAIN_ADVANCED, leave the issue open. Check current default-branch SHA, actual implementation and acceptance criteria, including potential reverts or incompatible changes. Use current CI and relevant targeted tests.
2. If the implementation remains valid, prepare a reviewed reconciliation-only delivery PR from current main. Reference the existing issue with Refs #N, obtain its current body and updated_at, recompute SHA-256 from the exact body, and create a new immutable PR-specific record using the existing schema. Do not modify/reuse the previous record; do not reopen an already completed issue merely to rerun closure.
3. Only an authorized maintainer's merge and successful exact main CI may authorize the new record. Inspect both writer result and downstream Project job. If main advances again, stop rather than force the write. If the original implementation was reverted, correct the implementation first.
4. If the issue is already completed and opted in, a qualified project-resync can reconcile live Project state without modifying the issue. For historical runs using old pins, use the existing explicit issue-number sync instead.

### Operational exit criteria and limitations

A PR merge, green CI, and Project status are distinct observations. A consumer is promoted only after CI and post-merge workflow checks. A successful no-record run establishes wiring, not end-to-end closure of a new issue in that repository. Maintain implementation-only scope; deployment and operational acceptance remain separate. The native queue is bounded, does not guarantee eventual delivery, and the final read/PATCH race is not atomic. Do not report exactly-once semantics or autonomous recovery. A failed or evicted event is a visible exception requiring the reviewed recovery above, not a reason for blind writes or scheduled retries.

No additional infrastructure or scheduled job is required. This procedure closes the rollout scope while retaining documented residual risks.
