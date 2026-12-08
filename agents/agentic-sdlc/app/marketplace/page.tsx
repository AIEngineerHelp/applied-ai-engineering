import { MarketplaceView } from "@/components/marketplace-view";
import { PageHeader } from "@/components/ui";
import { loadShelves } from "@/lib/app-data";

export default function MarketplacePage() {
  const shelves = loadShelves();
  return (
    <PageHeaderWrap counts={{ agents: shelves.agents.length, skills: shelves.skills.length, prompts: shelves.prompts.length, mcp: shelves.mcp.length }}>
      <MarketplaceView shelves={shelves} />
    </PageHeaderWrap>
  );
}

function PageHeaderWrap({ counts, children }: { counts: Record<string, number>; children: React.ReactNode }) {
  return (
    <>
      <PageHeader eyebrow="Marketplace" title="Four shelves: agents, skills, prompts and MCP servers">
        <p>
          The talk showed an internal portal where engineers share and rate what they build (theirs had 24 agents, 19 skills and 15 MCP servers). This is the same idea for this example&rsquo;s pack:{" "}
          {counts.agents} agents, {counts.skills} skills, {counts.prompts} prompts and {counts.mcp} mock MCP servers. Open any item to read the real file.
        </p>
      </PageHeader>
      {children}
    </>
  );
}
