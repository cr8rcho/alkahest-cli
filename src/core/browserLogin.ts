import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";

/**
 * Browser sign-in — the device-code flow behind a bare `alkahest login` (hosted ADR-134).
 *
 *   1. POST {api}/cli-auth {action:"start"}  → a secret device code + a short user code
 *   2. open {site}/cli-auth?code=XXXX-XXXX   → the person compares the code and approves
 *   3. POST {api}/cli-auth {action:"poll"}   → pending … until approved → a full-access token
 *
 * Nothing here reads stdin, on purpose: an agent runs this through a shell tool where nothing can
 * answer a prompt, and it only has to wait. For the same reason a pending request is remembered in
 * ~/.alkahest/login-pending.json: when the waiting command is killed (an agent's shell timeout,
 * Ctrl+C) before the person approves, the next `alkahest login` picks the same request back up
 * instead of handing out a code the person never saw.
 *
 * Returns a structured result and prints only through `log` — the caller owns stdout.
 */

export type BrowserLoginResult =
  | { ok: true; token: string; name: string }
  | { ok: false; reason: "denied" | "expired" | "error"; message: string };

interface Pending {
  apiUrl: string;
  deviceCode: string;
  userCode: string;
  uri: string;
  /** epoch ms */
  expiresAt: number;
  interval: number;
}

const PENDING_FILE = join(homedir(), ".alkahest", "login-pending.json");

function loadPending(apiUrl: string): Pending | null {
  try {
    const p = JSON.parse(readFileSync(PENDING_FILE, "utf8")) as Pending;
    // A few seconds of margin: a request about to expire is not worth resuming.
    if (p.apiUrl === apiUrl && p.deviceCode && p.expiresAt > Date.now() + 5_000) return p;
  } catch { /* none, or unreadable — start fresh */ }
  return null;
}

function savePending(p: Pending): void {
  mkdirSync(join(homedir(), ".alkahest"), { recursive: true });
  writeFileSync(PENDING_FILE, JSON.stringify(p, null, 2) + "\n", { mode: 0o600 });
  try { chmodSync(PENDING_FILE, 0o600); } catch { /* best effort (Windows) */ }
}

export function clearPending(): void {
  rmSync(PENDING_FILE, { force: true });
}

/** The machine's name as the approval page and the Tokens page show it. */
export function deviceName(): string {
  return hostname().replace(/\.local$/i, "").slice(0, 64) || "unknown device";
}

/**
 * Open a URL in the default browser. Resolves false when there is evidently no browser to open:
 * an SSH session, a Linux box without a display, or the opener failing to start.
 */
export function openBrowser(url: string): Promise<boolean> {
  if (process.env.SSH_CONNECTION || process.env.SSH_TTY) return Promise.resolve(false);
  if (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return Promise.resolve(false);
  const [cmd, args] =
    process.platform === "darwin" ? ["open", [url]]
    : process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
    : ["xdg-open", [url]];
  return new Promise((resolve) => {
    try {
      const child = spawn(cmd, args as string[], { stdio: "ignore", detached: true });
      child.once("error", () => resolve(false));
      child.once("spawn", () => { child.unref(); resolve(true); });
    } catch {
      resolve(false);
    }
  });
}

async function call(apiUrl: string, body: unknown): Promise<{ status: number; json: any } | { error: string }> {
  let res: Response;
  try {
    res = await fetch(`${apiUrl}/cli-auth`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    return { error: `could not reach ${apiUrl} (${err instanceof Error ? err.message : String(err)})` };
  }
  let json: any = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, json };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface BrowserLoginOptions {
  apiUrl: string;
  /** Don't try to open a browser; print the link only. */
  noBrowser?: boolean;
  log: (line: string) => void;
}

export async function browserLogin(opts: BrowserLoginOptions): Promise<BrowserLoginResult> {
  const { apiUrl, log } = opts;

  let pending = loadPending(apiUrl);
  if (pending) {
    log("Resuming the sign-in started earlier — approve it in your browser:");
    log(`  ${pending.uri}`);
  } else {
    const r = await call(apiUrl, { action: "start", client_name: deviceName() });
    if ("error" in r) return { ok: false, reason: "error", message: r.error };
    if (r.status === 404 && !r.json?.error) {
      return { ok: false, reason: "error", message: "This server doesn't offer browser sign-in. Use 'alkahest login --token alk_…'." };
    }
    if (r.status !== 200 || !r.json?.device_code) {
      return { ok: false, reason: "error", message: r.json?.message ?? r.json?.error ?? `sign-in could not start (${r.status})` };
    }
    pending = {
      apiUrl,
      deviceCode: r.json.device_code,
      userCode: r.json.user_code,
      uri: r.json.verification_uri_complete ?? r.json.verification_uri,
      expiresAt: Date.now() + (Number(r.json.expires_in) || 600) * 1000,
      interval: Number(r.json.interval) || 5,
    };
    savePending(pending);

    const opened = !opts.noBrowser && (await openBrowser(pending.uri));
    log(opened ? "Opening your browser to sign in…" : "Open this link on any device to sign in (your phone works):");
    log(`  ${pending.uri}`);
  }
  log("");
  log(`  Code: ${pending.userCode}  (check the browser shows the same)`);
  const minutes = Math.max(1, Math.round((pending.expiresAt - Date.now()) / 60_000));
  log(`  Waiting for approval… expires in ${minutes} min · Ctrl+C to stop (run 'alkahest login' again to resume)`);

  let interval = pending.interval;
  let failures = 0;
  while (Date.now() < pending.expiresAt) {
    await sleep(interval * 1000);
    const r = await call(apiUrl, { action: "poll", device_code: pending.deviceCode });
    if ("error" in r || r.status >= 500) {
      // A blip shouldn't end a sign-in the person may be approving right now.
      if (++failures >= 5) {
        return { ok: false, reason: "error", message: "error" in r ? r.error : r.json?.message ?? `poll failed (${r.status})` };
      }
      continue;
    }
    failures = 0;
    const status = r.json?.status;
    if (status === "pending") continue;
    if (status === "slow_down") { interval += 5; continue; }
    clearPending();
    if (status === "approved" && typeof r.json.token === "string") {
      return { ok: true, token: r.json.token, name: r.json.name ?? `CLI · ${deviceName()}` };
    }
    if (status === "denied") return { ok: false, reason: "denied", message: "Sign-in was cancelled in the browser." };
    if (status === "expired") return { ok: false, reason: "expired", message: "The code expired. Run 'alkahest login' again." };
    return { ok: false, reason: "error", message: r.json?.message ?? r.json?.error ?? `unexpected answer (${r.status})` };
  }
  clearPending();
  return { ok: false, reason: "expired", message: "The code expired after 10 minutes. Run 'alkahest login' again." };
}

/** Revoke a token on the server (it authenticates itself). Best effort: false on any failure. */
export async function revokeToken(apiUrl: string, token: string): Promise<boolean> {
  try {
    const res = await fetch(`${apiUrl}/cli-auth`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: "revoke" }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
