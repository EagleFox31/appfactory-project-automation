# Live evidence dry-run

The existing isolated reconciliation workflow now enriches up to five candidates using the same shared REST reader and its existing read-only GitHub token. Only referenced PRs are fetched; no Actions/deployment permissions are requested. It reports exact revision versus older merges, unavailable facts, snapshot stability, and concrete reasons why the issue remains blocked. A successful merge or zero unchecked tasks never grants acceptance. Every candidate remains blocked until protected policy, criterion evidence, independent review, and qualified apply are available.

No new workflow, service, credential or mutation is introduced. The previous live pilot proved candidate detection on SEO Monitor; this increment needs a new consumer pin and real dispatch to verify enrichment. The reader is bounded to 50 PRs per candidate and the CLI uses per-request timeouts; the existing five-minute job timeout remains a hard cap. An interrupted job does not imply a clean backlog.

Write mode is deliberately disabled: GitHub issue body replacement is not a documented atomic compare-and-swap, and an independent reviewer policy is not yet configured. A subsequent rollout can use the audit mode without waiting for unsafe auto-close. Legacy issue remediation remains explicit/manual.
