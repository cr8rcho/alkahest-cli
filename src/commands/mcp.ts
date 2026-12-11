import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { buildServer } from "../mcp/server.js";
import { WorkKeeper } from "../core/work.js";

/**
 * Run the Alkahest MCP server over stdio (ALKAHEST.md §7, agent mode).
 * Connect from an agent's MCP config via `command: "alkahest", args: ["mcp"]`.
 * stdout is reserved for JSON-RPC, so never console.log here.
 *
 * One process = one agent session, which is what work presence (hosted ADR-139) builds on: the
 * keeper keeps this session's "Working" rows alive, and when the client closes stdio (the session
 * ended) or signals us, it removes them before the process exits.
 */
export async function mcp(): Promise<void> {
  const keeper = new WorkKeeper(process.cwd());
  const server = buildServer(undefined, { keeper });
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    await keeper.shutdown().catch(() => undefined);
    process.exit(0);
  };
  process.stdin.on("end", close);
  process.stdin.on("close", close);
  process.on("SIGTERM", close);
  process.on("SIGINT", close);
  await server.connect(new StdioServerTransport());
  // After connecting, the process stays alive while stdio is open.
}
