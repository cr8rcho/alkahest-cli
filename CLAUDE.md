# Alkahest — contributor & agent guide

Screen-graph CLI that reverse-engineers a product from code (static analysis →
product map), plus a hosted viewer so non-developers can read the map from a link.

## Language policy

- **All code is written in English.** Identifiers, comments, commit messages, log
  output, CLI strings, error messages, and inline docs — English only. Do not add
  Korean (or any non-English) text inside source files.
- **User-facing docs are bilingual, split by file.** Keep `README.md` (English, the
  default) and `README.ko.md` (Korean) in sync when one changes.
- `docs/*.md` may be written in the language that best serves their audience
  (internal operator notes are fine in Korean), but **anything shipped to end users
  or embedded in code stays English**.
- If asked to "translate", translate the README pair — never inject translations
  into source files.

## Architecture (open-core)

- **CLI** (`src/`) — public, MIT. **Only the jobs that need the local machine** (hosted ADR-140,
  v0.1.122): `scan`, `publish`, `login` / `logout` / `status`, `link` / `setup`,
  `notes import <dir>` (the only `notes` subcommand), `preset list|install|update` (+ aliases
  `docs init`, `presets`), `update`. Output goes to `<project>/.alkahest/` (`map.json` only).
  `mcp` survives only as a notice: it writes the way to the hosted server to stderr and exits 1.
- **Hosted service** — the web app (landing + `/home` + the `/p/{slug}` viewer), Supabase
  backend, paid-plan logic **and the MCP server** live in the **separate private
  [`alkahest`](../alkahest) repo** (open-core split). This MIT CLI talks to it through the
  `map.json` **data contract** + `alkahest publish` (and the edge functions behind `notes import`,
  `preset`, `login`); no renderer or MCP code is shared.

> **The MCP server is not in this repo (hosted ADR-140).** `src/mcp/`, `exports["./mcp"]`, the
> `@modelcontextprotocol/sdk` / `zod` deps and the `mcpb/` Claude Desktop bundle are gone. Agents
> connect straight to `https://www.alkahest.app/api/mcp` (OAuth; `Authorization: Bearer alk_…` for
> clients that can't), and the tool list is documented at https://www.alkahest.app/docs/agent-tools.
> **Adding or changing an MCP tool is a change in the `alkahest` repo** (`lib/mcp/server/` + that
> docs page) — a web deploy, no CLI release. The removed CLI commands (`hook`, `map …`, `issues`,
> `comments`, `notes` other than `import`, `skills`, `maps`, `search`, `tasks`, `projects`,
> `history`) are not coming back as API wrappers: their jobs are the MCP tools'. A new CLI command
> belongs here only when it needs this machine (its files, its login, its source tree).

> **`--map` (cloud ADR-011).** A hosted project can hold **many code/issue/note maps** (equal, no
> default), each with a per-project slug. `publish --map <slug>` and `notes import --map <slug>`
> pick one; the resolved code map is remembered in `.alkahest/project.json` (`{slug, mapSlug}`) +
> credentials. Without `--map` the server uses the project's sole map of the type, or returns
> `ambiguous_map` (surfaced as "pass --map"). Back-compatible — single-map projects are unaffected,
> so this did **not** bump `MIN_CLI_VERSION`. Resolution lives in `src/core/{publish,project}.ts`.

**There is no local viewer.** The old `alkahest view` command + `src/assets/dashboard.html`
renderer + local `index.html` emission were removed (2026-08, web repo ADR) — viewing a map
requires signing up and `publish`ing to the hosted viewer at `/p/{slug}` (a React renderer
owned by `alkahest`, ADR-008). The CLI's job is to build `map.json` and sync it.

## Auth model

The web app issues per-user `alk_` tokens (sha256-hashed in `api_tokens`). The CLI
authenticates with that token (agents on the hosted MCP server sign in separately, with OAuth); `publish` resolves it to a
user and auto-creates the project under their account. Plan limits are enforced
server-side in the `publish` edge function.

**How the CLI gets its token — browser sign-in (hosted ADR-134).** Bare `alkahest login` runs the
device-code flow in `core/browserLogin.ts`: `POST {api}/cli-auth {action:"start"}` → open
`{site}/cli-auth?code=XXXX-XXXX` (skipped over SSH, on Linux without a display, or with
`--no-browser`: the link is printed) → poll until the person approves on the web → a full-access
token named `CLI · {hostname}`. It never reads stdin, so an agent's shell tool can run it (and
`setup`, which calls the same `signInWithBrowser` when not signed in); the pending request lives in
`~/.alkahest/login-pending.json` (0600) so a killed command resumes the same code. Such a token is
saved with `tokenOrigin: "browser"`, and only that kind is revoked on the server (`cli-auth`
`revoke`) when `login --force`/`--token` replaces it or on `logout` — a pasted `--token` may also
live in an MCP config or a connector URL, so the CLI never revokes it. `--token alk_…` stays the
no-browser/CI path, and so is the `ALKAHEST_TOKEN` env (a saved login wins over it — `resolveToken`).
Hints point at bare `alkahest login`, not `login --token alk_…`.

**Which project — addressing vs. binding.** A project is addressed by its **slug**, not by
the folder you happen to be in. For CLI commands, `resolveProject` (`core/project.ts`) takes the
first of: explicit `--slug` → `.alkahest/project.json` → creds (path-keyed) → `ALKAHEST_PROJECT`
(the as-built sync script still reads that env). The middle two are written by `publish` and by
**`setup` / `link`** (`core/link.ts`, `commands/setup.ts`) — the publish-free binder, so a repo
with no code map can be bound too. Notes/issues/maps never required a publish: their edge
functions resolve the slug and never look at code maps. For **agents**, the hosted MCP server has
no folder, so `link` also writes the slug into the repo's `CLAUDE.md` as its own block
(`writeClaudeProjectLine`):

```
<!-- alkahest project -->
Alkahest project: `<slug>` — pass it as `project` to the alkahest MCP tools. (Written by `alkahest link`; run it again to change the project.)
<!-- /alkahest project -->
```

It goes just above the first `<!-- alkahest <id> preset` block (presets own their blocks, merged
by `preset update`), else at the end of the file; a re-link rewrites only this block.

**MCP registration is per machine, not per repo.** `alkahest setup` registers the hosted server
at Claude Code's **user** scope (`claude mcp add -s user --transport http alkahest
https://www.alkahest.app/api/mcp`, `core/mcpRegistration.ts`); Claude Code runs the OAuth sign-in
on first use (or `/mcp`) — `setup` can only point at it. An existing registration of the old local
server (`alkahest mcp`) is replaced; an `alkahest` entry set up any other way is left alone. Once per
machine, the first command after updating does the same replacement (`migrateMcpRegistrationOnce`,
a `preAction` hook in `cli.ts`; marker `~/.alkahest/mcp-registration.json`, notice on stderr).
`setup` / `link` also offer to delete a repo `.mcp.json` `alkahest` entry — it ran the local
server. Don't steer docs or hints back to a per-repo `.mcp.json` or to `ALKAHEST_TOKEN` /
`ALKAHEST_PROJECT` in an MCP config — that only ever applied to the local server.

## Build & checks

```bash
npm run build         # tsc
npm run typecheck     # tsc --noEmit
```

Run `npm run typecheck` before committing. Match the surrounding code style;
keep comments at the existing density.

## Releases / versioning

Distribution is **npm** (`@cr8rcho/alkahest`); latest-version **detection** is the **npm
registry's `latest` dist-tag** (same place the update installs from — a GitHub release whose
npm publish failed must not count as "newer"). `alkahest update` fetches
`registry.npmjs.org/@cr8rcho%2falkahest/latest`, compares it to the installed `package.json`
version (`--check` reports only), then updates: `git pull` + rebuild for a git checkout, else
`npm i -g @cr8rcho/alkahest@latest`. A failed registry probe is reported as "couldn't check"
(`reachable:false`), distinct from "nothing published".

**SemVer is keyed to the `map.json` schema contract** — the structure the CLI emits and
the hosted viewer renders — not to internal refactors:
- **patch** — no schema change.
- **minor** — additive *optional* fields (old maps still render fine).
- **major / breaking** — renamed / removed / restructured fields.

**Cut a release:**
1. Bump `package.json` `version` per the rule above. (`files` already ships `dist/`;
   `prepare` / `prepublishOnly` build it — nothing else to package.)
2. `gh release create vX.Y.Z --target main --title vX.Y.Z --notes "…"` — tag is `v` +
   the package version. The release triggers CI to publish `@cr8rcho/alkahest` to npm
   (Trusted Publishing / OIDC); once npm has it, `alkahest update` sees it.
3. **Only for a *breaking* `map.json` schema change:** bump `MIN_CLI_VERSION` in the
   `publish` edge function and redeploy it, so old clients get a clear 426
   "run `alkahest update`" instead of uploading a map the viewer can't render. That
   constant lives in the **alkahest** repo (`supabase/functions/publish/index.ts`).
   `MIN` locks out everyone below it — raise it only for genuine incompatibility; prefer
   additive schema changes so it rarely moves. (There is no `LATEST` constant — "a newer
   version exists" is detected client-side from the npm registry, so cutting the release in
   step 2 — which publishes to npm — is all the nudge needs.)

How users find out they're behind (all probe the npm registry, fail-soft):
- ambient one-line stderr notice after `scan` / `publish` (cached ~24h; opt out with
  `ALKAHEST_NO_UPDATE_NOTIFIER`),
- `alkahest update` / `alkahest update --check` on demand.
Shared logic: `src/core/version.ts`.
