"use client";

// Renders the model's answer: paragraphs, bullet and numbered lists, bold, and [S#]
// citation chips. A tiny renderer instead of an HTML Markdown library, so model
// output is never injected as HTML.

import { Fragment, type ReactNode } from "react";

function inline(text: string, cite: (n: number) => ReactNode, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\[S\d+\])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("**")) out.push(<strong key={`${key}-${i++}`}>{tok.slice(2, -2)}</strong>);
    else out.push(<Fragment key={`${key}-${i++}`}>{cite(Number(tok.slice(2, -1)))}</Fragment>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function AnswerText({ text, cite }: { text: string; cite: (n: number) => ReactNode }) {
  const blocks = text.replace(/\r/g, "").split(/\n{2,}/);
  return (
    <div className="prose-answer">
      {blocks.map((b, bi) => {
        const lines = b.split("\n").filter((l) => l.trim());
        if (lines.length && lines.every((l) => /^\s*([-*•]|\d+\.)\s+/.test(l))) {
          const ordered = /^\s*\d+\./.test(lines[0]);
          const items = lines.map((l, li) => <li key={li}>{inline(l.replace(/^\s*([-*•]|\d+\.)\s+/, ""), cite, `${bi}-${li}`)}</li>);
          return ordered ? <ol key={bi}>{items}</ol> : <ul key={bi}>{items}</ul>;
        }
        // A paragraph followed by list lines.
        const firstList = lines.findIndex((l) => /^\s*([-*•]|\d+\.)\s+/.test(l));
        if (firstList > 0 && lines.slice(firstList).every((l) => /^\s*([-*•]|\d+\.)\s+/.test(l))) {
          return (
            <Fragment key={bi}>
              <p>{inline(lines.slice(0, firstList).join(" "), cite, `${bi}p`)}</p>
              <ul>
                {lines.slice(firstList).map((l, li) => (
                  <li key={li}>{inline(l.replace(/^\s*([-*•]|\d+\.)\s+/, ""), cite, `${bi}-${li}`)}</li>
                ))}
              </ul>
            </Fragment>
          );
        }
        return <p key={bi}>{inline(lines.join(" ").replace(/^#+\s*/, ""), cite, `${bi}`)}</p>;
      })}
    </div>
  );
}
