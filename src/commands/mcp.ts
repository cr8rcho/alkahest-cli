import { REMOTE_MCP_ADD, REMOTE_MCP_URL } from "../core/mcpRegistration.js";

/**
 * `alkahest mcp` used to run the MCP server over stdio. The server moved to alkahest.app (hosted ADR-140):
 * agents connect to it directly, and the CLI only registers it. This stays for a while so a client still
 * configured with `alkahest mcp` gets a reason instead of a silent failure — it writes the way forward to
 * stderr (stdout belongs to the JSON-RPC stream a client expects) and exits non-zero.
 */
export function mcp(): void {
  process.stderr.write(
    [
      "[alkahest] `alkahest mcp` no longer runs a server — the alkahest MCP server is on alkahest.app now.",
      `  Run \`alkahest setup\` to register it with Claude Code, or add ${REMOTE_MCP_URL} to your agent`,
      `  (it signs in with your Alkahest account). By hand: ${REMOTE_MCP_ADD}`,
      "",
    ].join("\n"),
  );
  process.exitCode = 1;
}
