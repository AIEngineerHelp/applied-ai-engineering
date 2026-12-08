import { AskView } from "@/components/ask-view";
import { CATEGORY, loadGolden } from "@/lib/golden";

export default function Page() {
  const golden = loadGolden();
  const order = Object.keys(CATEGORY);
  const groups = order
    .map((c) => ({ category: c, ...CATEGORY[c], questions: golden.filter((g) => g.category === c).map(({ id, question, role }) => ({ id, question, role })) }))
    .filter((g) => g.questions.length);
  return <AskView groups={groups} />;
}
