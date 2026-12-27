#!/usr/bin/env node
import { createRequire } from "node:module";
import { Command } from "commander";
import { scan } from "./commands/scan.js";
import { mcp } from "./commands/mcp.js";
import { publish } from "./commands/publish.js";
import { login } from "./commands/login.js";
import { status } from "./commands/status.js";
import { logout } from "./commands/logout.js";
import { link, setup } from "./commands/setup.js";
import { notesImport } from "./commands/notes.js";
import { docsInitCmd, presetInstallCmd, presetsList, presetUpdateCmd } from "./commands/presets.js";
import { update } from "./commands/update.js";
import { maybeNotifyUpdate } from "./core/version.js";
import { migrateMcpRegistrationOnce } from "./core/mcpRegistration.js";

const require = createRequire(import.meta.url);
const pkg = require("../package.json") as { version: string };

const program = new Command();

program
  .name("alkahest")
  .description("Screen-graph CLI that reverse-engineers a product from code (static analysis → product map)")
  .version(pkg.version)
  // Once per machine, before the first command of this version: a Claude Code registration of the old
  // local MCP server (`alkahest mcp`) is switched to the remote one (hosted ADR-140). Not for `mcp`
  // itself — that one only explains the move.
  .hook("preAction", (_cmd, action) => {
    if (action.name() !== "mcp") migrateMcpRegistrationOnce();
  });

program
  .command("scan")
  .description("Analyze a project → .alkahest/map.json (incremental by default; view via 'publish')")
  .argument("[path]", "project path to analyze", ".")
  .option("--full", "ignore the baseline and rescan everything", false)
  .action(async (path: string, opts: { full: boolean }) => {
    await scan(path, opts);
    await maybeNotifyUpdate();
  });

program
  .command("status")
  .description("are you signed in, and where does this checkout publish?")
  .argument("[path]", "project path", ".")
  .option("--json", "print the raw payload", false)
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action(async (path: string, opts: { json?: boolean; api?: string }) => {
    await status({ path, ...opts });
  });

program
  .command("login")
  .description("sign in through your browser (approve on alkahest.app); shows the current state when already signed in")
  .option("--force", "sign in again even when already signed in", false)
  .option("--no-browser", "print the sign-in link instead of opening a browser")
  .option("--token <token>", "save an alk_… token instead (from https://www.alkahest.app/home/tokens — CI, no browser)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action(async (opts: { token?: string; force?: boolean; browser?: boolean; api?: string }) => { await login(opts); });

program
  .command("setup")
  .description("make this folder ready for your agent: check sign-in, link it to a project (and name it in CLAUDE.md), register the alkahest MCP server (alkahest.app) with Claude Code once")
  .argument("[project]", "project slug or name (default: this folder's .mcp.json ALKAHEST_PROJECT, its current link, or a picker)")
  .option("--path <dir>", "folder to set up", ".")
  .option("--yes", "answer yes to every question (switch the link, clean up .mcp.json)", false)
  .option("--no-mcp", "don't register the MCP server")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action(async (project: string | undefined, opts: { path?: string; yes?: boolean; mcp?: boolean; api?: string }) => {
    await setup(project, opts);
  });

program
  .command("link")
  .description("link this folder to a project (writes .alkahest/project.json and the project line in CLAUDE.md) — no publish needed")
  .argument("[project]", "project slug or name (default: this folder's .mcp.json ALKAHEST_PROJECT, its current link, or a picker)")
  .option("--path <dir>", "folder to link", ".")
  .option("--yes", "answer yes to every question (switch the link, clean up .mcp.json)", false)
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action(async (project: string | undefined, opts: { path?: string; yes?: boolean; api?: string }) => {
    await link(project, opts);
  });

program
  .command("logout")
  .description("forget the saved API token (a browser sign-in token is revoked on the server too)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action(async (opts: { api?: string }) => { await logout(opts); });

program
  .command("publish")
  .description("upload .alkahest/map.json to the hosted viewer → a link (private until you share it)")
  .argument("[path]", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .option("--name <name>", "project name (first publish only)")
  .option("--workspace <slug>", "workspace the new project goes in (first publish only; needed when you can create in several)")
  .option("--slug <slug>", "update an existing project by slug (else resolved from the checkout)")
  .option("--map <slug>", "which code map to publish to (a project can hold several)")
  .action(async (path: string, opts: { api?: string; name?: string; workspace?: string; slug?: string; map?: string }) => {
    await publish(path, opts);
    await maybeNotifyUpdate();
  });

const notes = program
  .command("notes")
  .description("the hosted Note Map — bring a folder of markdown files in as notes (the note tools themselves are on the MCP server)");
notes
  .command("import")
  .description("import a folder of Obsidian-style .md files — one note per file, frontmatter properties harvested (tags etc. → props + registered schema), [[wikilinks]] render from the text (re-run to refresh: matches by title)")
  .argument("<dir>", "folder to walk recursively (dot-dirs like .obsidian are skipped)")
  .option("--map <slug>", "which note map the notes land on (omit when the project has just one)")
  .option("--exclude <name...>", "basenames to skip, e.g. --exclude index log")
  .option("--dry-run", "plan only: show what would be created/updated/linked", false)
  .option("--sources <file>", 'JSON { "present": [paths], "deleted": [paths] } from your version control: also list the map\'s notes that have no document any more')
  .option("--prune", "with --sources: send the notes of deleted documents to the Trash (restorable for 30 days)", false)
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((dir: string, opts: Parameters<typeof notesImport>[1]) => notesImport(dir, opts));
const preset = program
  .command("preset")
  .description("installable presets — packaged conventions your agent follows: account skills + note maps, plus a repo scaffold / sync script / CLAUDE.md snippet when the preset has them (as-built docs, llm-wiki)");
preset
  .command("list")
  .description("list the presets in the registry (the same list the web gallery and the MCP `presets` tool read)")
  .action(() => presetsList());
preset
  .command("install <id>")
  .description("install a preset: account skills (upsert by name, existing kept) + note maps, and the repo half when it has one (scaffold, reference script, CLAUDE.md snippet — opt-in append)")
  .option("--force", "overwrite existing same-name skills with the preset bodies (default: keep yours)", false)
  .option("--claude-md", "append the CLAUDE.md snippet without prompting (non-interactive runs print it instead)", false)
  .option("--path <dir>", "repo root for the preset's files, if it has any", ".")
  .option("--slug <slug>", "project slug for the note maps (defaults to the saved slug for --path; maps are skipped without one)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, opts: Parameters<typeof presetInstallCmd>[1]) => presetInstallCmd(id, opts));

preset
  .command("update")
  .argument("[id]", "preset id (default: every preset installed here)")
  .description("bring installed preset skills, reference script and CLAUDE.md snippet up to the preset's current version — unedited copies are replaced, edited ones merged (your edits kept; where an edit and a preset change hit the same lines the preset's win and the replaced lines are listed)")
  .option("--dry-run", "judge and report, write nothing", false)
  .option("--json", "machine-readable report (for agents)", false)
  .option("--adopt", "switch an edited/hand-written sync script to the preset's engine even when its staged notes can't be compared (after moving its settings into the config)", false)
  .option("--path <dir>", "repo root holding the preset's files", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string | undefined, opts: Parameters<typeof presetUpdateCmd>[1]) => presetUpdateCmd(id, opts));
// Aliases from the docs-only era (ADR-083): `docs init` and `presets` keep working.
const docs = program
  .command("docs")
  .description("alias — `docs init` is `preset install` (defaults to the as-built docs preset)");
docs
  .command("init")
  .description("alias of `alkahest preset install <id>` (default: as-built)")
  .option("--preset <id>", "preset id (see `alkahest preset list`)", "as-built")
  .option("--force", "overwrite existing same-name skills with the preset bodies (default: keep yours)", false)
  .option("--claude-md", "append the CLAUDE.md snippet without prompting (non-interactive runs print it instead)", false)
  .option("--path <dir>", "repo root to scaffold into", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path; note maps are skipped without one)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((opts: Parameters<typeof docsInitCmd>[0]) => docsInitCmd(opts));

program
  .command("presets")
  .description("alias of `alkahest preset list`")
  .action(() => presetsList());

program
  .command("mcp")
  .description("removed — the alkahest MCP server is on alkahest.app now; `alkahest setup` registers it")
  .action(() => mcp());

program
  .command("update")
  .description("update alkahest to the latest version on npm (--check: only report)")
  .option("--check", "only report current vs latest, don't change anything", false)
  .action((opts: { check: boolean }) => update(opts));

program.parseAsync().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
