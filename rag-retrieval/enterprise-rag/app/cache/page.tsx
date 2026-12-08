import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CacheView, type PairRow } from "@/components/cache-view";
import { config } from "@/lib/config";
import { adminAvailable } from "@/lib/http";

export const metadata = { title: "Semantic cache — Fernhill Knowledge" };
export const dynamic = "force-dynamic";

export default function Page() {
  const file = join(/*turbopackIgnore: true*/ process.cwd(), "results", "cache-pairs.json");
  const pairs: PairRow[] = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).pairs : [];
  return <CacheView pairs={pairs} defaultThreshold={config().CACHE_SIMILARITY} admin={adminAvailable()} />;
}
