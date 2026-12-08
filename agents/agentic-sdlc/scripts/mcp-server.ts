// Runs one mock MCP server over stdio, so you can point VS Code, Copilot CLI or the MCP Inspector at it:
//   npm run mcp -- atlassian | new-relic | figma | github --work <path to a git checkout>
import { join } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { createAtlassianServer } from "../lib/mcp/atlassian.ts";
import { createFigmaServer } from "../lib/mcp/figma.ts";
import { createGithubServer } from "../lib/mcp/github.ts";
import { createNewRelicServer } from "../lib/mcp/new-relic.ts";

const [name, ...rest] = process.argv.slice(2);
const flag = (f: string) => {
  const i = rest.indexOf(f);
  return i >= 0 ? rest[i + 1] : undefined;
};

function build() {
  switch (name) {
    case "atlassian":
      return createAtlassianServer(undefined, "stdio-client");
    case "new-relic":
      return createNewRelicServer();
    case "figma":
      return createFigmaServer();
    case "github": {
      const work = flag("--work");
      if (!work) throw new Error("github needs --work <path to a git checkout>");
      return createGithubServer({ work, pullsFile: join(work, "..", "pulls.json"), actor: "stdio-client" });
    }
    default:
      throw new Error("usage: npm run mcp -- atlassian | new-relic | figma | github --work <path>");
  }
}

const server = build();
await server.connect(new StdioServerTransport());
// stdout carries the protocol; log to stderr only.
console.error(`${name} mock MCP server running on stdio`);
