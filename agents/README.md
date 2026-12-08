# Agents

Design agents that use tools, manage memory, and coordinate tasks. Explore MCP, orchestration, multi-agent systems, and automated workflows.

[Community category](https://aiengineer.help/c/agents-workflows/7) · [Repository home](../README.md)

## What belongs here

Use this category for tool use, agent coordination, memory, context management, MCP, and executable workflows. Projects can include their own evaluation and deployment files without being split across categories.

## Projects and resources

| Project | What it explores | Status |
| --- | --- | --- |
| [Travel planner with Gemini and TypeSafe](travel-planner-gemini-typesafe/README.md) | Compare Gemini-only coordination with Jev agent and tool selection using live web research | Runnable TypeScript prototype with controlled benchmark results |
| [Incident response agent](incident-response-agent/README.md) | A LangGraph agent that investigates incidents from logs: planning, tool use, guardrails, human approval, memory and a knowledge graph, with a dashboard | Runnable Python/Next.js prototype, evaluated on Loghub BGL; README lists ways to extend it |
| [Tools, tool calling and unsafe execution](tool-calling-safety/README.md) | How tool calling works, and how an unsafe implementation of one tool turns a harmless model output into a real attack: path traversal, SSRF, command injection, code eval and the confused deputy, each shown next to its fix | Runnable TypeScript web app; all simulated, no API keys |
| [Clinic voice agent](clinic-voice-agent/README.md) | A phone receptionist on LiveKit Agents and Gemini, built like a business deployment: pre-call CRM lookup, in-call tools and knowledge base, guards and transfers in code, post-call extraction and signed webhooks, simulated callers with CRM fault injection, and per-call latency by component and cost | Runnable Python/TypeScript prototype; offline simulation needs no key, voice calls need Gemini |
| [Anatomy of a harness](harness-anatomy/README.md) | The parts around a model that make it an agent — context management, the execution environment, delegation and steering — drawn as an animated factory you can run and take apart, with what each missing part costs | Runnable TypeScript web app; scripted run, no API keys; [live](https://harness-anatomy.vercel.app) |
| [Pharma research agent](pharma-research-agent/README.md) | A production-shaped research workspace: an orchestrator with a skills layer, parallel sub-agents over PubMed, ClinicalTrials.gov, openFDA and the web, a virtual file system, a synthesis agent, evals and traces; durable runs, Postgres, live streaming, PDF/DOCX export and share links | Runnable Next.js 16 app; offline mode needs no key |
| [Wiki memory for agents](wiki-memory/README.md) | An agent that keeps an interlinked markdown wiki instead of re-reading raw chunks: ingest, query and lint, superseding outdated claims, and a comparison with chunk RAG on the same sources | Article with a runnable TypeScript web app; scripted pages, computed diffs, lint and retrieval, no API keys; [live](https://wiki-memory.vercel.app) |
| [An agentic SDLC you can run](agentic-sdlc/README.md) | 17 specialist agents as Markdown files, an orchestrator, MCP servers with tool allow-lists, five quality gates measured in a real browser (tests, axe-core, Web Vitals, code review, security last) and two human gates, reconstructed from a public conference talk; plus parallel vs sequential vs comment-then-fix measured on the same pull requests | Runnable TypeScript CLI and Next.js app; offline mode needs no key, live mode uses Gemini (not yet run) |
| [Refund desk: a durable support agent](durable-agents/README.md) | Crash, retry, resume: a Postgres job queue with leases and worker takeover, LangGraph checkpoints, idempotency keys on refunds and emails, bounded retries and timeouts, an approval interrupt, budgets and a kill switch, an operator console, and a chaos suite that measures each technique against a naive loop | Runnable TypeScript service and Next.js console; offline scripted model and embedded Postgres, live Gemini not yet run |

[Context Compression Lab](../rag-retrieval/context-compression/README.md) also demonstrates compressing a captured agent tool result using the task plus the focus of a read. Compare retained evidence as the focus and budget change (primary category: RAG & Retrieval; no live agent or API calls).

## Adding a contribution

Create a descriptive kebab-case project directory with its own README. Document its purpose, dependencies, setup, verification, and relevant sources. Add it to this index and link its community discussion when one exists. Keep dependencies local to the project. See the [repository guide](../AGENTS.md) for the full conventions.
