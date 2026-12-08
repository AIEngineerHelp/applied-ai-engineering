// The two pipelines as a static diagram: indexing (top) and answering (bottom).
// Plain SVG with theme colours from CSS variables, so it reads in light and dark mode.

const W = 1120;

function Box({ x, y, w, title, sub, tone = "plain" }: { x: number; y: number; w: number; title: string; sub: string; tone?: "plain" | "accent" | "store" }) {
  const fill = tone === "accent" ? "var(--accent-soft)" : tone === "store" ? "var(--wash)" : "var(--card)";
  const stroke = tone === "accent" ? "var(--accent)" : "var(--line)";
  return (
    <g>
      <rect x={x} y={y} width={w} height={64} rx={10} fill={fill} stroke={stroke} strokeWidth={1} />
      <text x={x + 12} y={y + 25} fontSize={13.5} fontWeight={600} fill="var(--ink)">{title}</text>
      {sub.split("\n").map((line, i) => (
        <text key={i} x={x + 12} y={y + 43 + i * 14} fontSize={11.5} fill="var(--muted)">{line}</text>
      ))}
    </g>
  );
}

function Arrow({ x1, y1, x2, y2, label }: { x1: number; y1: number; x2: number; y2: number; label?: string }) {
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--faint)" strokeWidth={1.2} markerEnd="url(#arrow)" />
      {label && <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 6} fontSize={10.5} textAnchor="middle" fill="var(--faint)">{label}</text>}
    </g>
  );
}

export function PipelineDiagram() {
  const top = 44;
  const bw = 150;
  const gap = 32;
  const xs = Array.from({ length: 6 }, (_, i) => 16 + i * (bw + gap));
  const q1 = 250;
  const q2 = 380;
  return (
    <svg viewBox={`0 0 ${W} 470`} className="h-auto w-full min-w-[860px]" role="img" aria-label="Indexing pipeline and answering pipeline">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="var(--faint)" />
        </marker>
      </defs>
      <text x={16} y={26} fontSize={11} fontWeight={600} letterSpacing={1.4} fill="var(--faint)">INDEXING — WHEN A DOCUMENT IS ADDED OR CHANGES</text>
      <Box x={xs[0]} y={top} w={bw} title="Sources" sub={"PDF, DOCX, HTML,\nMarkdown, CSV"} />
      <Box x={xs[1]} y={top} w={bw} title="Parse by format" sub={"headings, lists, tables\npages, metadata"} />
      <Box x={xs[2]} y={top} w={bw} title="Chunk by structure" sub={"sections, whole tables\nFAQ entries, row groups"} />
      <Box x={xs[3]} y={top} w={bw} title="Enrich" sub={"type, department\naccess, version, date"} />
      <Box x={xs[4]} y={top} w={bw} title="Embed" sub={"title + section + text\nstored by text hash"} />
      <Box x={xs[5]} y={top} w={bw + 22} title="Postgres + pgvector" sub={"HNSW, full text, BM25\naccess + version columns"} tone="store" />
      {xs.slice(0, 5).map((x, i) => (
        <Arrow key={i} x1={x + bw} y1={top + 32} x2={xs[i + 1] - 2} y2={top + 32} />
      ))}
      <text x={W - 16} y={top + 92} textAnchor="end" fontSize={11} fill="var(--muted)">Unchanged documents skipped by content hash; new versions supersede old ones and invalidate cached answers that cited them</text>

      <line x1={16} y1={172} x2={W - 16} y2={172} stroke="var(--line)" strokeDasharray="3 4" />
      <text x={16} y={204} fontSize={11} fontWeight={600} letterSpacing={1.4} fill="var(--faint)">ANSWERING — EVERY QUESTION</text>

      <Box x={16} y={q1} w={140} title="User + groups" sub={"from single sign-on\n(the role picker here)"} />
      <Box x={188} y={q1} w={140} title="Exact cache" sub={"same question,\nsame access → done"} tone="accent" />
      <Box x={360} y={q1} w={130} title="Embed question" sub={"stored if seen before"} />
      <Box x={522} y={q1} w={170} title="Hybrid search" sub={"HNSW + BM25 → RRF\nfiltered by access, version"} />
      <Box x={724} y={q1} w={170} title="Semantic cache" sub={"similar + same key terms\n+ same evidence → done"} tone="accent" />
      <Box x={926} y={q1} w={178} title="Rerank top 20" sub={"small model scores 0–3\nkeeps 8"} />
      <Arrow x1={156} y1={q1 + 32} x2={186} y2={q1 + 32} />
      <Arrow x1={328} y1={q1 + 32} x2={358} y2={q1 + 32} label="miss" />
      <Arrow x1={490} y1={q1 + 32} x2={520} y2={q1 + 32} />
      <Arrow x1={692} y1={q1 + 32} x2={722} y2={q1 + 32} />
      <Arrow x1={894} y1={q1 + 32} x2={924} y2={q1 + 32} label="miss" />

      <Box x={926} y={q2} w={178} title="Build context" sub={"token budget, ≤3 per doc\nlabels with version + date"} />
      <Box x={724} y={q2} w={170} title="Generate" sub={"answer only from sources\ncite [S#], say “not found”"} />
      <Box x={522} y={q2} w={170} title="Check citations" sub={"drop unknown [S#]\nflag uncited answers"} />
      <Box x={360} y={q2} w={130} title="Store in cache" sub={"per access scope"} tone="accent" />
      <Box x={188} y={q2} w={140} title="Trace + metrics" sub={"stages, tokens, cost\nfeeds evaluation"} tone="store" />
      <Arrow x1={1015} y1={q1 + 64} x2={1015} y2={q2 - 2} />
      <Arrow x1={926} y1={q2 + 32} x2={896} y2={q2 + 32} />
      <Arrow x1={724} y1={q2 + 32} x2={694} y2={q2 + 32} />
      <Arrow x1={522} y1={q2 + 32} x2={492} y2={q2 + 32} />
      <Arrow x1={360} y1={q2 + 32} x2={330} y2={q2 + 32} />
    </svg>
  );
}
