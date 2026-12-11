/**
 * Which tool is driving alkahest (hosted ADR-138). Every call to the hosted API carries it as the
 * `x-alkahest-client` header; the service stores it on what the call wrote, and the web puts the
 * tool maker's mark (Anthropic, OpenAI, Google, …) on the agent chip instead of one generic robot.
 *
 * Where the name comes from:
 *   - local MCP (stdio): the `clientInfo` the MCP client sends in its handshake — one process per
 *     client, so a process-wide value (`setAgentClient`, called from the server's oninitialized);
 *   - remote connector (the web app mounts this server per request): the web route knows the caller
 *     and wraps the request in `withAgentClient`, which scopes the value to that request's async
 *     context, so concurrent requests on one server process never see each other's tool;
 *   - plain CLI commands: what the environment reveals (Claude Code sets CLAUDECODE=1 for the
 *     commands it runs), else nothing — the web then shows the generic mark.
 *
 * Self-reported and display-only: the service never gates anything on it.
 */
import { AsyncLocalStorage } from "node:async_hooks";

export const AGENT_CLIENT_HEADER = "x-alkahest-client";

const scoped = new AsyncLocalStorage<string | null>();
let processClient: string | null = null;

/** Keep a short printable token (the service cleans it again). */
export function cleanClient(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.replace(/[^A-Za-z0-9 ._/()@+:-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return v || null;
}

/** Record the MCP client this process serves: `name/version`, e.g. "claude-code/2.1.4". */
export function setAgentClient(name: string | undefined, version?: string): void {
  const v = cleanClient(name ? (version ? `${name}/${version}` : name) : null);
  if (v) processClient = v;
}

/** Run `fn` with `client` as the tool name of every hosted call it makes (remote connector). */
export function withAgentClient<T>(client: string | null | undefined, fn: () => T): T {
  return scoped.run(cleanClient(client), fn);
}

function fromEnv(): string | null {
  if (process.env.CLAUDECODE === "1") return "claude-code";
  return null;
}

/** The tool name for this call, or null when nothing is known. */
export function currentAgentClient(): string | null {
  const s = scoped.getStore();
  if (s !== undefined) return s;
  return processClient ?? fromEnv();
}

/** Headers to spread into a hosted API request. */
export function agentClientHeaders(): Record<string, string> {
  const c = currentAgentClient();
  return c ? { [AGENT_CLIENT_HEADER]: c } : {};
}
