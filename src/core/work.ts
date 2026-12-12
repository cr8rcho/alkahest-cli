/**
 * Work presence (hosted ADR-139) as the CLI sees it: the shape of a `working` entry on the tasks and
 * issues the hosted API returns. Starting and stopping work is an MCP tool on the hosted server
 * (hosted ADR-140), so the CLI only reads it.
 */
export interface WorkingEntry {
  /** The tool, raw (hosted ADR-138), e.g. "claude-code/2.1.4". */
  client: string | null;
  /** Whose agent (display name) — set on issues, where it may be a teammate's. */
  user: string | null;
  /** The token user's own session(s). */
  mine: boolean;
  note: string | null;
  branch: string | null;
  since: string;
  seen_at: string;
}
