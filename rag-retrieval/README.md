# RAG & Retrieval

Build better retrieval and knowledge systems. Discuss embeddings, chunking, vector databases, reranking, knowledge graphs, and RAG pipelines.

[Community category](https://aiengineer.help/c/rag-retrieval/6) · [Repository home](../README.md)

## What belongs here

Use this category for document processing, search, embeddings, chunking, reranking, and retrieval pipelines. Keep evaluation suites whose main purpose is measuring quality in Evaluations & Reliability.

## Projects and resources

| Project | What it teaches | Status |
| --- | --- | --- |
| [Biomedical hybrid search](biomedical-search/README.md) | BM25, dense retrieval, reciprocal rank fusion, optional Gemini or TypeSafe Jev reranking, cited answers, and retrieval evaluation | Runnable Python example; historical baseline included |
| [Chunking by document type](chunking-strategies/README.md) | A web app that highlights how ten document types (docs, FAQ, report, code, CSV, contract, transcript, a report with charts, a slide deck, a manual with diagrams) are chunked, including how images stay linked to the text that cites them,: where each is cut, what stays together, and the context attached to every chunk, next to a fixed-size split | Runnable TypeScript app; [live](https://chunking-strategies-blond.vercel.app) |
| [Knowledge graphs and GraphRAG](knowledge-graphs/README.md) | An article and web app: Gemini extracts a graph from 25 documents (three runs), names are merged by rules, an LLM and a person, the graph runs in Neo4j, and 15 questions are answered by chunk search, Gemini-written Cypher and a hybrid, with every measured result and model mistake shown | Runnable TypeScript app and article; replay needs no keys |
| [Context Compression Lab](context-compression/README.md) | A step-by-step tour of lexical selection, MMR, word deletion and prefix truncation with live failure demos and a side-by-side comparison; cards on model methods; a lab with strict budgets and evidence checks | Runnable TypeScript app, [live](https://context-compression-pink.vercel.app); browser methods need no keys; local models disabled |
| [Enterprise RAG, end to end](enterprise-rag/README.md) | A production-shaped Next.js app over 45 documents of a fictional company (policies, handbook, annual reports, spreadsheets, contracts, minutes) in PDF, DOCX, HTML, Markdown and CSV: format-aware parsing, structure-aware chunking, permission-aware exact/HNSW/BM25/hybrid search in Postgres + pgvector, reranking, cited answers, a guarded semantic cache with versioned invalidation, request traces and an 80-question golden set. Answers the interview question "design RAG for a company's documents, with semantic caching" | Runnable TypeScript app; measured with live Gemini; [live demo](https://enterprise-rag-woad.vercel.app) |
| [Knowledge graph from logs](../agents/incident-response-agent/README.md#memory-and-knowledge) | Extracting entities and relationships from system logs into Neo4j and feeding graph context to an agent | Part of the [incident response agent](../agents/incident-response-agent/README.md) (primary category: Agents) |

## Adding a contribution

Create a descriptive kebab-case project directory with its own README. Document its purpose, dependencies, setup, verification, and relevant sources. Add it to this index and link its community discussion when one exists. Keep dependencies local to the project. See the [repository guide](../AGENTS.md) for the full conventions.
