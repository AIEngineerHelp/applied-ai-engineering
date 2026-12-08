import { CompareView } from "@/components/compare-view";
import { loadGolden } from "@/lib/golden";

export const metadata = { title: "Compare search — Fernhill Knowledge" };

export default function Page() {
  const golden = loadGolden();
  const pick = (cat: string, n: number) => golden.filter((g) => g.category === cat && g.relevantDocs.length).slice(0, n).map((g) => ({ question: g.question, role: g.role, category: cat }));
  const examples = [...pick("keyword", 3), ...pick("paraphrase", 3), ...pick("table", 2)];
  return <CompareView examples={examples} />;
}
