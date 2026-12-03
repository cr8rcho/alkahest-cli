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

- **CLI** (`src/`) — public, MIT. Commands: `scan`, `publish`, `login`,
  `mcp`, `hook`, `comments`, `issues`, `notes`, `update`. Output goes to `<project>/.alkahest/`
  (`map.json` only).
- **Hosted service** — the web app (landing + `/account` + the `/p/{slug}` viewer),
  Supabase backend, and paid-plan logic live in the **separate private
  [`alkahest`](../alkahest) repo** (open-core split). This MIT CLI talks to it
  through the `map.json` **data contract** + `alkahest publish`; no renderer code is
  shared. **One exception since 2026-08 (hosted ADR-095): the MCP server itself IS
  shared** — the hosted repo depends on this package (`exports["./mcp"]`) and mounts
  `buildServer(remote)` at `alkahest.app/api/mcp/{token}` as the claude.ai custom
  connector. See "Touching the MCP server?" below.

> **Touching the MCP server (`src/mcp/server.ts`)? The connector ships it too.**
> `buildServer(remote?)` has two consumers: local stdio (`alkahest mcp`, 47 tools) and the
> hosted remote connector (41 tools — `remote` mode skips scan/publish/set_summary/set_prd/
> comment_to_issue/check_version and reads the PUBLISHED map via `core/mapFetch.ts`). When you
> add or change a tool: (1) keep remote mode in mind — a tool that needs the local filesystem
> must be registered under `if (!remote)`, auth must flow through `withAuth(...)`, and
> user-facing error hints go through `hinted(...)`; (2) after the npm release, **bump the
> `@cr8rcho/alkahest` dep in the `alkahest` repo and deploy** — until that lands, the connector
> keeps serving the previous toolset. The subpath `exports["./mcp"]` is a public API surface:
> don't rename/remove `buildServer`, `RemoteOptions`, or the transport re-export without
> coordinating a web-repo change.

> **`--map` (cloud ADR-011).** A hosted project can hold **many code/issue/note maps** (equal, no
> default), each with a per-project slug. `publish --map <slug>`, `issues add/pull --map <slug>`,
> `notes add/list/show/update --map <slug>`
> pick one; the resolved code map is remembered in `.alkahest/project.json` (`{slug, mapSlug}`) +
> credentials. Without `--map` the server uses the project's sole map of the type, or returns
> `ambiguous_map` (surfaced as "pass --map"). Back-compatible — single-map projects are unaffected,
> so this did **not** bump `MIN_CLI_VERSION`. Resolution lives in `src/core/{publish,issues,project}.ts`.

**There is no local viewer.** The old `alkahest view` command + `src/assets/dashboard.html`
renderer + local `index.html` emission were removed (2026-08, web repo ADR) — viewing a map
requires signing up and `publish`ing to the hosted viewer at `/p/{slug}` (a React renderer
owned by `alkahest`, ADR-008). The CLI's job is to build `map.json` and sync it.

## Auth model

GitHub login (web `/account`) issues per-user `alk_` tokens (sha256-hashed in
`api_tokens`). The CLI/MCP authenticate with that token; `publish` resolves it to a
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
no-browser/CI path. Hints point at bare `alkahest login`, not `login --token alk_…`.

**Which project — addressing vs. binding.** A project is addressed by its **slug**, not by
the folder you happen to be in. `resolveProject` (`core/project.ts`) takes the first of:
explicit slug → `.alkahest/project.json` → creds (path-keyed) → `ALKAHEST_PROJECT`. The middle
two are written by `publish` and by **`setup` / `link`** (`core/link.ts`, `commands/setup.ts`) —
the publish-free binder, so a repo with no code map can be bound too. A folder nobody bound has
no slug, which is why every project-scoped MCP tool still takes a **`project`** param (CLI:
`--slug`) and why the env var stays as the last resort (a folder-less client pinned to one
project). Notes/issues/maps never required a publish: their edge functions resolve the slug and
never look at code maps. When adding a tool, pass the slug through `params.slug`; the answer to
`no_slug` is "pass `project`, or `alkahest setup <slug>` in this folder" — never "run publish first".

**MCP registration is per machine, not per repo.** `alkahest setup` registers the stdio server at
Claude Code's **user** scope (`claude mcp add -s user alkahest -- alkahest mcp`, no env): the
server takes the token from `alkahest login` and the project from its cwd (Claude Code starts
user-scope servers in the session's folder — measured 2026-11-27). Don't steer docs or hints back
to a per-repo `.mcp.json` carrying `ALKAHEST_TOKEN` / `ALKAHEST_PROJECT` — that copy-around
config is what `setup` replaces (it offers to strip those now-dead env lines).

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
4. **Did the release touch `src/mcp/server.ts` (or anything it pulls in)?** The hosted
   remote connector serves the version pinned in the **alkahest** repo's `package.json` —
   bump `@cr8rcho/alkahest` there, build, and push (Vercel deploys). Until then the
   connector keeps the previous toolset/behavior; local stdio users get the new one via
   `alkahest update` as usual. (Hosted ADR-095 — see "Touching the MCP server?" above.)

The release workflow also attaches **`alkahest.mcpb`** (the Claude Desktop one-click
bundle, `mcpb/` + `scripts/build-mcpb.mjs`) to every GitHub release. It is a thin
stdio↔HTTP bridge onto the hosted connector and carries **no tool logic** — tool changes
reach installed bundles through step 4's dep bump, with no bundle re-release. Only a
change to `mcpb/` itself (bridge, manifest, token form) alters the asset; already-installed
users then need a one-time reinstall (download the new .mcpb, double-click) — there is no
auto-update channel for bundles.

How users find out they're behind (all probe the npm registry, fail-soft):
- ambient one-line stderr notice after `scan` / `publish` (cached ~24h; opt out with
  `ALKAHEST_NO_UPDATE_NOTIFIER`),
- the MCP `check_version` tool (and the `publish` tool's result) — for agent-driven users,
- `alkahest update` / `alkahest update --check` on demand.
Shared logic: `src/core/version.ts`.
