"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, FileText, Lock, X } from "lucide-react";
import { ROLES } from "@/lib/access";
import { useRole } from "./shell";
import { AccessTag, Card, Eyebrow, PageHeader, Pill, cx, TYPE_LABEL } from "./ui";

interface Doc {
  id: string; family: string; version: string; title: string; type: string; format: string; department: string | null; access: string[];
  effective_date: string | null; policy_number: string | null; summary: string | null; supersedes: string | null; status: string; pages: number | null; chunk_count: number; parse_ms: number | null;
}
interface ChunkOut { id: string; ord: number; kind: string; section: string; page: number | null; tokens: number; text: string; embed_text: string }

const FORMAT_NOTE: Record<string, string> = {
  pdf: "Positioned text with no structure. Headings recovered from font size, table rows from column gaps.",
  docx: "Heading styles and tables survive; converted to HTML, then parsed.",
  html: "Headings and tables parsed from the markup; navigation and scripts dropped.",
  md: "Headings, lists and tables read directly.",
  csv: "One table. Split into row groups that each repeat the header.",
};

export function DocumentsView() {
  const { role } = useRole();
  const [docs, setDocs] = useState<Doc[]>([]);
  const [hidden, setHidden] = useState(0);
  const [type, setType] = useState("all");
  const [format, setFormat] = useState("all");
  const [open, setOpen] = useState<Doc | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/documents?role=${role}`);
    if (!r.ok) return;
    const d = await r.json();
    setDocs(d.documents);
    setHidden(d.hidden);
  }, [role]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading data for the selected role
    load();
    setOpen(null);
  }, [load]);

  const types = useMemo(() => [...new Set(docs.map((d) => d.type))].sort(), [docs]);
  const formats = useMemo(() => [...new Set(docs.map((d) => d.format))].sort(), [docs]);
  const shown = docs.filter((d) => (type === "all" || d.type === type) && (format === "all" || d.format === format));
  const chunks = docs.filter((d) => d.status === "current").reduce((n, d) => n + d.chunk_count, 0);

  return (
    <div>
      <PageHeader eyebrow="Documents" title="What the index holds, and how each file was cut.">
        Open any document to see the chunks it became: their section path, kind (text, table or FAQ entry), size, and the exact text that was embedded. The list shows only what {ROLES[role].label === "Guest" ? "a public visitor" : ROLES[role].person.split(",")[0]} may read.
      </PageHeader>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select value={type} set={setType} options={["all", ...types]} label={(v) => (v === "all" ? "All types" : TYPE_LABEL[v] ?? v)} />
        <Select value={format} set={setFormat} options={["all", ...formats]} label={(v) => (v === "all" ? "All formats" : v.toUpperCase())} />
        <span className="ml-auto text-[12.5px] text-muted">
          {docs.length} documents, {chunks.toLocaleString()} current chunks
          {hidden > 0 && (
            <span className="ml-2 inline-flex items-center gap-1 text-faint">
              <Lock size={11} /> {hidden} restricted documents are not listed
            </span>
          )}
        </span>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-[13px]">
          <thead>
            <tr className="border-b border-line text-left text-[11.5px] text-faint">
              <th className="px-4 py-2.5 font-medium">Document</th>
              <th className="px-2 py-2.5 font-medium">Type</th>
              <th className="px-2 py-2.5 font-medium">Format</th>
              <th className="px-2 py-2.5 font-medium">Readable by</th>
              <th className="px-2 py-2.5 font-medium">Version</th>
              <th className="px-2 py-2.5 text-right font-medium">Chunks</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((d) => (
              <tr key={d.id} onClick={() => setOpen(d)} className={cx("cursor-pointer border-b border-line last:border-0 hover:bg-wash/60", open?.id === d.id && "bg-wash/60")}>
                <td className="px-4 py-2.5">
                  <div className="flex items-center gap-2 font-medium">
                    {d.title}
                    {d.status === "superseded" && <Pill tone="warn">superseded</Pill>}
                  </div>
                  <div className="max-w-[460px] truncate text-[12px] text-muted">{d.summary}</div>
                </td>
                <td className="px-2 py-2.5 text-muted">{TYPE_LABEL[d.type] ?? d.type}</td>
                <td className="px-2 py-2.5 text-muted">{d.format === "md" ? "Markdown" : d.format.toUpperCase()}</td>
                <td className="px-2 py-2.5"><span className="flex flex-wrap gap-1">{d.access.filter((g) => g !== "public" || d.access.length === 1).map((g) => <AccessTag key={g} group={g} />)}</span></td>
                <td className="px-2 py-2.5 text-[12px] text-muted">
                  v{d.version}
                  {d.effective_date && <span className="text-faint">, {d.effective_date}</span>}
                </td>
                <td className="px-2 py-2.5 pr-4 text-right tabular-nums">{d.chunk_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {open && <Drawer doc={open} role={role} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Select({ value, set, options, label }: { value: string; set: (v: string) => void; options: string[]; label: (v: string) => string }) {
  return (
    <select value={value} onChange={(e) => set(e.target.value)} className="h-9 rounded-lg border border-line bg-card px-2.5 text-[13px] outline-none">
      {options.map((o) => (
        <option key={o} value={o}>{label(o)}</option>
      ))}
    </select>
  );
}

function Drawer({ doc, role, onClose }: { doc: Doc; role: string; onClose: () => void }) {
  const [chunks, setChunks] = useState<ChunkOut[] | null>(null);
  const [embedded, setEmbedded] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/documents/${encodeURIComponent(doc.id)}?role=${role}`)
      .then((r) => r.json())
      .then((d) => live && setChunks(d.chunks ?? []));
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => {
      live = false;
      window.removeEventListener("keydown", esc);
    };
  }, [doc.id, role, onClose]);
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-ink/20" onClick={onClose}>
      <div className="rise h-full w-full max-w-[720px] overflow-y-auto border-l border-line bg-paper" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-start gap-3 border-b border-line bg-paper/95 px-5 py-4 backdrop-blur">
          <FileText size={18} className="mt-1 text-faint" />
          <div className="min-w-0 flex-1">
            <div className="font-display text-[1.25rem] leading-tight">{doc.title}</div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-muted">
              <span>{TYPE_LABEL[doc.type] ?? doc.type}</span>
              <span>{doc.format.toUpperCase() === doc.format ? doc.format : doc.format.toUpperCase()}</span>
              {doc.policy_number && <span>{doc.policy_number}</span>}
              <span>v{doc.version}{doc.effective_date ? `, effective ${doc.effective_date}` : ""}</span>
              {doc.pages && <span>{doc.pages} pages</span>}
              {doc.parse_ms != null && <span>parsed in {doc.parse_ms} ms</span>}
              <a href={`/api/files/${encodeURIComponent(doc.id)}?role=${role}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-accent hover:underline">
                Open original <ExternalLink size={11} />
              </a>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close" className="press grid size-8 place-items-center rounded-lg text-muted hover:bg-wash"><X size={16} /></button>
        </div>
        <div className="px-5 py-4">
          <div className="rounded-lg bg-wash px-3.5 py-2.5 text-[12.5px] leading-relaxed text-muted">
            <b className="font-medium text-ink">{doc.format.toUpperCase()}: </b>{FORMAT_NOTE[doc.format]}
            {doc.status === "superseded" && <span className="mt-1 block text-warn">This version is superseded. Its chunks stay indexed for history but are excluded from search unless “include old versions” is on.</span>}
          </div>
          <Eyebrow className="mt-5 mb-2">{chunks ? `${chunks.length} chunks` : "Loading chunks…"}</Eyebrow>
          <div className="space-y-2.5">
            {chunks?.map((c) => (
              <Card key={c.id} className="overflow-hidden">
                <div className="flex flex-wrap items-center gap-2 border-b border-line px-3.5 py-2 text-[11.5px] text-muted">
                  <span className="font-mono text-faint">#{c.ord}</span>
                  <span className="min-w-0 flex-1 truncate font-medium text-ink">{c.section || "Opening section"}</span>
                  <Pill tone={c.kind === "table" ? "accent" : "neutral"}>{c.kind}</Pill>
                  <span className="tabular-nums">{c.tokens} tokens</span>
                  {c.page && <span>p. {c.page}</span>}
                  <button onClick={() => setEmbedded(embedded === c.id ? null : c.id)} className="text-accent hover:underline">
                    {embedded === c.id ? "show chunk" : "show embedded text"}
                  </button>
                </div>
                <pre className="max-h-[320px] overflow-auto px-3.5 py-2.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-ink/90">{embedded === c.id ? c.embed_text : c.text}</pre>
              </Card>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
