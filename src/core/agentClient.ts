/**
 * Which tool is driving alkahest (hosted ADR-138). Every call to the hosted API carries it as the
 * `x-alkahest-client` header; the service stores it on what the call wrote, and the web puts the
 * tool maker's mark (Anthropic, OpenAI, Google, …) on the agent chip instead of one generic robot.
 *
 * The CLI learns it from the environment: Claude Code sets CLAUDECODE=1 for the commands it runs;
 * otherwise nothing is sent and the web shows the generic mark. (The MCP server, which knew its
 * client from the handshake, moved to the web app — hosted ADR-140.)
 *
 * Self-reported and display-only: the service never gates anything on it.
 */

export const AGENT_CLIENT_HEADER = "x-alkahest-client";

/** The tool name for this call, or null when nothing is known. */
export function currentAgentClient(): string | null {
  if (process.env.CLAUDECODE === "1") return "claude-code";
  return null;
}

/** Headers to spread into a hosted API request. */
export function agentClientHeaders(): Record<string, string> {
  const c = currentAgentClient();
  return c ? { [AGENT_CLIENT_HEADER]: c } : {};
}
