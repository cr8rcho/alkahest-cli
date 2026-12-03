import { loadCredentials, resolveApiUrl, saveCredentials, type Credentials } from "../core/credentials.js";
import { browserLogin, revokeToken } from "../core/browserLogin.js";
import { authStatus, checkoutStatus } from "../core/status.js";
import { printStatus } from "./status.js";

/**
 * `alkahest login` — sign the CLI (and every MCP agent on this machine) in to your account.
 *
 *   alkahest login               not signed in: browser sign-in (opens alkahest.app, you approve,
 *                                the token comes back to the terminal — hosted ADR-134).
 *                                Already signed in: reports the state, like `alkahest status`.
 *   alkahest login --force       browser sign-in even when already signed in (switch accounts).
 *   alkahest login --token alk_… save a token made on the web's API tokens page (CI, no browser).
 *
 * Run BARE on a signed-in machine it reports instead of starting over — a bare auth command is
 * where people look first for "am I signed in?".
 */
export interface LoginOptions {
  /** The alk_… token from the web app. If omitted, we sign in through the browser. */
  token?: string;
  /** Sign in through the browser even when a working token is already saved. */
  force?: boolean;
  /** commander's --no-browser → false: print the link instead of opening it. */
  browser?: boolean;
  /** API base URL (or env ALKAHEST_API_URL). */
  api?: string;
}

const tag = (line: string) => (line && !line.startsWith(" ") ? `[alkahest] ${line}` : line);

/**
 * Save `token` as this machine's login. A token this CLI minted through the browser (and only
 * such a token) is revoked on the server when something replaces it, so re-running login doesn't
 * leave a trail of live tokens behind. A pasted token may be in use elsewhere — never touched.
 */
async function saveLogin(token: string, origin: Credentials["tokenOrigin"], api: string | undefined): Promise<string | null> {
  const creds = loadCredentials();
  const previous = creds.token;
  const previousOrigin = creds.tokenOrigin;
  const apiUrl = resolveApiUrl(api, creds);

  creds.token = token;
  if (origin) creds.tokenOrigin = origin;
  else delete creds.tokenOrigin;
  // Persist the API URL only when the user explicitly chose one; the hosted default
  // (resolveApiUrl's fallback) is left implicit so a future default change is picked up.
  const explicitApi = api || process.env.ALKAHEST_API_URL;
  if (explicitApi) creds.apiUrl = explicitApi.replace(/\/+$/, "");
  saveCredentials(creds);

  if (previous && previous !== token && previousOrigin === "browser") {
    return (await revokeToken(apiUrl, previous))
      ? "Revoked the previous browser sign-in token (replaced)."
      : "Couldn't revoke the previous browser sign-in token — revoke it at alkahest.app → API tokens.";
  }
  return null;
}

/** Verify the saved token rather than assume — a typo'd or revoked one would otherwise surface far away. */
async function verify(api: string | undefined): Promise<boolean> {
  const auth = await authStatus({ api });
  if (!auth.ok) {
    console.log("");
    printStatus(auth, checkoutStatus(".", auth));
    process.exitCode = 1;
    return false;
  }
  const ws = (auth.workspaces ?? []).map((w) => w.name || w.slug);
  console.log(ws.length
    ? `[alkahest] verified — ${auth.projects?.length ?? 0} project(s) across ${ws.join(", ")}.`
    : "[alkahest] verified — no projects yet; 'alkahest publish' creates your first.");
  return true;
}

/**
 * The browser sign-in, end to end: run the flow, save the token, verify it. Shared with
 * `alkahest setup`, which signs in here instead of stopping. Returns true when signed in.
 */
export async function signInWithBrowser(options: { api?: string; browser?: boolean; verifyAfter?: boolean } = {}): Promise<boolean> {
  const apiUrl = resolveApiUrl(options.api, loadCredentials());
  const res = await browserLogin({ apiUrl, noBrowser: options.browser === false, log: (l) => console.log(tag(l)) });
  if (!res.ok) {
    console.error(`✗ ${res.message}`);
    if (res.reason === "error") console.error("  No browser? Create a token at alkahest.app → API tokens and run 'alkahest login --token alk_…'.");
    process.exitCode = 1;
    return false;
  }
  const note = await saveLogin(res.token, "browser", options.api);
  console.log(`✓ Signed in. Token "${res.name}" saved to ~/.alkahest/credentials.json`);
  if (note) console.log(`  ${note}`);
  return options.verifyAfter === false ? true : verify(options.api);
}

export async function login(options: LoginOptions): Promise<void> {
  if (options.token !== undefined) {
    if (!options.token.startsWith("alk_")) {
      console.error("[alkahest] that doesn't look like a token (expected alk_…).");
      process.exitCode = 1;
      return;
    }
    const note = await saveLogin(options.token, undefined, options.api);
    console.log("[alkahest] logged in. Token saved to ~/.alkahest/credentials.json");
    if (note) console.log(`  ${note}`);
    await verify(options.api);
    return;
  }

  if (!options.force) {
    const auth = await authStatus({ api: options.api });
    if (auth.ok) {
      printStatus(auth, checkoutStatus(".", auth), { hint: false });
      console.log("\n  Already signed in. To sign in again, run 'alkahest login --force'.");
      return;
    }
    // A token that is there but rejected is worth naming before replacing it.
    if (auth.state === "invalid" || auth.state === "expired") {
      console.log(`[alkahest] the saved token is ${auth.state === "expired" ? "expired" : "invalid or revoked"} — signing in again.`);
    }
  }
  await signInWithBrowser({ api: options.api, browser: options.browser });
}
