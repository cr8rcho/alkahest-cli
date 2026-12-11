/**
 * Work presence (hosted ADR-139): an agent session says "I am working on this task / issue".
 *
 * Presence, not a lock — `startWork` never refuses. It answers with the OTHER sessions already on
 * the item (their tool, whose agent, note, branch) so the agent can judge overlap from their notes.
 *
 * Liveness is a lease the SERVER of this session keeps, not the agent:
 *   - local MCP (stdio): one process per agent session. `WorkKeeper` mints the session id once,
 *     reads the working folder's git branch, and while this process has live rows it beats every
 *     few minutes — as long as the session shows activity: an alkahest tool call, or a file change
 *     in the working folder, within the last 30 minutes. When the process ends (the agent session
 *     closed), it removes its rows on the way out; a crash just stops the beats, and the rows lapse
 *     10 minutes later.
 *   - remote connector: no process outlives a request, so every tool call extends the rows of the
 *     connection (30-minute lease).
 * Finishing the item (complete_task / complete_issue to a done status) clears its rows server-side.
 */
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { join } from "node:path";
import { authContext, request, fail } from "./issues.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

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

export interface WorkItemRef {
  /** Task id (uuid). */
  task?: string;
  /** Issue uuid, or its project number (12 / "#12") together with `slug`. */
  issue?: string;
  /** Project slug — required with an issue number. */
  slug?: string;
}

export interface WorkResult {
  ok: boolean;
  item?: { kind: "task" | "issue"; id: string; title: string };
  others?: WorkingEntry[];
  expires_at?: string;
  removed?: number;
  count?: number;
  code?: string;
  message?: string;
}

interface Auth { api?: string; token?: string }

async function post(path: string, auth: Auth, body: Record<string, unknown>): Promise<WorkResult> {
  const ctx = authContext(path, auth, false);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  const res = await request(`${ctx.apiUrl}/work-sessions`, ctx.token, body);
  if (!res.ok) return fail(res, String(body.action));
  return { ok: true, ...(res.body ?? {}) };
}

export function startWork(path: string, p: Auth & WorkItemRef & { session: string; note?: string; branch?: string | null; ttl?: number }): Promise<WorkResult> {
  return post(path, p, {
    action: "start", session: p.session, task: p.task, issue: p.issue, slug: p.slug,
    ...(p.note !== undefined ? { note: p.note } : {}),
    branch: p.branch ?? undefined, ttl_minutes: p.ttl,
  });
}

export function stopWork(path: string, p: Auth & WorkItemRef & { session: string }): Promise<WorkResult> {
  return post(path, p, { action: "stop", session: p.session, task: p.task, issue: p.issue, slug: p.slug });
}

export function beatWork(path: string, p: Auth & { session: string; ttl?: number }): Promise<WorkResult> {
  return post(path, p, { action: "beat", session: p.session, ttl_minutes: p.ttl });
}

/** The remote connector's session key: stable per token, never the token itself. */
export function remoteSessionKey(token: string): string {
  return "remote-" + createHash("sha256").update(token).digest("hex").slice(0, 24);
}

const run = (cmd: string, args: string[], cwd: string): Promise<string | null> =>
  new Promise((res) => {
    execFile(cmd, args, { cwd, timeout: 4000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => res(err ? null : String(out)));
  });

/** The checkout's branch, or null (not a git folder, or a detached HEAD). */
export async function gitBranch(cwd: string): Promise<string | null> {
  const out = (await run("git", ["rev-parse", "--abbrev-ref", "HEAD"], cwd))?.trim();
  return out && out !== "HEAD" ? out.slice(0, 200) : null;
}

/** Newest change in the working folder, in ms: the last commit, or a changed/untracked file's mtime. */
export async function lastFolderChange(cwd: string): Promise<number | null> {
  const top = (await run("git", ["rev-parse", "--show-toplevel"], cwd))?.trim();
  if (!top) return null;
  let newest = 0;
  const ct = Number((await run("git", ["log", "-1", "--format=%ct"], top))?.trim());
  if (Number.isFinite(ct) && ct > 0) newest = ct * 1000;
  const status = await run("git", ["status", "--porcelain", "-z", "--untracked-files=all"], top);
  if (status) {
    const entries = status.split("\0").filter(Boolean).slice(0, 500);
    for (const e of entries) {
      const rel = e.slice(3);
      if (!rel) continue;
      try { newest = Math.max(newest, statSync(join(top, rel)).mtimeMs); } catch { /* deleted file */ }
    }
  }
  return newest || null;
}

const MIN = 60_000;
export const LOCAL_TTL_MIN = 10;
export const REMOTE_TTL_MIN = 30;
const BEAT_EVERY = 3 * MIN;
const ACTIVE_WINDOW = 30 * MIN;

/**
 * The local MCP process's half of the lease. One per process (= one agent session).
 * `touch()` on every tool call; `started()` after a successful start_work; `shutdown()` on exit.
 */
export class WorkKeeper {
  readonly session = "mcp-" + randomUUID();
  private branch: Promise<string | null>;
  private lastCall = Date.now();
  private timer: ReturnType<typeof setInterval> | null = null;
  private active = false;

  constructor(private readonly cwd: string, private readonly auth: () => Auth = () => ({})) {
    this.branch = gitBranch(cwd);
  }

  getBranch(): Promise<string | null> { return this.branch; }

  touch(): void { this.lastCall = Date.now(); }

  /** A start_work succeeded: make sure the beat runs. */
  started(): void {
    this.active = true;
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, BEAT_EVERY);
    this.timer.unref?.();
  }

  /** Is the session still doing something? An alkahest call, or a change in its folder, lately. */
  private async busy(now: number): Promise<boolean> {
    if (now - this.lastCall < ACTIVE_WINDOW) return true;
    const changed = await lastFolderChange(this.cwd);
    return changed != null && now - changed < ACTIVE_WINDOW;
  }

  private async tick(): Promise<void> {
    if (!this.active) return;
    if (!(await this.busy(Date.now()))) return; // idle: let the rows lapse
    const res = await beatWork(this.cwd, { ...this.auth(), session: this.session, ttl: LOCAL_TTL_MIN });
    if (res.ok && res.count === 0) {
      // Nothing live left (finished, stopped, or lapsed) — sleep until the next start_work.
      this.active = false;
      if (this.timer) { clearInterval(this.timer); this.timer = null; }
    }
  }

  /** The agent session is ending: remove this session's rows now instead of waiting them out. */
  async shutdown(): Promise<void> {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (!this.active) return;
    this.active = false;
    await Promise.race([
      stopWork(this.cwd, { ...this.auth(), session: this.session }),
      new Promise((r) => setTimeout(r, 2500)),
    ]);
  }
}
