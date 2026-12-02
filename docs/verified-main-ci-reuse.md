# Verified reuse of PR validation on main

Opt-in complement to Impact-Aware CI. PRs still execute normal gates; the proof job records the exact synthetic merge checkout SHA, tree, base and head in a short-lived artifact. On a push to the default branch, reuse is allowed only for one associated merged same-repository PR with the exact final merge SHA, unchanged immediate parent, identical tested tree, a successful caller CI run completed before merge, matching run attempt, and successful named summary/proof jobs. Workflow policy changes under .github, direct pushes, forks, manual runs, expired artifacts, missing API permissions or any ambiguous evidence fall back to ordinary CI. Rebase pushes with several commits fall back. Never skip independent deployment, security, or release gates.

Consumers must pin both reusable workflow and runtime to the same reviewed SHA; their CI must use the default synthetic merge checkout on PRs, not a custom ref; the final summary must fail if an impacted gate fails or is cancelled. Do not enable for workflows using untrusted code with privileged tokens or ref-sensitive test/deploy behavior. Treat CI policy and same-repo branches as trusted, reviewed configuration. The proof job needs read-only contents/actions/pull-requests permissions and does not run consumer code. The existing impact workflow is unchanged.

Example caller (adapt summary check to your existing required check):

```yaml
jobs:
  merge-proof:
    permissions:
      contents: read
      actions: read
      pull-requests: read
    uses: EagleFox31/appfactory-project-automation/.github/workflows/reusable-merge-ci-proof.yml@REVIEWED_SHA
    with:
      appfactory_ref: REVIEWED_SHA
      workflow_path: .github/workflows/ci.yml
      summary_job: validate
  impact:
    needs: merge-proof
    if: ${{ always() && needs.merge-proof.outputs.reuse != 'true' }}
    uses: EagleFox31/appfactory-project-automation/.github/workflows/reusable-impact-analysis.yml@REVIEWED_SHA
    with:
      appfactory_ref: REVIEWED_SHA
      mode: ${{ github.event_name == 'workflow_dispatch' && 'all' || 'auto' }}
  # Existing gate jobs depend on impact as before.
```

The existing terminal check must depend on merge-proof, impact and all required gates: accept reuse only when merge-proof succeeded and impact/gates were skipped; otherwise require ordinary successful impact and all required gates. Preserve required check names. Initial adoption changes CI policy, so the first merge deliberately does not reuse. Validate a real subsequent PR/merge and a direct push before broad rollout. This is evidence reuse, not a claim that a commit with a matching message was tested. A skipped CI is not a deployment receipt.
