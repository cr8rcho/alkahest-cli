import { DEFAULT_API_URL, loadCredentials, resolveApiUrl, saveCredentials } from "../core/credentials.js";
import { revokeToken } from "../core/browserLogin.js";

/**
 * `alkahest logout` — forget the saved token.
 *
 * Deliberately narrow: it clears `credentials.token` and NOTHING else. The other two keys are not
 * credentials — `apiUrl` is a destination setting (a self-hoster logging out and back in expects
 * their server to survive) and `projects` is a path→slug cache that `.alkahest/project.json`
 * already outranks in `resolveProject`. Bundling them behind a `--all` would mix "sign me out"
 * with "forget my config"; `gh auth logout` / `npm logout` / `docker logout` all clear the
 * credential alone, and so does this.
 *
 * A token the browser sign-in minted (`tokenOrigin: "browser"`, hosted ADR-134) is ALSO revoked on
 * the server: this CLI created it, so nothing else depends on it. A pasted --token is only forgotten
 * locally — it may be in an MCP config or a connector URL too — and we say so rather than let
 * "signed out" imply more safety than it bought.
 */
export interface LogoutOptions {
  /** API base URL (or env ALKAHEST_API_URL) — where a browser sign-in token is revoked. */
  api?: string;
}

export async function logout(options: LogoutOptions = {}): Promise<void> {
  const creds = loadCredentials();
  const token = creds.token;
  const fromBrowser = creds.tokenOrigin === "browser";
  const envToken = Boolean(process.env.ALKAHEST_TOKEN);

  let revoked = false;
  if (!token) {
    console.log("[alkahest] no saved token — nothing to sign out of.");
  } else {
    if (fromBrowser) revoked = await revokeToken(resolveApiUrl(options.api, creds), token);
    delete creds.token;
    delete creds.tokenOrigin;
    saveCredentials(creds);
    console.log(revoked
      ? "[alkahest] signed out. Token revoked on the server and removed from ~/.alkahest/credentials.json"
      : "[alkahest] signed out. Token removed from ~/.alkahest/credentials.json");
  }

  const notes: string[] = [];
  if (token && !revoked) {
    notes.push(fromBrowser
      ? "Couldn't reach the server to revoke the token — revoke it at alkahest.app → API tokens."
      : "The token still works on the server — revoke it at alkahest.app → API tokens to cut it off for good.");
  }
  // A live ALKAHEST_TOKEN would silently re-authenticate the very next command, which looks like
  // the logout failed. Name it instead of leaving the user to discover it.
  if (envToken) {
    notes.push("ALKAHEST_TOKEN is set in this environment and still authenticates — unset it too.");
  }
  if (creds.apiUrl && creds.apiUrl !== DEFAULT_API_URL) {
    notes.push(`Still pointed at ${creds.apiUrl} — 'alkahest login --api <url>' changes it.`);
  }
  if (notes.length) console.log(`\n  ${notes.join("\n  ")}`);
}
