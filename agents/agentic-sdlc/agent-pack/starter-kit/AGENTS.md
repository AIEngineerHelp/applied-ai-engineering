# Guide for agents

<!-- Starter-kit file. Replace the angle-bracket parts; keep the headings. -->

## What this repository is

<one paragraph: the product, who uses it, where it runs>

## Commands

- Install: `npm ci`
- Test: `npm test` (coverage must not drop)
- Run: `npm start`

## Rules

- Specs live in `sdd/<feature-slug>/` (`spec.md`, `tests/`, `plan.md`). Build to the tests.
- The API contract in `contracts/` is the source of truth; changes are additive.
- Every handler is instrumented (`skills/observability`). No personal data in telemetry.
- Accessibility WCAG 2.2 AA, Core Web Vitals "good", OWASP Top 10: see the org skills.
- Secrets come from the environment, never from source.
- Every agent fix is its own commit labelled `@<agent-name>: <what>`. Humans approve and merge.
