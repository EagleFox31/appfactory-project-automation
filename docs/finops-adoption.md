# FinOps adoption contract — 2026-12-09

## Scope and compatibility

Project Automation is the reusable reference implementation, not a requirement to replicate its entire stack in every consumer. Consumers retain their declarative policies and may extend the shared capabilities during normal product development. Adopt independently, pin immutable reviewed revisions, and preserve existing check identities, required gates, permissions and event semantics. No consumer-wide forced migration or new qualification campaign.

Implementation baseline: `b3c652a06e8e8c907dbe8c56a0bfdccd5d35fe64` (Fast Path integration, PR #183). Existing canonical Project workflow is byte-identical to its prior version, Git blob `d039d5031fa0d742772e9a2c800bbd4178a3e563`. Existing callers and broker trust are not changed by merging these capabilities.

## Choose a capability

| Capability | Shared entry point | Disposition |
| --- | --- | --- |
| Impact routing | `.github/workflows/reusable-impact-analysis.yml` | Qualified shared implementation; retain consumer-specific dependency mapping and fail-closed routing. |
| Exact terminal validation | `actions/impact-terminal` | Qualified in two public consumers; reuse within an existing terminal job to preserve its name and avoid another runner. |
| Compact Validation | `.github/workflows/reusable-project-automation.yml`, `compact_validation` | Opt-in, default false; same Project permissions and synchronization phases. Real provider pilot remains pending. |
| Edited-issue Fast Path | `.github/workflows/reusable-project-automation-fast-path.yml` | Experimental, default false. Separate permission and broker identity boundary. Shared runtime, not an independent product. |

Use [Impact-Aware CI](impact-aware-ci.md) for the CI contracts and [Compact Validation](project-compact-validation.md) for credential validation semantics. For the experimental workflow, follow the [edited-issue contract](project-edited-fast-path.md), [observation protocol](project-bootstrap-observation-pilot.md) and [isolated Compact pilot](project-compact-pilot.md). Examples are inert and do not authorize deployment.

## Scheduler and fallback

The existing workflow retains the legacy standalone validator. Recognized authentication with Compact Validation moves that validation into the existing bootstrap and sync jobs. The experimental Fast Path may avoid both only when trusted proof and live metadata converge; a refusal returns to serialized reconciliation. Failed or cancelled fast jobs must not produce an accepted success. The experimental fallback must require explicit workflow and repository opt-in, a unique existing Project and complete inventory, and must never create a Project or import the entire backlog.

Observed synthetic scheduler workload job counts (excluding the separate verification job in each fixture): legacy token 3; compact broker 2; fast hit broker 1; fast miss token 3; report-only 1; other event with compact token 2. These are job allocations, not time or billed savings. Normal fast misses may cost more than compact execution.

## Evidence and limits

- [PR #183 central CI](https://github.com/EagleFox31/appfactory-project-automation/actions/runs/48295937293): 483/483 tests passed on `56414044af7e80a74e3b866838bc64e1d1acb555`.
- [Scheduler](https://github.com/EagleFox31/appfactory-project-automation/actions/runs/48295937431): six verified cases, 54 records, 18 successful jobs including six verifiers and 36 skipped. Synthetic provider; not real Project mutation or concurrent external writer evidence.
- [Compact pilot package #186](https://github.com/EagleFox31/appfactory-project-automation/pull/186): merged inactive examples and protocol, no provider pilot executed.
- [Studio #199](https://github.com/Trigenys/trigenys-studio/pull/199) and [Precis #118](https://github.com/EagleFox31/Pr-cis-Translation/pull/118): successful public composite integration on reviewed heads; no assumption of main adoption.
- [Studio actual workload observation](https://github.com/Trigenys/appfactory/issues/286#issuecomment-7549665133): 20.397 elapsed runner-minutes including staging, 19.791 CI only; preparation overlaps are opportunities, not redundant gate proof.
- [AppFactory #286](https://github.com/Trigenys/appfactory/issues/286): private matched billing acceptance remains distinct. Public Payment research measured 81.89% reduction against modeled elapsed-job reference, not production bill reduction.

## Adoption and rollback

Select a reviewed immutable workflow and matching runtime revision. Keep caller pins and approved permissions explicit; an experimental workflow identity is not interchangeable with the canonical broker identity. Check effective required checks, preserve product qualification and do not bypass unknown provider constraints. Before activating experimental Project synchronization, establish authorized isolated Project identity, real readback, observation artifact integrity and event convergence, including non-destructive fallback. The provider startup investigation remains tracked in [#267](https://github.com/Trigenys/appfactory/issues/267). Reuse normal development CI rather than dispatching extra consumer runs solely for measurements.

For rollback, restore the previous reviewed workflow/runtime pair and its policy, disable the optional inputs, retain mandatory checks, and verify actual item state. Never compensate for missing authorization with broader credentials, public repository visibility changes or disabled security gates. Report measured financial effects from comparable private workloads and actual usage records separately from the technical implementation.
