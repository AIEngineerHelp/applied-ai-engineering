import { Card, Eyebrow, TALK_URL } from "./ui";

const REPORTED = [
  { value: "72%", label: "faster delivery", hint: "9 months for the legacy app, 2.5 for the new one" },
  { value: "+51%", label: "throughput" },
  { value: "+54%", label: "pass rate" },
  { value: "26% → 69%", label: "AI-assisted pull requests" },
];

/** Levi's own numbers, always labelled as reported in the talk; never this example's results. */
export function ReportedNumbers() {
  return (
    <Card className="mb-14 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Eyebrow>Reported in the talk, not measured here</Eyebrow>
        <a className="text-[12.5px] text-muted underline underline-offset-2 hover:text-ink" href={TALK_URL}>
          Watch the talk
        </a>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-4 md:grid-cols-4">
        {REPORTED.map((r) => (
          <div key={r.label} className="min-w-0">
            <div className="font-serif text-[1.6rem] leading-tight text-ink tabular-nums">{r.value}</div>
            <div className="text-[13px] text-muted">{r.label}</div>
            {r.hint && <div className="mt-0.5 text-[11.5px] text-faint">{r.hint}</div>}
          </div>
        ))}
      </div>
      <p className="mt-4 text-[12.5px] leading-relaxed text-faint">
        These are Levi Strauss &amp; Co.&rsquo;s figures for their team, as presented by the speaker. This example cannot reproduce them; what it measures is on the Results page.
      </p>
    </Card>
  );
}
