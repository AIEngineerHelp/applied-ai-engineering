---
name: security
description: Fernhill's security standard for code changes. OWASP Top 10 and CVEs; audits and secret scans, fixed by severity. Load before reviewing or fixing security findings.
---

# Security standard

Written once, loaded by `@security-reviewer` and `@infrastructure-agent` at runtime.

## Severity and order of fixing

| Severity | Examples | Rule |
| --- | --- | --- |
| Critical | A live credential in source or history | Fix first. A human rotates the credential: removing it from the code does not remove it from history. |
| High | Injection that runs in a browser or a database (`innerHTML` with data, SQL built by concatenation, `eval`) | Fix in this pull request. |
| Medium | Missing HTTP security headers, permissive CORS | Fix in this pull request. |
| Low | Hardening without a known exploit path | Fix or open a ticket. |

## Checks

1. **Secrets** (OWASP A07:2021, CWE-798). Scan the tree and every commit on the branch for assignments to names containing `key`, `secret`, `token` or `password` whose value is a long, high-entropy literal. Secrets come from environment variables or a secret store.
2. **Injection** (OWASP A03:2021, CWE-79, CWE-89). Never pass data to `innerHTML`, `outerHTML`, `insertAdjacentHTML` or `document.write`. Build nodes and set `textContent`. Constants are allowed. Prove a finding with a harmless payload in a real browser.
3. **Headers** (OWASP A05:2021). Every HTML and API response carries `Content-Security-Policy` (with `frame-ancestors`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy`.
4. **Dependencies** (OWASP A06:2021). New dependencies need a reason; known CVEs block the merge.

## Labelled commit

`@security-reviewer: <fix> (<OWASP id>)`, one commit per severity level.
