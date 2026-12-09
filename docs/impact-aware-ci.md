# Impact-Aware CI

AppFactory Impact-Aware CI implements the RAIDER **Change-Impact-Driven CI/CD** principle:

```text
changed paths → impacted surfaces → required gates → selective execution
```

The goal is to keep the execution radius of CI/CD proportional to the actual impact radius of a change. A landing-only change should not rebuild a desktop binary; a documentation-only change should not publish a release; a shared contract change may legitimately fan out to several dependent surfaces.

## Consumer contract

A repository owns one declarative file, normally:

```text
.github/appfactory-impact.json
```

The reusable AppFactory workflow reads that file and exposes JSON outputs that downstream jobs can use.

Example:

```json
{
  "version": 1,
  "fallback": "all",
  "ignorePaths": ["README.md", "docs/**"],
  "surfaces": {
    "shared-contracts": {
      "paths": ["packages/contracts/**"],
      "gates": []
    },
    "landing": {
      "paths": ["apps/landing/**"],
      "gates": ["landing-ci", "pages"]
    },
    "desktop": {
      "paths": ["src/**", "src-tauri/**"],
      "gates": ["frontend", "rust", "security", "windows-installer"],
      "dependsOn": ["shared-contracts"]
    },
    "release": {
      "paths": [".release-please-manifest.json", "scripts/release/**"],
      "gates": ["product-release"],
      "dependsOn": ["desktop"]
    }
  }
}
```

### Fields

- `version`: currently `1`.
- `fallback`: `all` or `none`. The recommended default is `all` so an unknown path fails safe by running every configured surface instead of silently skipping validation.
- `ignorePaths`: paths intentionally allowed to produce no product gates when they do not match a surface.
- `surfaces.<name>.paths`: glob patterns owned by that surface.
- `surfaces.<name>.gates`: logical gate names consumed by the repository workflow.
- `surfaces.<name>.dependsOn`: other surfaces whose changes can affect this surface.

Dependencies are propagated transitively. If `desktop` depends on `shared-contracts`, a shared contract change impacts both surfaces.

## Reusable workflow

Call:

```yaml
jobs:
  impact:
    uses: EagleFox31/appfactory-project-automation/.github/workflows/reusable-impact-analysis.yml@<reviewed-sha>
    with:
      appfactory_ref: <same-reviewed-sha>
      config_path: .github/appfactory-impact.json
      checkout_ref: ${{ github.event_name == 'workflow_run' && github.event.workflow_run.head_sha || '' }}
```

The workflow exposes:

- `surfaces`: JSON array of impacted surfaces;
- `gates`: JSON array of required logical gates;
- `changed_files_count`: number of changed files in the computed diff;
- `fallback_applied`: whether safe fallback-to-all was used;
- `analysis`: full compact JSON payload for diagnostics.

A downstream job can then use:

```yaml
if: ${{ contains(fromJSON(needs.impact.outputs.gates), 'rust') }}
```

The workflow computes pull-request and push ranges from the GitHub event. When a reliable range is unavailable, it deliberately fans out to all configured surfaces. Manual runs should normally set `mode: all`.

For chained workflows such as `workflow_run`, pass `checkout_ref` when the impact policy itself must come from the same immutable revision that was validated. A typical deployment caller passes the completed CI run's `head_sha` as both `checkout_ref` and `head_sha`, together with the matching comparison `base_sha`. When `checkout_ref` is omitted, existing event-based checkout behavior is unchanged.

## Why a dispatcher instead of copied path filters

GitHub `paths:` filters remain useful as a coarse first barrier, but duplicating them across many workflows causes configuration drift. The AppFactory pattern keeps the product-impact policy in one file and makes jobs depend on one analysis result.

A repository can still retain separate reusable workflows for implementation details. The dispatcher decides **which** gates are required; each gate keeps responsibility for **how** its work is performed.

## Security boundary

The reusable workflow needs only `contents: read`. It checks out the consumer repository and a reviewed AppFactory runtime.

Do not run untrusted pull-request code with privileged secrets merely because an impact gate selected a job. Impact analysis decides relevance; it does not relax the normal GitHub Actions trust boundary. Workflows using `pull_request_target` must keep configuration and executable code on a trusted ref.

## Brownfield adoption

For an existing repository:

1. inventory current workflows and deployable surfaces;
2. create `.github/appfactory-impact.json`;
3. give every existing expensive job a logical gate;
4. add one impact-analysis job;
5. guard heavy jobs with the returned gates;
6. keep current path filters during migration if they provide a useful coarse barrier;
7. validate one narrow change and one cross-surface change before removing redundant triggers.

The first consumer should be validated against a real repository before the capability is promoted to a stable AppFactory major alias.

## RAIDER Proof of Done

- a surface-only change does not wake unrelated gates;
- shared dependencies propagate to every declared dependent surface;
- unmatched changes fail safe by default;
- intentional no-op paths are explicit;
- manual full validation remains possible;
- the impact engine is deterministic and zero-dependency;
- existing consumer build/test/deploy logic remains owned by the consumer or its reusable workflow.

## Rendered frontend QA integration

A consumer can add `visual-qa` to the frontend surface's gate list and call `reusable-visual-qa.yml` only when the existing impact-analysis output includes that gate. This is **selective execution**, not a second path-analysis engine. See [the Visual QA runbook](reusable-visual-qa.md), [impact configuration](../examples/visual-qa-impact.json) and [caller workflow](../examples/visual-qa-impact-aware-ci.yml). This unprivileged job renders local desktop/mobile screenshots and checks axe, keyboard, reduced motion, media errors and Lighthouse budgets without deploying a product.

## FinOps consumer replay (shadow only, 2026-12-08)

AppFactory issue [#159](https://github.com/Trigenys/appfactory/issues/159): historical Commerce Factory PR [#78](https://github.com/Trigenys/trigenys-commerce-factory/pull/78) and Payment Orchestrator PR [#43](https://github.com/Trigenys/payment-orchestrator/pull/43) both changed exactly README.md, .appfactory/readme-contract.json and .github/workflows/readme-quality.yml. Actual historical CI inventories: Commerce [validate](https://github.com/Trigenys/trigenys-commerce-factory/actions/runs/40317117716) and [visual QA](https://github.com/Trigenys/trigenys-commerce-factory/actions/runs/40317118249) succeeded; Payment [CI](https://github.com/Trigenys/payment-orchestrator/actions/runs/40318376544) ran validate, postgres-contract, worker-image and cloudflare-probe-build successfully. Independent README quality succeeded in both. No duration or billing data in these inventories.

The existing impact engine is replayed with those exact historical paths and conservative shadow models. A migration touching workflow policy intentionally keeps all gates. A subsequent change confined to the two exact documentation paths is the candidate for reduced product execution, subject to independently verified README QA. Unknown, mixed, policy, dependency and empty inventories retain all product gates. Models are test fixtures, not consumer configurations; do not install them.

Before any activation: review the complete diff acquisition (both sides of renames, type changes, non-ASCII paths, incomplete/unavailable ranges); compare the exact tested tree; independently verify the required check names, provider policy and README QA; preserve full manual/release/security coverage; qualify real provider outcomes and rollback. No private CI dispatch, consumer ref changes or policy edits in this increment. Existing verified-main-reuse feature remains a separate opt-in gate. No billed savings claimed.

## Git inventory qualification

The candidate CLI checks complete immutable commit IDs and commit object types, collects NUL-separated paths with rename detection disabled (both source and destination remain in scope), and uses a bounded diff buffer. Ambiguous path encoding or identity, invalid/incomplete explicit ranges and unavailable Git comparisons request full qualification, even for an otherwise selective policy. No partial inventory authorizes reduced execution. The ordinary consumer schema and workflow output names are unchanged.

The integration suite `test/impact-git-integration.test.mjs` creates disposable local Git repositories, exercises the actual CLI and verifies exported gate outputs. It covers Unicode and spaces, renames, additions/deletions, missing and non-commit objects, incomplete or mutable references, ambiguous path identity and manual full validation. Existing consumers remain pinned to their current revisions. Real consumer provider qualification, exact tested-tree reconciliation and required-check review are still separate prerequisites; this change does not authorize a live migration.

## Opt-in verification of the analyzed checkout tree

Set `verify_checkout: true` only for a caller whose heavy validation jobs check out the same immutable GitHub event revision. The candidate CLI reuses the canonical PR merge receipt identity check (same repository, exact ordered base/head parents, actual event checkout SHA). A PR is then analyzed against its actual synthetic merge tree, not the source branch alone. Push events require matching checkout/event SHA and non-forced push. An unverified identity requests all configured gates, even when the policy otherwise permits selective routing.

The JSON analysis includes `checkoutProof` (checkout SHA, tree SHA, base, source head and kind) for verified ranges, otherwise null. This proves the analyzer's checkout, not independent downstream job checkouts. Consumers must still pin or check their own checkout against this receipt and preserve required terminal checks, security and release gates. The input defaults to false for compatibility; no consumer is automatically migrated. The existing verified-main-reuse artifact mechanism remains separate.

## Consumer pilot readiness — observed 2026-12-08

The historical checkout logs from 26 October are provider evidence, not proof of current branch protection or an active pilot.

- Payment Orchestrator PR #43: all four CI jobs (121556646409, 121556646736, 121556646883, 121556646994) in [run 40318376544](https://github.com/Trigenys/payment-orchestrator/actions/runs/40318376544), plus independent README audit job 121556648225 in [run 40318377011](https://github.com/Trigenys/payment-orchestrator/actions/runs/40318377011), checked out the identical synthetic merge commit `e2959b2ebc73f094ca159340be676e7dc2a497c4`, tree `a07822d1c8ce7d230c10dc395159be0e807bd308`. Current reviewed main `76ea3b3d8f9d083f746dfec25c126d99b0e88abd`: all four CI jobs use default checkout. Preferred first candidate; keep all existing job names and gate semantics.
- Commerce Factory PR #78: [CI](https://github.com/Trigenys/trigenys-commerce-factory/actions/runs/40317117716) validate, [impact](https://github.com/Trigenys/trigenys-commerce-factory/actions/runs/40317118249) and [README audit](https://github.com/Trigenys/trigenys-commerce-factory/actions/runs/40317118589) checked out `92ba624ecba6461dfe6d1a76af1e8613df0a927e`; visual QA job 121552480536 checked out the PR source `8d53af8d203a1e1ff20b3aea7b64648043aa5698`. GitHub commit records show equal trees (`b3d5b4aa1370b101cf7d68d1bfd46f6944b5e74c`) for this run only. Current reviewed main `fbc648b8463018664d1b1199a76c279a74dcd2fe` still explicitly passes PR head to Visual QA while CI uses default checkout. Before adopting verified checkout routing, reconcile Visual QA with the actual merge tree and qualify both workflows on a diverged base.
- Both repos are public. GET branches/main reports protected=false and no status contexts; repository ruleset list is empty. Detailed branch protection read returns 403 (integration permission), and effective branch rules endpoint is unavailable to this connection. Therefore effective required-check inventory remains UNKNOWN, not certified empty. Do not edit protection, rulesets or permissions.

Pilot sequence: review effective branch/organization requirements with an authorized maintainer; run full CI during reviewed policy migration; first run shadow selection without changing existing jobs; validate exact README-only change, mixed runtime change, policy change, unknown path, manual full validation and failure handling. Keep independent README audit and release/security gates. Require exact checkout receipt and matching downstream checkout identities before reducing execution. Payment first; Commerce second after checkout alignment. Public runner observations must not be extrapolated to private billed compute; cost target remains UNKNOWN until matched billing exports. No live consumer configuration changed in this audit.


## Compact research qualification (FinOps)

The new reusable `reusable-compact-research-qualification.yml` extracts the isolated Payment Orchestrator compact experiment into a single reusable job. Default omission is OFF. Enabling it requires an explicitly named `research/finops-*` base, same-repository pull request, exact event checkout and tree, exactly README.md changed, no fallback, no product gates, and successful pinned README audit. It does not authorize production adoption, push/release/security skips, broker changes, or private compute. Both runtime pins are fixed to previously qualified versions. Do not remove the independent README workflow.

Consumers must retain all original application job bodies and run them on any non-successful decision job or any output other than the literal string true; require an always-running terminal reconciliation of actual job outcomes. Never treat a skipped or cancelled decision as permission to omit validation. The terminal checks must be qualified on the consumer's event and required-check topology. No existing workflow changes automatically.

The Payment research evidence covers valid README, mixed source changes and invalid README rejection, with two paired elapsed-time measurements. This is bounded public research evidence, not a financial or portfolio-wide result. The reusable extraction requires its own caller integration qualification. Reuse shared tests and qualify only family-specific differences; retain exact consumer checkout and required status checks.


## Exact terminal outcomes (candidate direct-impact contract)

A terminal summary for a directly routed workflow must distinguish required jobs from unrelated skipped jobs. The shared `scripts/impact/verify-terminal.mjs` reads `NEEDS` (the complete direct needs context) and `TERMINAL_POLICY` (JSON from a reviewed caller policy) and exits nonzero when the selected gate outcomes cannot be reconciled.

Example policy: `{"impactJob":"impact","gateJobs":{"android-ci":["verify"],"visual-regression":["visual"]},"alwaysJobs":["policy"]}`. The names are logical gates mapped to actual caller job IDs, not display names. Multiple gates may share a job and a gate may require multiple jobs. The impact job must succeed and produce a valid unique JSON gate array. Every declared job must occur in the direct needs inventory; unknown selected gates, invalid mappings, missing or additional jobs, and failed or cancelled jobs fail closed. Selected and always-required jobs must succeed. Nonselected jobs may succeed or be skipped.

This is an outcome checker only, not a workflow install, checkout attestation, required-status inventory or reuse proof. It must not be used to replace prior-run/tree reuse or platform-specific conditional contracts without an explicit adapter and qualification. Do not treat it as authority to omit release, security or production jobs. Keep required check names, exact checkout qualification and full-validation escape hatches. The existing provider attempt/job verification remains independent.

The suite covers representative desktop/Rust, Android aliasing, web/mobile, full-stack shared gates and infrastructure mappings without rerunning the application suites. The fixtures are generic, not certifications of actual consumer policies or operating systems. Consumer integration and effective required checks remain separate.


### Reusable terminal caller (inactive candidates)

The reusable terminal workflow consumes the complete caller needs context and a reviewed JSON policy; it checks out only the immutable trusted runtime. It does not evaluate caller scripts, dispatch product jobs or modify caller state. Example for the existing Studio summary, to be reviewed before adoption:

```yaml
  ci-summary:
    needs: [impact, web, visual-qa, contracts, api, release-config, mobile-android, mobile-ios]
    if: ${{ always() }}
    uses: EagleFox31/appfactory-project-automation/.github/workflows/reusable-impact-terminal.yml@REVIEWED_IMMUTABLE_SHA
    with:
      needs_json: ${{ toJSON(needs) }}
      policy_json: '{"impactJob":"impact","gateJobs":{"web":["web"],"visual-qa":["visual-qa"],"contracts":["contracts"],"api":["api"],"release-config":["release-config"],"mobile-android":["mobile-android"],"mobile-ios":["mobile-ios"]},"alwaysJobs":[]}'
```

A reusable job changes the provider-visible check identity (nested job name). Therefore the example must not be installed as a replacement for an existing required check without explicit verified identity reconciliation. Alternatively keep the existing caller job ID/name and use the pinned CLI in its steps. Do not silently add or remove required checks.

The evidence-backed candidate inventory in `examples/impact-terminal-consumers.json` records three public current configurations and source blob identities. All 168 possible selection subsets across those mappings are exercised centrally (128 + 8 + 32), including unexpected selected skips. This proves the modeled outcome contract, not actual GitHub matrix member completion, effective branch rules, or live adoption. GED237 prior-tree reuse, CleanRoute additional conditional visual predicate, and private repositories are excluded from this generic candidate lot. No consumer execution or policy change is authorized by the examples.


### Existing check identity: composite terminal step

For a consumer already using a named terminal job, use `EagleFox31/appfactory-project-automation/actions/impact-terminal@REVIEWED_IMMUTABLE_SHA` as a step instead of replacing that job with a nested reusable job. Provide `needs_json: ${{ toJSON(needs) }}` and reviewed `policy_json`. The action executes the existing CLI from its own immutable action directory, with no checkout, new runner or permission expansion. A Linux runner with Bash and Node installed is required. Preserve the caller job ID, name, dependency list, trigger and always-required gates; confirm actual provider identities before merging. Do not use the direct contract where selected gates belong to a separate workflow or where verified prior-run reuse changes expected outcomes.
