<!-- appfactory:hero:start -->
<div align="center">

# AppFactory Project Automation

### One project workflow. Reused across repositories.

**A reusable GitHub Action and versioned workflows for Project lifecycle, evidence-gated issue completion, backlog imports, governance and scoped release/CI utilities.**

[![Lifecycle: active](https://img.shields.io/badge/Lifecycle-active-0969da)](#implementation-status)
[![Engineering: RAIDER](https://img.shields.io/badge/Engineering-RAIDER-263238)](#security-boundary)

[**Overview**](#what-it-does) · [**Maturity**](#implementation-status) · [**Quick start**](#project-automation-quick-start) · [**Capabilities**](#what-lives-in-this-repository) · [**Issue reconciliation**](#merge-driven-issue-reconciliation) · [**Lifecycle**](#workflow-at-a-glance) · [**OIDC**](#security-boundary) · [**Docs**](docs/project-github-app-user-onboarding.md)

</div>

---
<!-- appfactory:hero:end -->

## What it does

A product owner configures project metadata, adopts a pinned reusable workflow and authorizes the broker once. Issue and PR events reconcile board state without leaving a long-lived personal access token in each repository. The opt-in merge-driven extension also reconciles implementation acceptance checklists and closes fully satisfied issues after successful default-branch CI.

## Implementation status

**production.** A successful workflow run does not by itself prove board field changes when a job was skipped; broker authorization, configured scopes and repository ownership still determine live behavior.

**Implementation evidence:** [Project Action](action.yml) · [Reusable auth workflow](.github/workflows/reusable-project-automation.yml) · [Broker trust model](docs/project-github-app-user-onboarding.md).

## Security boundary

For the recommended owner-triggered path, the OAuth/OIDC broker provides short-lived authorization to the **reviewed, exact reusable workflow identity**; consumers do not copy a `PROJECT_TOKEN` into every repository. The legacy token option is separate and opt-in. [Broker onboarding](docs/project-github-app-user-onboarding.md) · [Reusable workflow](.github/workflows/reusable-project-automation.yml).

## Maintainer's orientation

```text
Issue/PR events -> consumer config -> pinned reusable workflow
                                 -> OIDC broker authorization
                                 -> GitHub Project reconciliation
```

**Do not equate a green job with a changed board field.** Verify the issue, any skipped job branches and the final GitHub Project Status value. Existing source and setup sections below remain the authoritative integration guide.

[![CI](https://github.com/EagleFox31/appfactory-project-automation/actions/workflows/ci.yml/badge.svg)](https://github.com/EagleFox31/appfactory-project-automation/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/EagleFox31/appfactory-project-automation?display_name=tag)](https://github.com/EagleFox31/appfactory-project-automation/releases/latest)
[![GitHub stars](https://img.shields.io/github/stars/EagleFox31/appfactory-project-automation?style=flat)](https://github.com/EagleFox31/appfactory-project-automation/stargazers)
[![GitHub Marketplace](https://img.shields.io/badge/GitHub%20Marketplace-Available-blue?logo=github)](https://github.com/marketplace?query=AppFactory+Project+Automation)

**Automate GitHub Projects, backlog management, issue metadata and pull request lifecycle with GitHub Actions.**

AppFactory Project Automation is a reusable GitHub Action that bootstraps a GitHub Project, imports the existing backlog and keeps Issues and linked pull requests synchronized as work moves from idea to done.

Project automation is the main product and the Marketplace Action. This repository also hosts reusable release workflows used by AppFactory product repositories so semantic versioning, Release Please and repeatable release packaging do not have to be rebuilt in every codebase.

> One reusable automation layer. Repository-specific phases, policies and product build details stay in the consuming repository.

## What lives in this repository

| Capability | Entry point | Purpose |
| --- | --- | --- |
| **GitHub Project automation** | `EagleFox31/appfactory-project-automation@v1` | Bootstrap/reconcile Projects, import backlog, apply metadata and synchronize Issue/PR lifecycle |
| **Merge-driven issue reconciliation** | [`.github/workflows/reusable-merge-issue-reconciliation.yml@reviewed-SHA`](.github/workflows/reusable-merge-issue-reconciliation.yml) | Verify approved implementation criteria, update checklists, close completed issues and resynchronize live Project state ([contract](docs/issue-reconciliation-merge.md)) |
| **Repository Governance** | `EagleFox31/appfactory-project-automation@v1` | Plan and reconcile default-branch protection while preserving existing repository rules |
| **Standard product releases** | `.github/workflows/reusable-release.yml@v1` | Release Please, semantic versioning, tags and GitHub Releases |
| **.NET desktop releases** | `.github/workflows/release-dotnet-desktop.yml@v1` | Release Please + deterministic `dotnet publish` + versioned ZIP + SHA-256 checksum |
| **Tauri desktop releases** | `.github/workflows/release-tauri-desktop.yml@v1` | Release Please + exact-SHA Tauri MSI build + install/uninstall validation + checksum/provenance |
| **Impact-Aware CI** | `.github/workflows/reusable-impact-analysis.yml@v1` | Change-impact analysis that maps changed paths to affected surfaces and required gates before expensive CI/CD work runs |
| **Visual QA for frontend** | `.github/workflows/reusable-visual-qa.yml@reviewed-SHA` | Opt-in, Impact-Aware desktop/mobile screenshots, keyboard/axe, reduced motion, media, console and Lighthouse LCP/CLS/TBT gates ([runbook](docs/reusable-visual-qa.md)) |
| **Cloudflare Pages deployment** | `.github/workflows/reusable-pages-deploy.yml@reviewed-SHA` | Build and validate a static site without secrets (`plan`), then upload it to an **existing** Cloudflare Pages project (`preview` / `production`) with a SHA-pinned wrangler action; no project, domain or DNS change. Exception path: the canonical one is the Git integration provisioned by `Trigenys/appfactory` ([contract](docs/reusable-pages-deploy.md)) |
| **Firebase deployment (OIDC / WIF)** | `.github/workflows/reusable-firebase-deploy.yml@reviewed-SHA` | Build and validate a Firebase Hosting / Firestore deployment without any credential (`plan`), then deploy to an **existing** Firebase project (`preview` channel / `production`) through GitHub OIDC + Workload Identity Federation: no service-account key, no JSON secret, credentials kept outside the workspace, production restricted to the default branch ([contract](docs/reusable-firebase-deploy.md), [bootstrap](docs/gcp-wif-one-time-bootstrap.md)) |
| **Container plan (read-only)** | `.github/workflows/reusable-container-plan.yml` | Validate consumer Docker configuration and source identity without any write permission or cloud call |
| **Container builds (GHCR)** | `.github/workflows/reusable-container-build.yml` | Validated consumer Docker profiles, read-only plan and release-only SHA-tagged multi-arch image publishing; **no AWS/server deploy** ([contract](docs/reusable-container-build.md)) |
| **AWS SSM target inspection** | `.github/workflows/reusable-container-ssm-preflight.yml` | OIDC read-only EC2/SSM verification of **dedicated existing** target (account, tags, CPU, repository/environment) without cloud changes; see [runbook](docs/ssm-readonly-preflight.md) |
| **SSM verified rollout payload** | `.github/workflows/reusable-container-ssm-rollout-plan.yml` | Manual OIDC + GitHub CI image-provenance verification creates a tenant-scoped digest-only payload **without executing SSM SendCommand** ([runbook](docs/verified-ssm-rollout-payload.md)) |

The capabilities are independent. A repository can adopt Project automation, governance, impact-aware CI and release automation separately.

For compute-conscious CI and Project synchronization, use the [FinOps adoption contract](docs/finops-adoption.md): shared impact analysis, exact terminal checks, opt-in Compact Validation and the isolated experimental Fast Path. Existing consumers keep their pinned workflow and permission contract until they explicitly adopt a reviewed revision.

Impact-Aware CI implements the RAIDER change-scoped execution rule without copying path logic into every workflow. A consumer owns a small `.github/appfactory-impact.json`; AppFactory computes `changed paths → impacted surfaces → required gates`, including dependency propagation and safe fallback for unclassified changes. See [Impact-Aware CI](docs/impact-aware-ci.md) and the [consumer example](examples/impact-aware-ci.yml).

Repository Governance is opt-in and off by default. Start with the [beginner-first governance quick start](docs/repository-governance-quick-start.md); its versioned policy and internal safety model are documented separately in [Repository Governance architecture](docs/architecture/repository-governance.md). Initial adoption remains manual: `plan` is read-only and only an explicit `apply` may reconcile the AppFactory-managed Ruleset. After approval, consumers can opt into the tested continuous workflow for default-branch configuration changes and scheduled drift repair. Governance supports the existing dedicated PAT, [short-lived GitHub App authentication](docs/github-app-onboarding.md) and a brokered variant (`broker-app`) that keeps the App private key out of consumer repositories.

Project automation is **zero-PAT by default for owner-triggered workflows**. The [OIDC broker flow](docs/project-github-app-user-onboarding.md) uses a separate OAuth App for personal Projects: consumer repositories store no `PROJECT_TOKEN`, client secret or refresh token. Production Issue-event runs have passed end to end on AgenStart and AgenFetch with the broker job succeeding and the PAT job skipped. `PROJECT_TOKEN` remains supported only as a legacy fallback while delegated contributor/bot paths are validated.

The reference Cloudflare Worker implementation lives in [`broker/`](broker/README.md). It verifies GitHub Actions OIDC identity, encrypts rotating user credentials in D1 and restricts exchanges to exact reusable-workflow identities.

## Why use it?

Setting up a useful GitHub Project is easy once. Keeping the same structure across multiple repositories is the repetitive part.

AppFactory Project Automation turns that setup into infrastructure:

- bootstrap a Project and its fields from configuration;
- import existing Issues into the backlog automatically;
- keep Issue and pull-request lifecycle changes reflected on the board;
- preserve repository-specific phases and overrides;
- reconcile existing Projects without destroying custom values;
- reuse the same automation engine across multiple product repositories.

## Workflow at a glance

```text
Issue opened / reopened
        │
        ▼
     Backlog
        │
        ▼
      Ready
        │
        ▼
  In Progress  ← draft-linked work
        │
        ▼
      Review    ← ready pull request
        │
        ▼
   Validation
        │
        ▼
       Done     ← completed / closed issue
```

The built-in `appfactory-product` template provides this default lifecycle while allowing each consuming repository to define its own product phases.

## Merge-driven issue reconciliation

> **New in December 2026 — shipped as an opt-in, SHA-pinned workflow.** The existing Project lifecycle engine now has a companion acceptance reconciler. It is not a second Project automation service.

Ordinary Issue/PR synchronization maintains board metadata and lifecycle. The merge-driven writer independently verifies an authorized merged PR, its exact successful push CI run on the current default branch, a new immutable acceptance record and the live issue snapshot. Only explicitly approved, marked implementation criteria may be updated. A partial delivery leaves the issue open; a full approved delivery can close it as completed when every task is satisfied. The existing Project engine then reads live issue state and synchronizes the board.

```mermaid
flowchart TD
  A["Reviewed PR and acceptance record"] --> B["Authorized merge"]
  B --> C{"Exact default-branch CI passed?"}
  C -- No --> X["No issue mutation"]
  C -- Yes --> D{"Policy, record and issue snapshot valid?"}
  D -- No --> X
  D -- Yes --> E["Check approved criteria"]
  E --> F{"Full closure authorized?"}
  F -- Partial --> G["Keep issue open"]
  F -- Full, all tasks satisfied --> H["Close as completed"]
  G --> I["Existing Project sync reads live state"]
  H --> I
  I --> J["Closed issue maps to Done"]
```

### Enable the extension

1. Adopt the existing Project workflow and explicitly opt in through `.github/issue-reconciliation-policy.json`: repository identity, allowed numeric maintainer IDs, exact CI workflow path and `mergeDrivenImplementation: true`.
2. Add the standalone `<!-- appfactory-reconciliation: implementation -->` marker to an implementation-only issue. Assign unique `appfactory-criterion` identifiers to the acceptance checklist.
3. Reference the issue using `Refs #N` rather than native closing keywords when closure must wait for CI. Add a new `.appfactory/reconciliation/pr-<PR number>.json` record containing the exact original body SHA-256, update timestamp, approved criterion IDs, scope and closure intent.
4. Wire the successful default-branch CI completion event to [the reusable writer](.github/workflows/reusable-merge-issue-reconciliation.yml), then pass its confirmed issue-number output to the existing [Project workflow](.github/workflows/reusable-project-automation.yml). Use the same reviewed immutable commit for each workflow reference and its own `appfactory_ref`; the writer and Project workflow may have different reviewed pins.

The complete schema, policy and recovery procedure live in the [merge-driven reconciliation contract](docs/issue-reconciliation-merge.md). The [AppFactory integration](https://github.com/Trigenys/appfactory#merge-driven-issue-reconciliation) shows how the platform consumes this shared capability. New generated repositories still require explicit writer opt-in; the Marketplace `@v1` entry point alone does not activate it.

### Qualified behavior and boundaries

- The real SEO Monitor pilot closed an implementation-only issue and synchronized its Project to Done; a second qualification resynchronized the already-completed issue without another issue mutation. The dated workflow evidence and runbook are recorded in the [contract](docs/issue-reconciliation-merge.md).
- The serialized writer uses the native bounded GitHub Actions queue (up to 100 pending jobs). An uncertain write is checked by exact readback, never blindly repeated. A qualified rerun can request Project resynchronization for an already completed issue.
- Stale snapshots, advanced default-branch revisions, unauthorized merges, ambiguous records and incomplete criteria block new issue mutations. Ordinary merges without a record are ignored.
- Implementation acceptance is not deployment or operational acceptance. The runtime does not independently infer that a criterion is implemented from prose or code; the trusted maintainer approves the exact recorded scope. Unattended retries, exactly-once delivery and atomic compare-and-swap are not guaranteed.

No new service or credentials are required beyond the existing authorized Project workflow and the scoped GitHub job token. The historical lifecycle feature remains independently usable.

## Project automation quick start

### 1. Add the project configuration

Create `.github/project-config.json`:

```json
{
  "project": {
    "owner": "YOUR_GITHUB_LOGIN_OR_ORG",
    "title": "Your Product Development",
    "bootstrap": true,
    "template": "appfactory-product",
    "linkRepository": true,
    "importOpenIssues": true,
    "createBoardView": true
  },
  "bootstrap": {
    "boardViewName": "AppFactory Board",
    "phases": ["Foundation", "MVP", "Release"]
  }
}
```

### 2. Add the workflow

Use the workflow from [`examples/project-automation.yml`](examples/project-automation.yml), or start with:

```yaml
name: Project automation

on:
  issues:
    types: [opened, reopened, edited, closed]
  pull_request_target:
    types: [opened, reopened, ready_for_review, closed]
  workflow_dispatch:
    inputs:
      issue_number:
        description: "Optional Issue to resync; leave empty to bootstrap"
        required: false
        type: string

permissions:
  contents: read
  issues: read
  pull-requests: read

jobs:
  sync-project:
    permissions:
      contents: read
      issues: read
      pull-requests: read
      id-token: write
    uses: EagleFox31/appfactory-project-automation/.github/workflows/reusable-project-automation.yml@0a855b140187fbfa1e22e5beb8f9b088e8bf413d
    with:
      authentication: broker-user
      broker_url: https://appfactory-project-token-broker.lawrynnjennifer.workers.dev/v1/github/user-token
      broker_audience: appfactory-project-automation
      appfactory_ref: 0a855b140187fbfa1e22e5beb8f9b088e8bf413d
      runs_on: ${{ vars.PROJECT_RUNS_ON || '"ubuntu-latest"' }}
      config_path: .github/project-config.json
      issue_number: ${{ inputs.issue_number }}
```

Consumers whose organization cannot run GitHub-hosted runners (billing or policy) pass a JSON runner selector through `runs_on`, for example `runs_on: ${{ vars.PROJECT_RUNS_ON || '"ubuntu-latest"' }}` with the repository variable set to `["self-hosted","my-runner"]`. Every job of the reusable workflow then runs there; the default stays `ubuntu-latest`. `reusable-release.yml` accepts the same `runs_on` input for its release job.

### 3. Authorize AppFactory once

For the hosted AppFactory broker, the Project owner authorizes the OAuth App once at `https://appfactory-project-token-broker.lawrynnjennifer.workers.dev/authorize`. This authorization is account-level and can be reused by compatible public repositories owned by the same account; **do not create a `PROJECT_TOKEN` secret in each repository**.

The production broker allowlists the runner-aware immutable Project runtime `0a855b140187fbfa1e22e5beb8f9b088e8bf413d`. Earlier allowlisted runtimes remain accepted for existing consumers. The broker accepts this workflow identity; consumers should use `broker-user` and the same immutable runtime for the reusable workflow and Action checkout.

If you explicitly need the old PAT path, use [`examples/project-automation-pat.yml`](examples/project-automation-pat.yml).

### 4. Bootstrap once

Run the workflow manually with `issue_number` left empty.

The Action will resolve the configured owner and repository, create or reconcile the Project, link it to the repository, create the configured fields and board view, import open Issues into `Backlog`, and apply metadata that can be inferred from titles, overrides or embedded Issue metadata.

After bootstrap, normal Issue and pull-request events keep the Project synchronized.

## What Project automation handles

- create the configured GitHub Project when it does not exist;
- optionally link the Project to the consuming repository;
- create/reconcile the AppFactory Project fields and options;
- create an `AppFactory Board` board view;
- import existing open Issues into the Project backlog;
- add newly opened/reopened Issues to `Backlog`;
- map Issue title prefixes to work types;
- apply Priority, Work type, Phase and Size metadata;
- move draft-linked work to `In Progress`;
- move ready pull requests to `Review`;
- synchronize closed issues to `Done`; the current qualified runtime does not mark an open issue Done merely because a linked PR merged;
- manually resync one Issue;
- preserve repository-specific overrides through a local JSON config.

## Project automation architecture

```text
Consumer repository
├── .github/project-config.json
└── .github/workflows/project-automation.yml
              │
              ▼
EagleFox31/appfactory-project-automation@v1
              │
              ├── optional Project bootstrap
              ├── schema reconciliation
              ├── backlog import
              ├── event normalization
              ├── GitHub GraphQL Projects API
              ├── Issue metadata resolution
              └── lifecycle transitions
```

The consuming repository owns its product-specific Project policy. This Action owns the reusable execution engine.

## Reusable release automation

Project automation and release automation are deliberately separate. The Marketplace Action manages GitHub Projects; the reusable workflows under `.github/workflows/` manage product releases.

### Standard semantic releases

Use [`reusable-release.yml`](.github/workflows/reusable-release.yml) when a product needs shared Release Please orchestration without product-specific packaging.

It provides:

- Conventional Commit-driven semantic versioning;
- Release Please release PRs;
- `vX.Y.Z` tags;
- GitHub Releases;
- an optional one-time `release-as` override for initial or corrective versioning.

A consuming repository calls it as a reusable workflow:

```yaml
jobs:
  release:
    uses: EagleFox31/appfactory-project-automation/.github/workflows/reusable-release.yml@v1
    with:
      release-type: simple
      target-branch: main
```

See [`examples/product-release.yml`](examples/product-release.yml) for a complete caller workflow.

### .NET desktop releases

Use [`release-dotnet-desktop.yml`](.github/workflows/release-dotnet-desktop.yml) for a publishable .NET desktop product such as Avalonia, WPF or WinUI.

When Release Please creates a release, the workflow checks out the exact tagged commit, runs `dotnet publish`, packages a versioned ZIP, generates a SHA-256 checksum, uploads the files as an Actions artifact and attaches them to the GitHub Release.

```yaml
jobs:
  release:
    uses: EagleFox31/appfactory-project-automation/.github/workflows/release-dotnet-desktop.yml@v1
    with:
      project-path: src/MyProduct.Desktop/MyProduct.Desktop.csproj
      product-name: MyProduct
      runtime: win-x64
      dotnet-version: 10.0.x
```

See [`examples/dotnet-desktop-release.yml`](examples/dotnet-desktop-release.yml) and [`docs/product-release-automation.md`](docs/product-release-automation.md) for the complete setup, token behavior and supported inputs.

### Tauri desktop releases

Use [`release-tauri-desktop.yml`](.github/workflows/release-tauri-desktop.yml) for Windows Tauri products that ship an MSI.

The workflow keeps release orchestration in AppFactory while preserving product-specific code in the consumer repository. It:

- uses the existing Release Please layer for semantic versioning and release PRs;
- checks out the exact tagged release SHA;
- injects the semantic version into the Tauri build through a temporary config override;
- runs `npm ci` and a local `tauri build --bundles msi`;
- performs silent MSI install/uninstall validation on the Windows runner;
- publishes a canonical versioned MSI, `SHA256SUMS.txt` and build provenance;
- uploads the validated files both as an Actions artifact and as GitHub Release assets.

Manifest-driven Release Please is supported for prerelease tracks such as beta channels. See [`examples/tauri-desktop-release.yml`](examples/tauri-desktop-release.yml).

### Cloudflare Pages static deployment

Use [`reusable-pages-deploy.yml`](.github/workflows/reusable-pages-deploy.yml) to publish a static site to an existing Cloudflare Pages project. The consumer build runs without any secret; a reviewed contract validates the output (`index.html`, file count, project slug, Pages branch) before the only step that reads `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`. `mode: plan` is safe on pull requests; `preview` and `production` are meant for `workflow_dispatch` behind protected environments. Project creation, custom domains and DNS stay manual. This is the exception path: Trigenys repositories should first use the Git integration provisioned by `Trigenys/appfactory` (`POST /infrastructure/pages`, OIDC, no Cloudflare secret in the repository); this workflow is for repositories where that integration is unavailable, with the derogation recorded in their ADR. See [`examples/pages-deploy.yml`](examples/pages-deploy.yml) and the [contract](docs/reusable-pages-deploy.md).

### Firebase deployment (OIDC / Workload Identity Federation)

Use [`reusable-firebase-deploy.yml`](.github/workflows/reusable-firebase-deploy.yml) to deploy a static site (and optionally Firestore rules / indexes) to an existing Firebase project **without any key or JSON secret**: the job requests a GitHub OIDC token and impersonates a dedicated service account through Workload Identity Federation. `mode: plan` runs the build and the contract with no credential at all and is safe on pull requests and forks; `preview` publishes a temporary Hosting channel; `production` is accepted only from the consumer's default branch on a `push` / `workflow_dispatch` event, behind a GitHub environment. The credentials file produced by `google-github-actions/auth` is written outside the workspace and removed in an `always()` step, and the contract refuses to deploy a public directory that contains a credential-looking file or, when `public` is the checkout, a `firebase.json` whose `hosting.ignore` does not exclude `**/gha-creds-*.json`. Tool versions and actions are pinned exactly; the contract refuses versions recorded as broken. The one-time Google Cloud trust is a human action documented as verify-then-apply in [`docs/gcp-wif-one-time-bootstrap.md`](docs/gcp-wif-one-time-bootstrap.md). See [`examples/firebase-deploy.yml`](examples/firebase-deploy.yml) and the [contract](docs/reusable-firebase-deploy.md).

## `appfactory-product` template

The built-in template supplies the standard AppFactory policy so a new repository does not need to repeat it.

### Status

```text
Backlog → Ready → In Progress → Review → Validation → Done
```

### Priority

```text
P0, P1, P2, P3
```

### Work type

```text
Product, Feature, Engineering, UX, Security, Quality, Documentation, Bug
```

### Size

```text
XS, S, M, L, XL
```

### Phase

Set product-specific phases with `bootstrap.phases`. If omitted, the AppFactory lifecycle is used:

```text
Discover, Specify, Design, Build, Verify, Ship, Observe, Iterate
```

The template also supplies default field names, lifecycle transitions and title-prefix mappings. Any explicit values in the repository config override the template defaults.

## Non-destructive reconciliation

Bootstrap is designed to be convergent rather than destructive.

For an existing Project, the Action:

- reuses fields with the configured names;
- adds missing options while preserving existing option IDs and values;
- does not delete repository-specific options;
- refuses to replace a same-named field when its type is incompatible;
- reuses existing Project items instead of duplicating Issues.

For a newly created Project, the initial Status options are normalized to the AppFactory workflow before backlog import because the Project has no user data to preserve yet.

## Configuration

A bootstrap-enabled config can stay minimal because the template supplies defaults:

```json
{
  "project": {
    "owner": "EagleFox31",
    "title": "Product Development",
    "bootstrap": true,
    "template": "appfactory-product"
  },
  "bootstrap": {
    "phases": ["Foundation", "MVP", "Release"]
  }
}
```

Project bootstrap settings:

- `project.bootstrap`: allow automatic Project creation and manual bootstrap/reconciliation;
- `project.template`: currently `appfactory-product`;
- `project.linkRepository`: link the Project to the consuming repository; defaults to `true` for the template;
- `project.importOpenIssues`: import/synchronize all open Issues during bootstrap; defaults to `true`;
- `project.createBoardView`: create the AppFactory board view; defaults to `true`;
- `bootstrap.boardViewName`: board view name; defaults to `AppFactory Board`;
- `bootstrap.phases`: product-specific Phase options.

Advanced/legacy configs may still explicitly define:

- `fields`
- `statusTransitions`
- `workTypeByTitlePrefix`
- `issueOverrides`
- `metadataCommentKey`

Existing v1 configs without bootstrap remain supported.

## Embedded Issue metadata

A repository may optionally keep structured metadata inside an Issue body:

```html
<!-- appfactory-project
priority: P1
workType: Security
phase: Foundation
size: L
-->
```

The marker is configurable so existing products can retain a legacy marker during migration.

Metadata precedence is:

```text
title inference < issueOverrides < embedded Issue metadata
```

During bootstrap, metadata found in open Issues and `issueOverrides` can also extend Phase, Work type, Priority or Size options when required.

## Manual execution

With bootstrap enabled:

- leave `issue_number` empty to create/reconcile the Project and synchronize the open backlog;
- provide `issue_number` to resync only one Issue.

Supported Issue forms:

```text
15
#15
issue_number = 15
```

Without bootstrap enabled, a manual run still requires an Issue number, preserving the v1 behavior.

## Security model

For Project automation:

- the Action never executes code from a pull request;
- consumers using `pull_request_target` must checkout the trusted default branch rather than untrusted PR code;
- zero-PAT consumers obtain a short-lived Project token through GitHub Actions OIDC and the broker; no reusable Project credential is stored in the consumer repository;
- the legacy PAT path still masks the explicitly supplied token and is kept only for backward compatibility;
- built-in `GITHUB_TOKEN` permissions can stay read-only for ordinary Project synchronization; the opt-in reconciliation writer separately requires narrowly scoped `issues: write`, `contents: read`, `pull-requests: read` and `actions: read`;
- Project/field/option IDs are discovered at runtime rather than copied into source;
- bootstrap only mutates the explicitly configured Project owner/title and consuming repository;
- existing field options are preserved during reconciliation;
- malformed manual inputs and incompatible field types fail before silently changing Project semantics.

For reusable release workflows, product-specific paths and names are validated before build steps run, and the .NET workflow resolves the consumer-provided project path inside the checked-out workspace before publishing.

See [`SECURITY.md`](SECURITY.md) for vulnerability reporting.

## Development

The Project Action is zero-dependency and uses Node 24.

```bash
npm test
```

Tests cover manual input normalization, metadata parsing and precedence, title mapping, config compatibility, AppFactory template hydration, bootstrap field generation, option reconciliation and pull-request lifecycle transitions.

Release workflow behavior is documented separately in [`docs/product-release-automation.md`](docs/product-release-automation.md) and [`docs/RELEASING.md`](docs/RELEASING.md).

## Versioning

Consumers should pin both the Marketplace Action and reusable workflows to a major release:

```yaml
uses: EagleFox31/appfactory-project-automation@v1
```

```yaml
uses: EagleFox31/appfactory-project-automation/.github/workflows/reusable-release.yml@v1
```

Breaking behavior changes require a new major version. `main` is development, not a stable integration target.

## Built for reuse

AppFactory Project Automation grew out of automation used across AppFactory product repositories. The repository now centralizes two pieces that are easy to duplicate badly: product workflow management and release plumbing.

Consumer repositories keep their domain-specific phases, metadata, build configuration and product code. AppFactory keeps the reusable Project engine and release workflows in one maintained place.

If this saves you setup time or helps keep your GitHub workflows consistent, consider **starring the repository**. It helps other developers discover the project.

Found a bug or have an idea? Open an Issue and describe the workflow you are trying to automate.
