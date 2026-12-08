-- The whole system lives in one Postgres database: documents, chunks with their
-- vectors and full-text index, keyword statistics for BM25, the answer cache,
-- request traces, and the counters behind rate and spend limits.

create extension if not exists vector;

-- One row per document version. A new version of a policy is a new row whose
-- `supersedes` points at the old one; the old row is kept as 'superseded'.
create table documents (
  id text primary key,
  family text not null,
  version text not null default '1',
  title text not null,
  type text not null,
  format text not null,
  department text,
  access text[] not null,
  effective_date date,
  policy_number text,
  summary text,
  supersedes text,
  source_path text not null,
  content_hash text not null,
  status text not null default 'current' check (status in ('current', 'superseded')),
  pages int,
  chunk_count int not null default 0,
  parse_ms int,
  ingested_at timestamptz not null default now()
);

-- Chunks copy the fields that filters need (access, status, type, department)
-- from their document, so a search filters one table without a join.
create table chunks (
  id text primary key,
  document_id text not null references documents(id) on delete cascade,
  ord int not null,
  kind text not null,
  section text not null default '',
  page int,
  text text not null,
  embed_text text not null,
  tokens int not null,
  content_hash text not null,
  access text[] not null,
  status text not null default 'current',
  doc_type text not null,
  department text,
  effective_date date,
  embedding vector(768) not null,
  tsv tsvector generated always as (to_tsvector('english', section || ' ' || text)) stored,
  len int not null default 0
);

-- Approximate nearest-neighbour index. m and ef_construction are pgvector's defaults,
-- written out so the README can explain them.
create index chunks_embedding_hnsw on chunks using hnsw (embedding vector_cosine_ops) with (m = 16, ef_construction = 64);
create index chunks_tsv_gin on chunks using gin (tsv);
create index chunks_access_gin on chunks using gin (access);
create index chunks_document on chunks (document_id);

-- Document frequency of every word stem in current chunks, and corpus totals: the
-- statistics BM25 needs and Postgres's built-in ts_rank does not use.
create table term_stats (lexeme text primary key, df int not null);
create table corpus_stats (id int primary key default 1, n int not null, avg_len double precision not null);

-- Embeddings are paid for once per (model, text): re-ingesting unchanged text, or
-- asking a question that was asked before, reads the stored vector.
create table embedding_cache (
  model text not null,
  hash text not null,
  embedding vector(768) not null,
  created_at timestamptz not null default now(),
  primary key (model, hash)
);

-- The answer cache. `scope` is the asker's access groups, so an answer built from
-- HR-only documents can only ever be served to someone with HR access.
create table answer_cache (
  id text primary key,
  scope text not null,
  question text not null,
  normalized text not null,
  embedding vector(768) not null,
  answer jsonb not null,
  source_docs text[] not null,
  source_chunks text[] not null,
  model text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  hits int not null default 0,
  last_hit_at timestamptz,
  invalidated_at timestamptz,
  invalidated_reason text
);
create index answer_cache_embedding_hnsw on answer_cache using hnsw (embedding vector_cosine_ops);
create index answer_cache_lookup on answer_cache (scope, normalized);
create index answer_cache_sources on answer_cache using gin (source_docs);

-- One row per question asked: the trace shown in the app and the source of cost metrics.
create table requests (
  id text primary key,
  created_at timestamptz not null default now(),
  question text not null,
  role text not null,
  cache text not null,
  stages jsonb not null,
  sources jsonb not null default '[]',
  answer text,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_usd double precision not null default 0,
  latency_ms int not null default 0,
  client text,
  error text
);
create index requests_created on requests (created_at desc);
create index requests_client on requests (client, created_at);

-- Spend per UTC day, checked before any paid call when DAILY_BUDGET_USD is set.
create table spend (day date primary key, usd double precision not null default 0);
