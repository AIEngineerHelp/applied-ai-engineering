---
name: observability
description: Fernhill's observability standard. New Relic by default; missing instrumentation gets added. Load before instrumenting or reviewing handlers.
---

# Observability standard

- Every API handler runs inside a span: `withSpan("<resource>.<action>", attributes, fn)`.
- Span names are stable and low-cardinality. Put identifiers in attributes, never in the name.
- Never record personal data (emails, names, phone numbers, free-text notes) in attributes or logs.
- Errors mark the span as failed and are logged once, as JSON.
- The service descriptor sets `NEW_RELIC_APP_NAME` and takes the licence key from a secret.
- New Relic pre-flight (`analyze_github_newrelic_gaps`) passes before merge.
- After release, compare the new transactions' golden signals (throughput, latency, errors) with the baseline, and draft a ticket when one is worse.
