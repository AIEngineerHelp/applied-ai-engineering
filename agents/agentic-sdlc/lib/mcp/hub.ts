// Connects agents to the mock MCP servers through the official MCP client, over in-memory
// transports. Every call is checked against the calling agent's allow-list from its .agent.md
// frontmatter, and written to the audit log. A tool that is not on the list is refused.
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { McpServer } from "@modelcontextprotocol/server";
import { getAgent, isToolAllowed } from "../agent-pack.ts";
import type { McpCall } from "../gates/context.ts";
import { createAtlassianServer, loadAtlassianFixtures, type AtlassianState } from "./atlassian.ts";
import { createFigmaServer } from "./figma.ts";
import { createGithubServer } from "./github.ts";
import { createNewRelicServer } from "./new-relic.ts";

export class ToolNotAllowedError extends Error {}

export interface McpCallRecord {
  agent: string;
  server: string;
  tool: string;
  ok: boolean;
}

export class McpHub {
  private clients = new Map<string, Client>();
  readonly calls: McpCallRecord[] = [];
  readonly atlassian: AtlassianState;

  constructor(
    private opts: { work: string; pullsFile: string; atlassianFile?: string; onCall?: (r: McpCallRecord & { args: Record<string, unknown> }) => void },
  ) {
    this.atlassian = loadAtlassianFixtures();
  }

  private makeServer(server: string, agent: string): McpServer {
    switch (server) {
      case "atlassian":
        return createAtlassianServer(this.atlassian, agent, this.opts.atlassianFile);
      case "github":
        return createGithubServer({ work: this.opts.work, pullsFile: this.opts.pullsFile, actor: agent });
      case "new-relic":
        return createNewRelicServer();
      case "figma":
        return createFigmaServer();
      default:
        throw new Error(`no mock for MCP server ${server}`);
    }
  }

  private async client(server: string, agent: string): Promise<Client> {
    const key = `${server}:${agent}`;
    const existing = this.clients.get(key);
    if (existing) return existing;
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await this.makeServer(server, agent).connect(serverTransport);
    const client = new Client({ name: `${agent} (agentic-sdlc)`, version: "1.0.0" });
    await client.connect(clientTransport);
    this.clients.set(key, client);
    return client;
  }

  /** The MCP access one agent gets: only the tools its frontmatter allows. */
  forAgent(agentName: string): McpCall {
    const agent = getAgent(agentName);
    return async (server, tool, args) => {
      if (!isToolAllowed(agent, server, tool)) {
        this.calls.push({ agent: agentName, server, tool, ok: false });
        this.opts.onCall?.({ agent: agentName, server, tool, ok: false, args });
        throw new ToolNotAllowedError(`${agentName} may not call ${server}/${tool}: it is not on the allow-list in ${agent.file}`);
      }
      const client = await this.client(server, agentName);
      const response = (await client.callTool({ name: tool, arguments: args })) as { content: { type: string; text?: string }[]; isError?: boolean };
      const text = response.content.find((c) => c.type === "text")?.text ?? "";
      this.calls.push({ agent: agentName, server, tool, ok: !response.isError });
      this.opts.onCall?.({ agent: agentName, server, tool, ok: !response.isError, args });
      if (response.isError) throw new Error(`${server}/${tool} failed: ${text}`);
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    };
  }

  async close() {
    await Promise.all([...this.clients.values()].map((c) => c.close().catch(() => {})));
    this.clients.clear();
  }
}
