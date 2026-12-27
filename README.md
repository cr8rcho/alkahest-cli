# Alkahest

**English** · [한국어](./README.ko.md)

> Reverse-engineer the product from the code, so people can make product decisions.

Alkahest is a CLI that **statically analyzes** a UI codebase and builds a **Product Map**.
It extracts screens as nodes, and the navigation between screens plus the API/data calls each screen makes as edges — then draws it as an interactive graph on the **hosted viewer ([alkahest.app](https://alkahest.app))** and helps you write PRDs and requirements. Scanning is local and free; **viewing a map happens on the hosted viewer** — sign up, `alkahest login`, and `publish` for a shareable link.

Platforms are **pluggable via adapters** — **21 today** across React (Next.js, React Router, Remix), Vue (Nuxt, Vue Router), Angular, Svelte, Astro, React Native, SwiftUI/UIKit, Jetpack Compose, Flutter, and server-rendered Django/Flask/Rails (+ plain HTML). The data model is platform-agnostic, so a new framework is just a new adapter.

Where the references (graphify, codegraph, Understand-Anything) build *code-symbol* graphs, Alkahest aims one level up — **screen-level product understanding** — for a target audience of **PMs / product folks**.

```
Screen ──navigate (Link / router.push / redirect)──▶ Screen
   │
   └──call (fetch / useQuery / server action)──▶ Resource (API endpoint / data)
```

## Two-layer graph

- **Nodes**: `Screen` (route/page) · `Resource` (the API/data a screen calls)
- **Edges**: `Transition` (screen → screen) · `Call` (screen → resource)
- When several screens call the same resource they share one node — so the graph reveals "which screens use `/api/orders` together" (data dependencies & change impact).

## No API key — the agent reasons

The core output `map.json` is **deterministic and needs no LLM key.** Alkahest never calls an LLM itself. When you want narrative output (summaries, PRDs, requirements), your **agent** does the reasoning: connect it to the Alkahest MCP server (hosted at alkahest.app), and Claude Code / Codex / Cursor query the published product map and write the prose themselves — no key, no SDK.

```
You ── "write a PRD for the checkout screen" ──▶ Agent (Claude Code / Codex)
                                                    │  get_screen / who_calls (MCP)
                                                    ▼
                                     alkahest.app/api/mcp  (reads the published map)
                                                    ▲
              alkahest scan → map.json ── publish ──┘  (deterministic, no key)
```

## Install

```bash
npm i -g @cr8rcho/alkahest      # the command is `alkahest`
# or run without installing:  npx @cr8rcho/alkahest <command>
```

From source (contributors):

```bash
git clone https://github.com/cr8rcho/alkahest-cli.git
cd alkahest-cli && npm install && npm run build && npm link
```

## Quickstart (Claude Code)

The full flow for a Claude Code user, from zero to a shared graph + PRDs on the hosted viewer:

```bash
# 1. Install alkahest:  npm i -g @cr8rcho/alkahest   (or build from source above + `npm link`)

# 2. In your project root, build the product map
cd ~/my-next-app
alkahest scan                 # → .alkahest/map.json

# 3. Publish it — this is where the map becomes viewable
#    (sign up at alkahest.app first; login opens your browser — approve the code it shows.
#     No browser, e.g. CI? create a token at alkahest.app/home/tokens and use --token alk_…)
alkahest login
alkahest publish              # → https://alkahest.app/p/<project>  (private until you share it from the viewer)

# 4. Connect your agent — links this folder to the project (and names it in CLAUDE.md) and registers
#    the hosted MCP server https://www.alkahest.app/api/mcp at Claude Code's user scope (once per machine)
alkahest setup
#   then restart Claude Code. The first time it uses the alkahest tools it asks you to sign in
#   to Alkahest in your browser (or run `/mcp` → alkahest → sign in)
```

Now just **talk to Claude Code** — it uses the alkahest MCP tools for you:

```
You:  "Give me an overview of this product's screens."
        → Claude calls overview → summarizes the structure.

You:  "Write a PRD for the checkout screen and the cart screen."
        → Claude calls get_screen / who_calls to read the structure,
          writes each PRD as a note (add_note) and links it to its
          screen (link_notes) — open the map and the note is there.

You:  "I changed the checkout flow — refresh the map."
        → Claude runs `alkahest scan && alkahest publish` in its shell
          and returns the link.
```

That's it: **scan → publish → setup → ask Claude.** No API key — Claude does the writing, Alkahest keeps it as notes next to your map. The MCP tools read the **published** map, so publish after you scan.

## Usage

Run it from the root of the project you want to analyze; outputs land in that project's `.alkahest/` folder.

```bash
alkahest scan          # analyze → .alkahest/map.json (incremental by default)
alkahest scan --full   # ignore the baseline and rescan everything
alkahest login         # sign in through your browser (approve on alkahest.app); signed in = show state. --force, --no-browser, --token alk_… (CI)
alkahest status        # are you signed in, and where does this checkout publish?
alkahest setup [proj]  # make this folder agent-ready: check sign-in (browser sign-in if needed), link it to a project, register the hosted MCP server with Claude Code once (idempotent; --yes, --no-mcp)
alkahest link [proj]   # link this folder to a project (.alkahest/project.json + the project block in CLAUDE.md) without publishing — slug or name; no arg = picker
alkahest logout        # forget the saved token (a browser sign-in token is revoked on the server; a pasted one stays live — revoke it on the web)
alkahest publish       # upload the map to the hosted viewer → shareable link (a first publish creates the project; --workspace <slug> says where)
alkahest notes import <dir>     # import an Obsidian-style folder of .md files: one note per file (--map, --exclude, --dry-run; re-run to refresh — idempotent by source_path prop, then title, so retitled docs update in place; files already current make no write call; `--sources` lists notes whose document is gone and `--prune` sends the deleted ones to the Trash — the as-built sync script passes both)
alkahest preset list            # list the installable presets — packaged conventions your agent follows (as-built docs, llm-wiki)
alkahest preset install <id>    # install one: account skills + note maps, plus the repo half when the preset has one (docs/ scaffold, reference sync script, CLAUDE.md snippet; --force, --claude-md, --slug) — everything rides public primitives, so your own setup loses nothing by skipping it. `alkahest presets` / `alkahest docs init` are aliases
alkahest preset update [id]     # bring installed preset skills / reference script / CLAUDE.md snippet up to the current version: unedited copies are replaced, edited ones merged (your edits kept; where an edit and a preset change hit the same lines the preset's win and the replaced lines are listed; a copy that can't be merged safely — your own rewrite, or a merge that wouldn't run — is left untouched and the preset's change printed). The as-built sync script is the preset's ENGINE — always replaced; your settings live in `scripts/sync-docs-maps.config.mjs`, which updates never touch (an edited old script switches only once the engine stages the same notes; `--adopt` forces it). --dry-run, --json, --adopt
alkahest update        # update to the latest release on npm (--check to only check)
```

Everything else — issues, notes, comments, tasks, skills, maps, search, publish history — is done by your agent through the [MCP tools](#agent-mcp-integration) (or on the web). The CLI keeps only the jobs that need your machine: your login, the folder link, scanning source, uploading the map, writing preset files into the repo, and importing a local folder of notes.

> **Multiple maps per project.** A hosted project is a container that can hold several **code maps**
> *and* several **issue** / **note maps** (e.g. `web` / `api` in a monorepo) — all equal, no privileged
> default. `alkahest publish --map <slug>` targets a code map (remembered per checkout in
> `.alkahest/project.json`) and `alkahest notes import --map <slug>` a note map; agents pass `map` to
> the MCP tools. Omit `--map` and the CLI uses the project's sole map of that type — the server asks
> you to pass `--map` only when there's more than one. Each map is shared at
> `alkahest.app/p/<project>/<map>`.

> **Lost a project's link?** A checkout remembers its project slug in `.alkahest/project.json`, but a
> fresh clone (or a project moved between workspaces) can lose it. `alkahest link` with no argument
> lists every project on your account to pick from; `alkahest link <slug>` re-links the checkout (or
> re-publish with `--slug <slug>`, which does the same). And `publish` won't blindly create a duplicate: when the checkout has **no link** —
> or its remembered project **was deleted on the web** (the old slug 404s) — it finds the project that
> matches this one and asks before overwriting. CI / non-interactive runs stop with the candidates and
> point you at `--slug` rather than guessing.
>
> **Several workspaces?** A first publish creates the project, and when you can create projects in more than
> one workspace it asks which one. `--workspace <slug>` answers up front; without a terminal it stops with the list.

### Map interactions (hosted viewer)

Your published map at `alkahest.app/p/<project>/<map>`:

- **Force-directed layout** — nodes settle naturally by their connections. A fixed seed keeps the layout the same every time.
- **Start point** is marked with a `▶` prefix on its label (app entry point / root route).
- **Hover** a node to highlight its connected edges and neighbors by color (preview).
- **Click** a screen to pin it — the right panel shows its features, transitions, and calls.
- **Drag** a node to move it (connected neighbors follow), **wheel/pinch** to zoom, drag empty space to pan.
- Top right: **🌗** light/dark toggle, **⤢ Fit** to frame the whole graph.
- Edges: solid = navigate, short dashes = contains, long dashes = call.

### Agent (MCP) integration

The Alkahest MCP server is **hosted** — agents connect straight to

```
https://www.alkahest.app/api/mcp
```

and sign in with your Alkahest account (OAuth). The CLI doesn't run an MCP server; it only registers this one with Claude Code. Then the agent reads the published map and **writes summaries / PRDs / requirements itself** — no key needed.

**Claude Code** — run `setup` in the repo:

```bash
alkahest setup my-project-a1b2c3
# registers the server at USER scope the first time, so the next repo only needs `alkahest link <project>`
# (the same registration by hand:  claude mcp add -s user --transport http alkahest https://www.alkahest.app/api/mcp)
```

Restart Claude Code; it asks you to sign in to Alkahest the first time it uses the tools (or run `/mcp`). That sign-in is separate from `alkahest login`, which covers the CLI's own commands — same account, approved once each. If Claude Code already has an `alkahest` server that `setup` didn't create, `setup` leaves it alone and tells you; if this repo's `.mcp.json` still has an `alkahest` entry for the old local server, it offers to delete it.

**Which project.** The hosted server can't see your folder, so the project travels in your repo's `CLAUDE.md`. `alkahest link` (and `setup`) write it as a small block of its own:

```
<!-- alkahest project -->
Alkahest project: `my-project-a1b2c3` — pass it as `project` to the alkahest MCP tools. (Written by `alkahest link`; run it again to change the project.)
<!-- /alkahest project -->
```

It goes just above the first alkahest preset block, else at the end of the file (`CLAUDE.md` is created if missing); running `link` again rewrites only that block. Outside a linked repo — a personal wiki, an issue backlog, a project that isn't code — just name the project; the `list_projects` tool lists the slugs. Notes, issues and maps never need the project to have been published.

**Claude** (web, desktop, mobile) — connect Alkahest from [Claude's connector directory](https://claude.ai/directory/alkahest).

**Other agents** (Codex, Cursor, …) — add `https://www.alkahest.app/api/mcp` as a remote (Streamable HTTP) MCP server, and sign in when it asks. A client that can't do OAuth can send a token instead — create one at **[alkahest.app/home/tokens](https://www.alkahest.app/home/tokens)** (the config keys vary by client):

```json
{
  "mcpServers": {
    "alkahest": {
      "type": "http",
      "url": "https://www.alkahest.app/api/mcp",
      "headers": { "Authorization": "Bearer alk_xxxxx" }
    }
  }
}
```

**Tools.** The full list, with what each one does, is at **[alkahest.app/docs/agent-tools](https://www.alkahest.app/docs/agent-tools)** — reading the published code map (`overview`, `get_screen`, `who_calls`), map comments, issues, notes, personal tasks, skills, maps, search, and "working on" presence. Summaries and PRDs are **notes**: the agent writes one with `add_note` and links it to the screen with `link_notes` (`code:s:<screen id>`). The code-map tools read the **published** map, so run `alkahest publish` after `alkahest scan`.

**Coming from the local server (`alkahest mcp`)?** Up to v0.1.121 the CLI ran the MCP server itself. The first command you run after updating switches a Claude Code registration of `alkahest mcp` to the hosted URL — once per machine, with a notice on stderr — and `alkahest setup` does the same. A registration you set up some other way is left as it is. `alkahest mcp` now only prints how to connect and exits. The Claude Desktop `.mcpb` bundle is gone too: add the hosted server in Claude Desktop as a custom connector, as on claude.ai.

**CLI sign-in.** `scan` needs no account. `publish`, `notes import` and `preset install` / `update` (the account half) use your `alkahest login` — it opens your browser, you approve, and the login is saved for every command on the machine (no browser? get a token at **[alkahest.app/home/tokens](https://www.alkahest.app/home/tokens)** and run `alkahest login --token alk_…`). In CI, set `ALKAHEST_TOKEN=alk_…` instead; a saved `alkahest login` wins over it. Commands that need a project take `--slug <slug>` when the folder isn't linked.

> `ALKAHEST_API_URL` (or `alkahest login --api <url>`) points the CLI at a different backend
> deployment. The backend is **not** part of this repo — the MIT scope is the scanner, the
> adapters and the local CLI — so unless you are developing against your own Supabase
> instance, leave it unset and the CLI talks to alkahest.app.

## Output — `.alkahest/`

```
.alkahest/
└─ map.json       # the canonical ProductMap (source of every output)
```

`map.json` is the only artifact the scan produces — it's what `publish` uploads (source code never leaves the machine), and the published copy is what the MCP tools read. Add `.alkahest/` to your `.gitignore`.

## Incremental scan

`scan` is **incremental** by default — it compares file hashes against `map.json`, re-parses only the changed screens, and preserves everything else. `--full` rescans from scratch.

## Scope & limitations

Adapters (21, under `src/core/adapters/`), grouped by framework:

- **React** — Next.js (app & pages router), React Router (Vite/CRA), Remix, plain JSX
- **Vue** — Nuxt, Vue Router, Vue SFC · **Angular** · **Svelte** (SvelteKit) · **Astro**
- **React Native** — Expo Router, React Navigation
- **iOS** — SwiftUI, UIKit · **Android** — Jetpack Compose · **Flutter**
- Server-rendered — **Django**, **Flask**, **Rails** · plain multi-page **HTML**

How a couple map source → graph:

| Adapter | Screen | Navigate | Call |
|---|---|---|---|
| **Next.js app-router** | `app/**/page.tsx` | `<Link>` · `router.push` · `redirect` | `fetch` · query hooks |
| **SwiftUI** | `struct X: View` | `NavigationLink` · `.sheet` · `.fullScreenCover` · `navigationDestination` | `URL(string:)` · `URLRequest` |

- **Limitations**: parsing is per file/view — features/calls inside imported child components aren't traced yet. Dynamic targets (`router.push(variable)`, a `useQuery` hook's URL, etc.) are marked "unresolved".
- The data model is platform-agnostic — a new platform is just one adapter under `src/core/adapters/`.

## Development

```bash
npm install
npm run build
node dist/cli.js scan examples/sample-next        # try it on the bundled fixture
node dist/cli.js scan examples/next-shell-mini   # app shell: layout sidebar + nav table + thin pages
npm run typecheck
```

The single source of truth for the design is [`ALKAHEST.md`](./ALKAHEST.md).

## License

MIT — see [LICENSE](./LICENSE). This covers everything in this repository
(the scanner, the adapters, and the local CLI). The hosted service at
alkahest.app — including the map viewer and the MCP server — is a separate,
closed codebase.
