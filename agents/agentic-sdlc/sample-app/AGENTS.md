# Fernhill Associate: guide for agents

- Runtime: Node.js 22.12+, TypeScript run with Node.js type stripping (`--experimental-strip-types`); no framework. `npm test` runs the unit tests.
- Server: `server.ts` serves `public/` and the JSON API in `src/api.ts`. Every response gets the headers in `src/security.ts`.
- API contract: `contracts/openapi.json` is the source of truth. Never remove or rename a response field; add a new one and deprecate the old one.
- Data: production schema and queries live in `src/db/`. Every column used in a `WHERE` or `ORDER BY` needs an index.
- Observability: wrap every API handler in `withSpan()` from `src/telemetry.ts` (New Relic custom instrumentation).
- Front end: no `innerHTML` with data; build DOM nodes or escape. Every image needs `alt`, every control an accessible name.
- Secrets come from environment variables, never from source.
- Specs live in `sdd/<feature-slug>/` (spec.md, tests/, plan.md).
