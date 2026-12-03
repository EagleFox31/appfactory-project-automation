# Acceptance evidence contract v1 (planning only)

The read-only issue reconciliation report identifies candidates, not completed work. This contract defines a second, fail-closed planning gate for software delivery issues. No runtime integration, GitHub write permission, automatic closure, or production rollout is introduced by this increment.

## Reviewed record

A record is versioned and tied to an exact repository, open issue, SHA-256 of its exact UTF-8 body, issue updatedAt, and default-branch revision. It contains a stable list of acceptance criterion IDs, each marked passed or not passed and linked to evidence IDs. The independently approved criterion set must match exactly. Every criterion must have verified implementation, CI, deployment and acceptance proofs on that same revision.

This deliberately strict v1 is for deployed software. Documentation-only, commercial discovery and other non-deployment criteria remain manual; absence of deployment is not silently waived. Text references, unchecked-task counts and self-asserted checkboxes cannot establish acceptance.

## Trusted observation boundary

The pure planner receives a separate observation from a trusted reader: current issue and branch state, complete evidence collection, authorized review bound to the reviewed record digest and revision, and independently verified evidence records. Each proof must bind repository, issue, criterion IDs, revision, kind and successful outcome. Evidence IDs are identifiers, not permissions. The future reader must independently compute the record digest from the exact reviewed bytes, authenticate review/approval against the repository policy, and verify real CI/deployment/acceptance records. Caller-supplied booleans are not authorization. Never populate the trusted observation from untrusted issue text or a candidate manifest alone.

## Result

Only blocked or eligible-for-review is returned. An eligible result is not authorization to close an issue. Future integration must use the existing Project lifecycle, protected reviewed inputs, explicit apply authorization, immediate state recheck, idempotent writes and an audit trail. Pilot qualification of read-only mode remains a prerequisite to activating any apply mode.
