import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { onPath } from "./link.js";

/**
 * Where agents get the alkahest tools (hosted ADR-140): the MCP server lives on alkahest.app, and an
 * agent connects to it directly — Claude Code signs in with OAuth the first time it uses it. The CLI no
 * longer runs an MCP server; it only registers the remote one with Claude Code (`setup`) and moves
 * machines that still have the old local registration (`claude mcp add … -- alkahest mcp`) over to it.
 */
export const REMOTE_MCP_URL = "https://www.alkahest.app/api/mcp";

/** The `claude mcp add` line `setup` runs — also what to tell people who register by hand. */
export const REMOTE_MCP_ADD = `claude mcp add -s user --transport http alkahest ${REMOTE_MCP_URL}`;

export type McpRegistration =
  /** No `claude` on PATH. */
  | "no_claude"
  /** Claude Code has no user-scope `alkahest`. */
  | "absent"
  /** The old local stdio server (`alkahest mcp`) that alkahest itself registered. */
  | "local"
  /** Already the remote server. */
  | "remote"
  /** A user-scope `alkahest` set up some other way — left alone. */
  | "other";

/**
 * Ask Claude Code what `alkahest` is at the user scope. Run from the temp dir so a project-scope
 * `.mcp.json` in the caller's folder can't answer for the user scope.
 */
export function mcpRegistration(): McpRegistration {
  if (!onPath("claude")) return "no_claude";
  const res = spawnSync("claude", ["mcp", "get", "alkahest"], { cwd: tmpdir(), encoding: "utf8", timeout: 20_000 });
  const out = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  if (!/Scope:\s*User/i.test(out)) return "absent";
  const field = (name: string) => out.match(new RegExp(`^\\s*${name}:\\s*(.+)$`, "im"))?.[1]?.trim() ?? "";
  const type = field("Type").toLowerCase();
  if (type === "stdio" && field("Command") === "alkahest" && field("Args") === "mcp") return "local";
  if (type === "http" && field("URL").replace(/\/+$/, "") === REMOTE_MCP_URL) return "remote";
  return "other";
}

/** `claude mcp add -s user --transport http alkahest <url>`. */
export function registerRemoteMcp(): { ok: boolean; message: string } {
  const res = spawnSync("claude", ["mcp", "add", "-s", "user", "--transport", "http", "alkahest", REMOTE_MCP_URL], {
    cwd: tmpdir(), encoding: "utf8", timeout: 20_000,
  });
  return { ok: res.status === 0, message: `${res.stdout ?? ""}${res.stderr ?? ""}`.trim() };
}

/** Replace the old local registration with the remote one. Only call it when `mcpRegistration()` is "local". */
export function replaceLocalMcp(): { ok: boolean; message: string } {
  const rm = spawnSync("claude", ["mcp", "remove", "alkahest", "-s", "user"], { cwd: tmpdir(), encoding: "utf8", timeout: 20_000 });
  if (rm.status !== 0) return { ok: false, message: `${rm.stdout ?? ""}${rm.stderr ?? ""}`.trim() };
  return registerRemoteMcp();
}

const MARK_FILE = join(homedir(), ".alkahest", "mcp-registration.json");

/**
 * Once per machine, on the first command after updating to a CLI without a local MCP server: if Claude
 * Code still has the old `alkahest mcp` registration, switch it to the remote server and say so on
 * stderr (stdout stays clean for `--json`). Only the entry alkahest registered itself is touched; one set
 * up differently is reported, not changed. Never throws — a failure leaves `alkahest mcp`'s notice to
 * point the way.
 */
export function migrateMcpRegistrationOnce(log: (line: string) => void = (l) => console.error(l)): void {
  try {
    try {
      if (JSON.parse(readFileSync(MARK_FILE, "utf8"))?.checked) return;
    } catch { /* first run */ }
    const state = mcpRegistration();
    let done = state !== "local";
    if (state === "local") {
      const r = replaceLocalMcp();
      done = r.ok;
      log(r.ok
        ? `[alkahest] Claude Code now reaches alkahest at ${REMOTE_MCP_URL} (it was the local \`alkahest mcp\`, which this version no longer runs). Claude Code asks you to sign in the first time it uses it — or run /mcp.`
        : `[alkahest] Couldn't switch Claude Code's \`alkahest\` server to ${REMOTE_MCP_URL}: ${r.message || "claude mcp failed"}. Run \`alkahest setup\` to try again.`);
    }
    if (done) {
      mkdirSync(join(homedir(), ".alkahest"), { recursive: true });
      writeFileSync(MARK_FILE, JSON.stringify({ checked: true, state, at: new Date().toISOString() }) + "\n");
    }
  } catch { /* never block a command on this */ }
}
