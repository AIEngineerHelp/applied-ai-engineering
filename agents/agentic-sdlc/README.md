# An agentic SDLC you can run: 17 agents, two human gates

At GitHub Universe 2026, Jenny Patchen of Levi Strauss & Co. gave a talk called ["17 agents, one SDLC"](https://www.youtube.com/watch?v=-GpxKKgoWWg). Her team rebuilt how software moves from a ticket to production: a requirements agent writes the spec, a person approves it, Copilot builds it, specialist agents check and fix the pull request in a fixed order, and a person merges it. Agents execute; humans make two decisions.

The talk showed the process, the architecture, one agent file and the commit history a reviewer sees. It did not ship code. This example is our reconstruction of that system, built so you can run it, read every agent file, and watch the parts that matter happen for real: git branches and labelled commits, tests with coverage, accessibility checked in a real browser, Core Web Vitals measured before and after each fix, a secret scan, and the two human gates.

It is a teaching reconstruction from a public talk. It is not Levi Strauss & Co.'s code, and this example has no affiliation with Levi Strauss & Co. or GitHub. The product it works on, Fernhill Outfitters' store-associate app, is fictional.

**What you can learn from it**

- How to split a lifecycle into outcomes, what agents do, what people do and what people decide, and how to turn one cell into an agent with five questions.
- What a custom agent file looks like (`*.agent.md` with YAML frontmatter), how MCP servers and tool allow-lists are declared in it, and how to install a pack at organisation level.
- How an orchestrator routes work: specialists by changed paths, five gates in a fixed order with security last, signals between stages, two human gates.
- Why "measured, never estimated" matters: the performance agent's before-and-after numbers come from Chromium, not a model's guess.
- What happens when several agents fix the same pull request: parallel branches, sequential fixes, or comments plus one helper. We ran all three and counted the real merge conflicts.

## Contents

- [What the talk said, and what we reconstructed](#what-the-talk-said-and-what-we-reconstructed)
- [How it works](#how-it-works)
- [Run it](#run-it)
- [What we measured](#what-we-measured)
- [Limitations](#limitations)
- [Sources](#sources)

## What the talk said, and what we reconstructed

### The process

The team mapped their old lifecycle first: 12 handoffs across 6 roles in four phases (plan, build, verify, release), taking months. Two steps were the "long poles": writing the user story (two to four weeks, sometimes months) and QA and regression (about three weeks, always at the end). Most of the time was waiting. So the question became "how do we stop the waiting?", not "how do we make people faster?"

Each step became an **outcome**, split four ways (they call it a revised McKinsey model):

| Outcomes | AI does | Human does | Human decides |
| --- | --- | --- | --- |
| Must be true before moving on | Synthesise, draft, implement, monitor | Add context, judge, manage stakeholders | Approve, reject, escalate |
| Requirements are clear, aligned and cross-functional | Writes testable requirements; captures dependencies | Brings the ideas; audits what the agent wrote | Prioritises; approves the requirements |

Splitting "human does" from "human decides" keeps accountability with a person. The "AI does" cell becomes an agent once you can answer five questions, shown for the requirements agent:

| 01 Trigger | 02 Input | 03 Action | 04 Output | 05 Handoff |
| --- | --- | --- | --- | --- |
| A feature request arrives | The request, the ticket, our spec template | Writes testable requirements; asks when ambiguous | Clear, testable requirements the whole team can build toward | A human merges the Spec Approval PR |

### The flow

Requirements, spec and tests (written in EARS) → **a human approves the Spec Approval PR** (signal: *Spec merged*) → Copilot cloud agent builds to the spec's tests and opens a draft PR (*PR ready*) → specialists, only if the changed files need them (database, API contract, mobile, infrastructure) → quality gates, always in this order: tests, accessibility, performance, code review, security ("last, sees every fix") → the observability agent instruments the code (New Relic by default) → an optional deployment agent recommends how to ship (*Gates green*) → **a human reviews and merges** → production telemetry feeds the next requirement.

Every fix is its own labelled commit (the slide shows `@performance-agent: …`, `@accessibility-agent: Fix WCAG 2.2 AA violations (…)`, `@code-reviewer: …`, `@security-reviewer: Add HTTP security headers … (A05 Security Misconfiguration)`), with one summary per agent for the reviewer.

The talk's lessons that this example tests directly: parallel agents on one branch caused merge conflicts, so they moved to sequential fixes inside the pull request, and most recently to each agent leaving comments with a helper agent fixing them all at the end. Ambiguity surfaces early by design: the requirements agent asks instead of guessing.

### The 17 agents: what was shown and what we inferred

The talk named some agents and showed a scrolled file list from the `agents/` folder of their organisation's `.github-private` repository. Files sorting before "g" were hidden, so some file names are our guesses. Their portal listed 24 agents in total; the talk said 17 specialists plus the orchestrator.

| # | Agent (`name`) | File | Evidence |
| --- | --- | --- | --- |
| 1 | `product-planner` | `product-planner.agent.md` | File name visible on the slide |
| 2 | `requirements-agent` | `requirements.agent.md` | File name and frontmatter shown on the slide |
| 3 | `spec-agent` | `spec.agent.md` | File name visible; role from the slide's agent text ("spec-agent adds tests/") |
| 4 | `implementation-planner` | `implementation-planner.agent.md` | File name visible; role from the same text ("implementation-planner adds plan.md") |
| 5 | `database-agent` | `database.agent.md` | Named on the end-to-end slide; file name inferred |
| 6 | `api-contract-agent` | `api-contract.agent.md` | Named on the end-to-end slide; file name inferred |
| 7 | `mobile-agent` | `mobile.agent.md` | File name visible |
| 8 | `infrastructure-agent` | `infrastructure.agent.md` | File name visible |
| 9 | `test-author` | `test-author.agent.md` | File name visible ("Testing agent writes and runs the tests") |
| 10 | `qa-testrunner` | `qa-testrunner.agent.md` | File name visible |
| 11 | `accessibility-agent` | `accessibility.agent.md` | Gate and commit label shown; file name inferred |
| 12 | `performance-agent` | `performance.agent.md` | File name visible; commit label shown |
| 13 | `code-reviewer` | `code-reviewer.agent.md` | Commit label shown; file name inferred |
| 14 | `security-reviewer` | `security-reviewer.agent.md` | File name visible; commit label shown |
| 15 | `observability-agent` | `observability.agent.md` | File name visible |
| 16 | `deployment-agent` | `deployment.agent.md` | Named on the end-to-end slide (optional); file name inferred |
| 17 | `github-repo-template-helper` | `github-repo-template-helper.agent.md` | File name visible; role from the talk (existing repos vs starter kits) |
| – | `orchestrator-agent` | `orchestrator.agent.md` | File name visible; routes work, not one of the 17 |
| – | `fix-helper` | `fix-helper.agent.md` | Described in the lessons (comment-then-fix); added by us, not one of the 17 |

Two visible files are not reconstructed: `impact-testing-agent.agent.md` and `levi-gcp-code-gen.agent.md`, which look company-specific. Our split of the "testing agent" into a test author and a test runner follows the visible file names. All agent bodies are ours; the slide's requirements agent was 385 lines (17.1 KB), ours is about 4 KB.

Choices in the agent files that you should know about:

- **`model: GPT-5.4`** is copied from the slide, because that field is read by Copilot. This example's own runtime ignores it and uses the Gemini models set in `lib/config.ts`.
- **MCP headers.** The requirements agent keeps the slide's `Authorization: '${input:Authorization}'` (an editor input variable). The other agents use `${{ secrets.COPILOT_MCP_GITHUB_TOKEN }}`, the form GitHub documents for custom agents on GitHub.com.
- **The Atlassian URL** (`https://mcp.atlassian.com/v1/sse`) is the slide's. The New Relic tool names follow New Relic's hosted MCP server documentation; the Figma ones follow Figma's MCP server.
- **The quality bar.** Each body says what the agent can and cannot do, its five-question card, its steps, outputs and labelled-commit convention. No agent's allow-list includes a merge or approve tool.

## How it works

```mermaid
flowchart LR
  T[Jira ticket] --> PP[product-planner] --> R[requirements-agent<br/>spec.md, EARS] --> S[spec-agent<br/>tests/] --> IP[implementation-planner<br/>plan.md]
  IP --> H1{{Human: approve the<br/>Spec Approval PR}}
  H1 -- Spec merged --> B[Build: Copilot cloud agent<br/>offline: recorded PR] -- PR ready --> RT[Route by changed paths]
  RT --> SP[database / api-contract /<br/>mobile / infrastructure]
  SP --> G1[1 tests] --> G2[2 accessibility] --> G3[3 performance] --> G4[4 code review] --> G5[5 security, last]
  G5 --> O[observability] --> D[deployment, optional]
  D -- Gates green --> H2{{Human: review and merge}}
  H2 --> P[Production telemetry] -.-> T
```

### Folder map

```text
agents/agentic-sdlc/
  agent-pack/            what you would install for an organisation
    agents/              17 agents + orchestrator + fix-helper (*.agent.md)
    skills/              security, accessibility, performance, observability (SKILL.md)
    prompts/             three *.prompt.md files
    templates/           spec-template.md (EARS)
    starter-kit/         AGENTS.md, .github/copilot-instructions.md, CI with four gates
    workflows/           agentic-review.yml (shipped, NOT enabled anywhere)
  sample-app/            Fernhill Associate, the fictional product (no dependencies)
  fixtures/              Jira, Confluence, New Relic and Figma data; three PRs with ground truth
  lib/                   orchestrator, gates, specialists, MCP servers, fixes, Gemini client
  scripts/               sdlc.ts (the CLI), install-pack.ts, mcp-server.ts, review-pr.ts
  app/, components/      the web app (Next.js 16, Tailwind 4)
  results/offline.json   the recorded offline run
  runs/                  your runs: git repos, audit logs (Git-ignored)
```

### The sample product and the planted problems

Fernhill Associate is a small store-associate web app with an "endless aisle" product lookup: search, stock in other stores, and, after the tickets, quick view, holds and nearby stock. It is plain TypeScript run by Node.js's own type stripping, with no dependencies, so every run can test and serve it from a fresh git clone.

Three Jira tickets (`fixtures/jira/issues.json`) each come with the pull request "Copilot" built for it (`fixtures/prs/<ticket>/files/`). We planted problems in those builds and wrote down the ground truth before running anything (`fixtures/prs/<ticket>/ground-truth.json`):

| Ticket | Planted problem | Who should catch it |
| --- | --- | --- |
| FH-101 Quick view | Image without alt text; icon-only close button without a name; a "dialog" with no role, no focus handling, no Escape | accessibility-agent |
| FH-101 | A synchronous 2.8 s "recently viewed" tag in `<head>` (LCP); a 350 ms ranking loop in the click handler (INP); a sale banner inserted after load with no reserved space (CLS) | performance-agent |
| FH-101 | The out-of-stock "order in" branch has no test | qa-testrunner, fixed by test-author |
| FH-102 Holds with notes | A hard-coded loyalty API key | security-reviewer (critical) |
| FH-102 | Hold notes rendered with `innerHTML` | security-reviewer (high) |
| FH-102 | Two new API routes without spans | observability-agent |
| FH-102 | `holds_for_customer` filters and sorts on columns with no index | database-agent |
| FH-103 Nearby stock | `stockLevel` renamed to `quantity` in the API contract | api-contract-agent |
| FH-103 | A new static-file response drops CSP, X-Frame-Options and Referrer-Policy | security-reviewer (medium) |
| FH-103 | The search-radius select has no label | accessibility-agent |
| FH-103 | A failed stock lookup is swallowed by `catch {}` | code-reviewer |

FH-101's slow tag and ranking loop are time-boxed busy loops, so the measurements are repeatable across machines; the README says so rather than pretending they are real third-party code.

### MCP servers

The mock servers in `lib/mcp/` use the official MCP TypeScript SDK (v2: `@modelcontextprotocol/server` and `@modelcontextprotocol/client`):

| Server | Tools | Backed by |
| --- | --- | --- |
| `atlassian` | `searchJiraIssuesUsingJql`, `getJiraIssue`, `createJiraIssue`, `updateJiraIssue`, `getConfluenceSpaces`, `getConfluencePage`, `createConfluencePage`, `updateConfluencePage` (named as on the slide) | Jira and Confluence fixtures, in memory |
| `github` | `get_file_contents`, `search_code`, `create_branch`, `push_files`, `create_pull_request`, `add_issue_comment`, `list_commits`. **No merge tool.** | The run's local git clone |
| `new-relic` | `analyze_github_newrelic_gaps` (pre-flight), `analyze_golden_metrics`, `execute_nrql_query`, `analyze_deployment_impact` | Simulated telemetry |
| `figma` | `get_variable_defs`, `get_design_context` | Design-token fixture |

The orchestrator connects each agent through `McpHub` (`lib/mcp/hub.ts`), which checks every call against the allow-list in that agent's frontmatter and refuses anything else; every call lands in the audit log. Playwright is used directly as a library rather than through an MCP server. `npm run mcp -- atlassian` starts any of the mocks on stdio for VS Code or the MCP Inspector.

### The orchestrator and the gates

`lib/orchestrator.ts` runs one ticket on a fresh git repository in `runs/<run-id>/` (a bare `origin.git` standing in for GitHub and a `work/` clone):

1. **Plan.** The product planner ranks the backlog by RICE and boosts tickets in areas production telemetry shows are slow.
2. **Requirements.** The requirements agent fetches the ticket over MCP, writes `sdd/<slug>/spec.md` from the template (checked: same sections, in the same order, nothing added), turns acceptance criteria into EARS sentences, and posts open questions on the ticket. FH-102 ("Customers may also see the note…? TBD") and FH-103 ("load fast", "rename") get questions; FH-101 gets none. The spec agent adds `tests/acceptance.md`, the implementation planner adds `plan.md` after searching the code over MCP. Each commits and pushes `sdd/<slug>`.
3. **Human gate 1.** The orchestrator opens the Spec Approval PR and stops. Rejecting it ends the run: nothing is built.
4. **Build.** Copilot cloud agent is the build engine, not one of the 17, and this example has no Copilot. The build is always the recorded fixture, committed as `Copilot` after an empty "Initial plan" commit, like the slide's history.
5. **Specialists** are chosen by `routeSpecialists()` (`lib/routing.ts`), a pure function of the changed paths.
6. **Gates**, always in order, each with a real check:

| Gate / agent | What it actually runs |
| --- | --- |
| 1 qa-testrunner (+ test-author) | `node --test` with coverage on the clone; lines the PR added that no test runs (diff coverage); a Playwright smoke journey |
| 2 accessibility-agent | Playwright + `@axe-core/playwright` with WCAG 2.0/2.1/2.2 A and AA tags on four page states, plus a keyboard check axe cannot do (focus moves into a dialog, Escape closes it, focus returns) |
| 3 performance-agent | Playwright + Google's `web-vitals` library (attribution build): LCP, CLS and the INP of one scripted click, median of three fresh loads, before and after the fix |
| 4 code-reviewer | Rules over the added lines only (swallowed errors, leftover `console.log`, loose equality, TODO) |
| 5 security-reviewer | Secret scan of the tree and the branch history (name + entropy), HTTP security headers fetched from the running app, injection sinks in added code, and a browser probe that types a harmless payload into forms |
| database-agent | `EXPLAIN QUERY PLAN` for every named query, on the schema loaded into `node:sqlite` |
| api-contract-agent | OpenAPI diff against `main`: removed properties or operations, new required parameters, type changes |
| observability-agent | Every API route wrapped in `withSpan()`, plus the New Relic pre-flight over MCP |

7. **Fixes** are labelled commits by the agent that owns the finding (the test runner reports, the test author writes tests). Each agent re-checks after its fix. Then every check runs again on the final commit; *Gates green* only if all five pass.
8. **Human gate 2.** The consolidated summary is posted on the PR and the orchestrator stops again. Only `humanMerge()` merges, and it throws without a person's approval.
9. **Production.** After the merge, the observability agent reads simulated telemetry over MCP and drafts the next ticket in Jira (FH-104).

Every agent action, MCP call, commit and human decision is one line in `runs/<run-id>/audit.jsonl`.

### Offline and live

| | Offline (default) | Live (`--live`) |
| --- | --- | --- |
| Planning agents | Deterministic stand-ins: EARS rewriting, ambiguity rules, RICE, code search | Gemini `gemini-3.5-flash-lite` screens the ticket for ambiguity, `gemini-3.8-flash` writes the spec with the agent file as its system prompt; re-asked once if it changes the template |
| Fixes | Prepared search/replace edits from `fixtures/prs/<ticket>/fixes.ts`, applied only for findings the check actually reported | `gemini-3.8-flash` proposes the same kind of edits from the agent file, the findings and the files |
| Checks, git, browser, MCP | Real | Real (identical) |
| Labelled "offline stand-in" | Everywhere an offline agent appears | – |
| Cost | $0 | Token usage × price, per completed call; new calls refused after 80 calls or $1 per run (timed-out attempts are not counted) |

Model ids and prices live in `lib/config.ts` (checked 2026-11-10: `gemini-3.8-flash` $0.75 in / $3.75 out, `gemini-3.5-flash-lite` $0.30 in / $2.50 out, per million tokens). Every call has a 180 s timeout (60 s proved too short for writing a fix, see the live run below) and up to three attempts with exponential backoff on rate limits and server errors. A call that runs past its timeout is not retried: in the live run it only timed out again. Thinking tokens are billed as output.

Live mode was run once, on 2026-11-14; see [Live run](#live-run-gemini-2026-11-14).

### Three ways to apply fixes

`--compare-strategies` runs all three on copies of the same pull request, from the same commit, and verifies each by re-running every check:

- **Parallel:** every agent detects on the same commit and fixes on its own branch; the branches are merged back with `git merge`. A conflict aborts that agent's merge, so its fixes are lost.
- **Sequential:** in gate order; each agent sees the previous fixes. This is the default for the main pull request.
- **Comment, then one helper:** agents only post review comments (with their suggested edits) via the GitHub MCP server; `fix-helper` applies them all in one commit.

Conflicts are real git conflicts. They appear where two agents change the same or touching lines: in FH-101, the accessibility agent adds `alt` to the quick-view image while the performance agent gives it an intrinsic size; in FH-103, the accessibility agent's label and the code reviewer's `catch` fix touch neighbouring lines.

## Run it

**Requirements:** Node.js 22.13 or later (the database specialist uses `node:sqlite`), git, and about 300 MB for Playwright's Chromium. No account or key for offline mode. Live mode needs a Gemini API key and makes paid calls.

From this folder (`agents/agentic-sdlc/`):

```bash
npm ci
npx playwright install chromium        # once; or set CHROME_PATH to a local Chrome

npm test                               # 72 unit tests, no browser, no network
npm run check                          # TypeScript
npm run lint
```

### Run a ticket

```bash
npm run sdlc -- --ticket FH-101
```

It stops at each human gate. In a terminal it asks you. Without a terminal it waits for the web app: start `npm run dev`, open http://127.0.0.1:4334/lifecycle, and use the **Approve** / **Reject** buttons in "A local run is waiting for you". To decide up front:

```bash
npm run sdlc -- --ticket FH-102 --approve-spec --approve-merge
npm run sdlc -- --ticket FH-102 --reject-spec                   # stops before the build
npm run sdlc -- --ticket FH-103 --approve-spec --approve-merge --strategy parallel
npm run sdlc -- --ticket FH-101 --approve-spec --approve-merge --compare-strategies
```

`--approve-merge` applies only when all five gates are green. If a gate is red, the run stops and asks you (terminal or web app) and says why. Two explicit flags change that, and each is written to the audit log as the merge note:
- `--confirm-rotated`: the only thing left is a key that was removed from the code but is still in the pushed history, and you confirm you have rotated it;
- `--approve-merge-even-if-red`: merge anyway (recorded as an override).

Each run prints every handoff and leaves its git repositories, `audit.jsonl`, `pulls.json` (the PRs and their comments) and `run.json` in `runs/<run-id>/`. Explore the history with `git -C runs/<run-id>/work log --all --format='%h %an: %s'`. Delete `runs/` whenever you like.

`npm run results` runs all three tickets with both gates approved up front (`--approve-spec --approve-merge --confirm-rotated`: merges happen only on green gates, plus FH-102's rotation confirmation), compares the strategies, runs the checks on the unchanged app (false-alarm control) and the template helper, and rewrites `results/offline.json`. It took under five minutes on our laptop; Web Vitals will differ slightly on your machine.

### The web app

```bash
npm run dev                            # http://127.0.0.1:4334
npm run build && npm start             # production build, same port
```

Five pages: **Process** (the current-state map, the four-part grid, every agent's five-question card), **Lifecycle** (pick a ticket and step through it; the two gates wait for your click), **PR review lab** (routing, gate results with axe violations and measured Web Vitals, commits, the three strategies), **Marketplace** (the four shelves with each file's real contents; star ratings stay in your browser) and **Results**. The pages replay `results/offline.json`; only the "waiting for you" panel talks to a live CLI run, and only from this machine.

### Live mode (paid)

```bash
cp .env.example .env                   # then set GEMINI_API_KEY
npm run sdlc -- --ticket FH-101 --live --approve-spec --approve-merge
```

The CLI prints the cost per ticket. The budget refuses a new call once 80 completed calls or $1 of counted cost is reached. It is not a hard cap: attempts that time out and retried 429/5xx attempts are not counted, and the provider may still bill them.

**Live mode runs model-written code on your machine.** Gemini writes source and tests, and the gates then run them with `node --test` and start the sample server. The child processes get no environment secrets (no `GEMINI_API_KEY`, not even `HOME`), and the sample server runs under Node's permission model, so it can read only its own work tree. The tests cannot be confined the same way: Node will not collect coverage under the permission model, and gate 1 needs coverage. So model-written tests run as your user and could read `.env`, `~/.ssh` or anything else you can. Run live mode in a container or VM with no secrets mounted if that matters to you.

### Install the pack somewhere real

```bash
npm run install-pack -- --target ../my-org/.github-private              # dry run: lists what it would copy
npm run install-pack -- --target ../my-org/.github-private --write      # agents/, skills/, prompts/, templates/
npm run install-pack -- --target ../some-repo --mode repo --write       # .github/agents/ and friends
```

It validates every agent file first, never overwrites without `--force`, and only adds `agent-pack/workflows/agentic-review.yml` with `--mode repo --with-workflow`. That workflow is shipped for reference and is not enabled in this repository. Organisation-level agents go in the `agents/` folder of the organisation's `.github` or `.github-private` repository; check GitHub's documentation for where your plan reads skills and prompts.

## What we measured

One offline run, recorded in `results/offline.json` on 2026-11-16 (Node.js 26.6, macOS on Apple silicon, Playwright's headless Chromium 158; three page loads per Web Vitals measurement; 4 minutes 53 seconds for everything). It replaces the 2026-11-10 run, which counted FH-102's leaked key as fixed.

| | Planted | Caught by the right agent | Fixed and re-verified | False alarms |
| --- | --- | --- | --- | --- |
| FH-101 Quick view | 7 | 7 | 7 | 0 |
| FH-102 Holds with notes | 4 | 4 | 3, plus 1 removed from the code with rotation left to a person | 0 |
| FH-103 Nearby stock | 4 | 4 | 4 | 0 |
| Unchanged app (control) | 0 | – | – | 0 |

FH-102's hard-coded key was removed from the code by the security reviewer, but it is still in the branch history that was pushed, so gate 5 stays red until a person confirms the key was rotated. The recorded run gave that confirmation with `--confirm-rotated`, which is written to the audit log as the merge note. FH-101 and FH-103 merged with all gates green.

FH-101's Web Vitals, measured before and after the performance agent's commit (median of three loads):

| | Good | Before | After |
| --- | --- | --- | --- |
| LCP | ≤ 2.5 s | 2.83 s | 0.03 s |
| INP (click "Quick view") | ≤ 200 ms | 376 ms | 32 ms |
| CLS | ≤ 0.1 | 0.152 | 0.000 |

The three fix strategies on the same three pull requests:

| Strategy | Merge conflicts | Planted problems fixed | Commits | Time |
| --- | --- | --- | --- | --- |
| Parallel on one branch | 2 (FH-101: performance vs accessibility in `quickview.js`; FH-103: code review vs accessibility in `app.js`) | 11 of 15 | 8 | 50 s |
| Sequential, in gate order | 0 | 15 of 15 | 10 | 81 s |
| Comment, then one helper | 0 | 15 of 15 | 3 | 49 s |

"Fixed" in this table means the problem's own check no longer reports it, so FH-102's key counts here even though its rotation is still left to a person.

After the fix, the LCP element is the product image (28 ms on localhost with no network); the late sale banner never became the LCP element, most likely because Chromium ignores low-information images (it is a tiny SVG stretched over a large area). All three runs gave the same numbers because the slow parts are time-boxed loops. Times above are the fix phase only, on one laptop, and include every browser check; the parallel run's detections ran concurrently except performance, which needs the CPU to itself.

What this shows: the pipeline catches each kind of problem with the tool the talk named, fixes stay attributable to one agent, security sees every other fix, and parallel fixing on one branch loses work exactly where agents touch the same lines. Comment-then-fix avoided conflicts with a single commit, but its reviewers looked at the pull request before anyone's fixes, which is why every gate runs again afterwards.

The detection numbers are in-sample: every detector was written knowing the problems planted in these three pull requests, and the only false-alarm control is the unchanged base app. No pull request was unseen when the rules were written.

What it does not show: how good a model is at these fixes (offline fixes are ours), how the system behaves on real pull requests, or anything about Levi Strauss & Co.'s results. Their reported numbers (72% faster delivery, +51% throughput, +54% pass rate, AI-assisted PRs from 26% to 69%) are theirs, from the talk; the web app always labels them "reported in the talk".

Cost: $0 (no model calls).

### Live run (Gemini, 2026-11-14)

The same three tickets with `--live`: the planning agents and every fix were written by Gemini (`gemini-3.8-flash` for writing, `gemini-3.5-flash-lite` for screening), with each agent's `.agent.md` body as its system prompt. The checks, git and browser were the same as offline. The build step is still the recorded fixture, and both human gates were approved up front. Results are in `results/live.json`.

| | Planted | Caught | Fixed by the model and re-verified | False alarms | Gates green | Model cost |
| --- | --- | --- | --- | --- | --- | --- |
| FH-101 Quick view | 7 | 7 | 3 | 0 | No | $0.138 |
| FH-102 Holds with notes | 4 | 4 | 4 | 0 | Yes | $0.048 |
| FH-103 Nearby stock | 4 | 4 | 4 | 0 | Yes | $0.075 |
| **Total** | **15** | **15** | **11** | **0** | | **$0.26** |

What worked: every focused fix succeeded at the first attempt and passed its re-check. That was 11 problems across 8 fix commits:
- the accessibility agent fixed dialog roles, focus handling, button names, alt text and a select's label (axe-core: 0 violations afterwards, and the keyboard check passes);
- the database agent added a composite index (every query plan now uses an index);
- the security reviewer moved a hard-coded key into an environment variable (still in the pushed history, so a person must rotate it), removed an XSS sink and added missing headers;
- the API contract agent restored a renamed field as deprecated;
- the code reviewer replaced a silent `catch` with a logged, visible error;
- the observability agent wrapped two handlers in spans.

What did not, all on FH-101:
- **Performance (3 problems):** the model had to change several files to defer work, split a long task and reserve layout space. It never answered within the timeout. At 60 s and then at 180 s, every attempt ran out of time, so the performance gate stayed red. We stopped retrying calls that time out, because a retry only timed out again.
- **The missing test (1 problem):** the test author wrote a fix, but the text its edit replaced appeared twice in the test file. The edit was refused rather than applied in a guessed place.
- **Variation between runs:** in the first attempt, the accessibility fix left 2 of 3 problems open. The re-run fixed all 3.

Because the merge decision was given up front, FH-101 was merged with a failing gate. That is no longer possible: since 2026-11-16, `--approve-merge` applies only to green gates, and a red gate stops for a person unless `--approve-merge-even-if-red` is given and recorded.

This run was also scored under the earlier rule for leaked keys. The security reviewer moved FH-102's key into an environment variable, but the key is still in the branch history that was pushed. Under the current rule that counts as "removed from the code, rotation pending", not fixed, and keeps gate 5 red until a person confirms the rotation. Rescored that way, the live run fixed 10 of 15, with 1 rotation left to a human, and FH-102's gates would not be green. `results/live.json` keeps the numbers as recorded; re-running it would make paid calls.

Counted cost is a lower bound: calls that ran past the timeout are not counted, and the provider may still bill them. The four runs, including the first FH-101 attempt, cost $0.31 in counted calls.

## Limitations

- **Offline agents are stand-ins.** They apply prepared fixes only for findings a check actually reported; they do not reason. The build step is always a recorded fixture.
- **The detectors are deliberately simple.** The code reviewer is four rules, the secret scan is a regular expression plus entropy, the injection check looks at added lines. Real tools (CodeQL, secret scanning, a linter) find far more.
- **axe-core finds a subset of WCAG issues.** The keyboard check covers dialogs only.
- **Lab Web Vitals.** One scripted click is a proxy for INP, which in the field is the worst interaction of a visit. Headless Chromium on one laptop is not a phone on store Wi-Fi.
- **Mocks.** Jira, Confluence, New Relic and Figma are mock MCP servers with fixture data; telemetry and follow-up tickets are simulated. The GitHub server works on a local clone, not GitHub.
- **Each ticket starts from the same base app.** The three pull requests are independent; they are not merged on top of each other.
- **Copilot is not involved.** The agent files are in the format GitHub's custom agents use, but this example never ran them in Copilot.

## Sources

- Jenny Patchen, Levi Strauss & Co., ["17 agents, one SDLC"](https://www.youtube.com/watch?v=-GpxKKgoWWg), GitHub Universe 2026. Slides and transcript as shown in the talk.
- GitHub Docs: [Creating custom agents](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/create-custom-agents), [Custom agents configuration](https://docs.github.com/en/copilot/reference/custom-agents-configuration), [Extending Copilot coding agent with MCP](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/extend-coding-agent-with-mcp).
- [MCP TypeScript SDK v2](https://ts.sdk.modelcontextprotocol.io/v2/) and the [Model Context Protocol](https://modelcontextprotocol.io).
- [New Relic MCP server tool reference](https://docs.newrelic.com/docs/agentic-ai/mcp/tool-reference/).
- [axe-core for Playwright](https://github.com/dequelabs/axe-core-npm/tree/develop/packages/playwright), [web-vitals](https://github.com/GoogleChrome/web-vitals), [Core Web Vitals thresholds](https://web.dev/articles/vitals).
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/), [OWASP Top 10 (2021)](https://owasp.org/Top10/), and Mavin et al., "Easy Approach to Requirements Syntax (EARS)", RE 2009.
- [Gemini API](https://ai.google.dev/gemini-api/docs) through [`@google/genai`](https://www.npmjs.com/package/@google/genai).

Discuss it in the community's [Agents & Workflows](https://aiengineer.help/c/agents-workflows/7) category.
