#!/usr/bin/env node
import { createRequire } from "node:module";
import { Command } from "commander";
import { scan } from "./commands/scan.js";
import { mcp } from "./commands/mcp.js";
import { hook } from "./commands/hook.js";
import { publish } from "./commands/publish.js";
import { login } from "./commands/login.js";
import { status } from "./commands/status.js";
import { logout } from "./commands/logout.js";
import { link, setup } from "./commands/setup.js";
import { commentsPull, commentsAdd, commentsReply, commentsResolve, commentsPromote } from "./commands/comments.js";
import { issuesPull, issuesAdd, issuesEdit, issuesStatus, issuesDone, issuesArchive, issuesLink, issuesMap, issuesRm, issuesPriority, issuesDue, issuesAssign, issuesComments, issuesComment, issuesReply, issuesResolveComment, issuesConfigShow, issuesConfigSet, issuesConfigReset } from "./commands/issues.js";
import { notesAdd, notesComment, notesComments, notesDelete, notesImport, notesLink, notesList, notesMap, notesProps, notesReply, notesResolveComment, notesRestore, notesShow, notesUpdate } from "./commands/notes.js";
import { docsInitCmd, presetInstallCmd, presetsList, presetUpdateCmd } from "./commands/presets.js";
import { skillsList, skillsShow } from "./commands/skills.js";
import { mapOverview, mapScreen, mapWhoCalls } from "./commands/map.js";
import { search } from "./commands/search.js";
import { tasksList } from "./commands/tasks.js";
import { mapsList, mapsCreate } from "./commands/maps.js";
import { projects } from "./commands/projects.js";
import { history } from "./commands/history.js";
import { update } from "./commands/update.js";
import { maybeNotifyUpdate } from "./core/version.js";

const require = createRequire(import.meta.url);
const pkg = require("../package.json") as { version: string };

const program = new Command();

program
  .name("alkahest")
  .description("Screen-graph CLI that reverse-engineers a product from code (static analysis → product map)")
  .version(pkg.version);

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
  .description("make this folder ready for your agent: check sign-in, link it to a project, register the MCP server once")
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
  .description("link this folder to a project (writes .alkahest/project.json) — no publish needed")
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
  .option("--slug <slug>", "update an existing project by slug (else resolved from the checkout)")
  .option("--map <slug>", "which code map to publish to (a project can hold several)")
  .action(async (path: string, opts: { api?: string; name?: string; slug?: string; map?: string }) => {
    await publish(path, opts);
    await maybeNotifyUpdate();
  });

const comments = program
  .command("comments")
  .description("work with comments left on this project's published map (hosted viewer)");
comments
  .command("pull")
  .description("pull map comments into .alkahest/comments.json for use during development")
  .argument("[path]", "project path", ".")
  .option("--open", "only unresolved comments", false)
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--map <slug>", "restrict to one code map's comments (defaults to this checkout's map)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action(async (path: string, opts: { open?: boolean; slug?: string; map?: string; api?: string }) => {
    await commentsPull(path, opts);
    await maybeNotifyUpdate();
  });
comments
  .command("promote")
  .description("promote the given comments into ONE alkahest issue on the issue map (targeted at their node) and link it back onto each")
  .argument("<ids...>", "comment ids to group into one issue (from 'comments pull')")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .option("--title <title>", "issue title (else derived from the comments)")
  .option("--map <slug>", "which issue map (a project can hold several)")
  .option("--type <type>", "issue type from the project's issue config (default: task)")
  .option("--status <status>", "status from the project's issue config (default: todo)")
  .option("--force", "promote even if some comments already carry an issue (creates a new one)", false)
  .action((ids: string[], opts: Parameters<typeof commentsPromote>[1]) => commentsPromote(ids, opts));
comments
  .command("add")
  .description("post a new comment on a screen/resource of the published map")
  .argument("<node>", "screen id/route/title, resource id/path/label, or 'map'")
  .requiredOption("--body <text>", "comment text")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--map <slug>", "which code map the comment is on (defaults to this checkout's map)")
  .option("--question", "ask a decision (notifies the people you mention, else the project owner)", false)
  .option("--mention <handle...>", "tag member(s) by name/handle — a question goes to them")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((node: string, opts: { body?: string; slug?: string; map?: string; api?: string; path?: string; question?: boolean; mention?: string[] }) => commentsAdd(node, opts));
comments
  .command("reply")
  .description("reply to an existing comment (id from 'comments pull')")
  .argument("<id>", "parent comment id")
  .requiredOption("--body <text>", "reply text")
  .option("--mention <handle...>", "tag member(s) by name/handle")
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, opts: { body?: string; api?: string; path?: string; mention?: string[] }) => commentsReply(id, opts));
comments
  .command("resolve")
  .description("mark a comment resolved (or reopen with --reopen) — author, map editor, or workspace owner/admin")
  .argument("<id>", "comment id (from 'comments pull')")
  .option("--reopen", "reopen instead of resolving", false)
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, opts: Parameters<typeof commentsResolve>[1]) => commentsResolve(id, opts));

const issues = program
  .command("issues")
  .description("work with this project's Issue Map — a map-shaped issue tracker on the hosted viewer");
issues
  .command("pull")
  .description("pull the issue graph into .alkahest/issues.json and print it (▶ = actionable now)")
  .argument("[path]", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--map <slug>", "restrict to one issue map within the project")
  .option("--archived", "include archived issues (📦 — hidden by default)", false)
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action(async (path: string, opts: { slug?: string; api?: string; map?: string; archived?: boolean }) => {
    await issuesPull(path, opts);
    await maybeNotifyUpdate();
  });
const issuesConfig = issues
  .command("config")
  .description("this project's issue statuses / types — show, or give the project its own (ADR-115)");
issuesConfig
  .command("show", { isDefault: true })
  .description("print the effective statuses and types, and whether the project overrides them")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((opts: Parameters<typeof issuesConfigShow>[0]) => issuesConfigShow(opts));
issuesConfig
  .command("set")
  .description("set the project's OWN statuses/types (e.g. copied from Jira) — each list given REPLACES that whole list; the workspace vocabulary is untouched")
  .option("--from <file>", "JSON file { statuses?: [...], types?: [...] } (the issues tool's issue_config shape round-trips)")
  .option("--statuses <json>", "inline statuses array, or null to inherit the workspace again")
  .option("--types <json>", "inline types array, or null to inherit the workspace again")
  .option("--reassign <old=new...>", "where issues of a vanishing id go (status:old=new / type:old=new; default status)")
  .option("--auto-reassign", "fill reassign gaps by meaning: status → same category, type → default", false)
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((opts: Parameters<typeof issuesConfigSet>[0]) => issuesConfigSet(opts));
issuesConfig
  .command("reset")
  .description("drop the project's own statuses / types / all so it inherits the workspace again")
  .argument("<key>", "statuses | types | all")
  .option("--auto-reassign", "move issues off vanishing ids by meaning", false)
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((key: string, opts: Parameters<typeof issuesConfigReset>[1]) => issuesConfigReset(key, opts));
issues
  .command("add")
  .description("create an issue (a node of the issue graph)")
  .argument("<title>", "issue title")
  .option("--type <type>", "node type from the project's issue config (default: task)")
  .option("--status <status>", "status id, or a category (backlog | todo | in_progress | done | canceled) to start by meaning (default: the project's default status)")
  .option("--body <markdown>", "issue body")
  .option("--priority <level>", "none | low | medium | high | urgent (default: none)")
  .option("--due <date>", "due date in YYYY-MM-DD")
  .option("--assignee <user-id>", "assign to a project member (user id)")
  .option("--parent <id>", "parent issue — creates a contains edge (epic → task)")
  .option("--target <key>", "code-map target: s:/r: node key, /route (planned screen), or a resource label")
  .option("--external-key <key>", "the source tracker's id (e.g. ABC-123) — unique per project; an existing issue with it is updated, not duplicated")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--map <slug>", "which issue map to add to (a project can hold several)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((title: string, opts: Parameters<typeof issuesAdd>[1]) => issuesAdd(title, opts));
issues
  .command("edit")
  .description("edit an issue's title, body, type, code-map target, props or parent epic (any subset in one call)")
  .argument("<id>", "issue id (from 'issues pull')")
  .option("--title <title>", "new title")
  .option("--body <markdown>", "new body ('none' clears)")
  .option("--type <type>", "node type from the project's issue config")
  .option("--target <key>", "code-map target: s:/r: node key, /route, or a resource label ('none' clears)")
  .option("--props <json>", "properties patch as a JSON object, shallow-merged (a null value deletes that key)")
  .option("--parent <id>", "move under another epic — replaces the contains parent ('none' detaches)")
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, opts: Parameters<typeof issuesEdit>[1]) => issuesEdit(id, opts));
issues
  .command("status")
  .description("move an issue to a status from the project's issue config (or by category: backlog / todo / in_progress / done / canceled)")
  .argument("<id>", "issue id (from 'issues pull')")
  .argument("<status>", "new status id, or a category name")
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, status: string, opts: { path?: string; api?: string }) => issuesStatus(id, status, opts));
issues
  .command("priority")
  .description("set an issue's priority (none | low | medium | high | urgent)")
  .argument("<id>", "issue id (from 'issues pull')")
  .argument("<level>", "none | low | medium | high | urgent")
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, level: string, opts: { path?: string; api?: string }) => issuesPriority(id, level, opts));
issues
  .command("due")
  .description("set or clear an issue's due date")
  .argument("<id>", "issue id (from 'issues pull')")
  .argument("<date>", "due date YYYY-MM-DD, or 'none' to clear")
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, date: string, opts: { path?: string; api?: string }) => issuesDue(id, date, opts));
issues
  .command("assign")
  .description("assign an issue to a project member (or 'none' to clear)")
  .argument("<id>", "issue id (from 'issues pull')")
  .argument("<user>", "member user id, or 'none' to unassign")
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, user: string, opts: { path?: string; api?: string }) => issuesAssign(id, user, opts));
issues
  .command("done")
  .description("mark an issue finished (moves it to the project's terminal status)")
  .argument("<id>", "issue id (from 'issues pull')")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, opts: { path?: string; slug?: string; api?: string }) => issuesDone(id, opts));
issues
  .command("archive")
  .description("put an issue away (📦 hidden from pull, never actionable — not deleted; undo with 'issues restore')")
  .argument("<id>", "issue id (from 'issues pull')")
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, opts: { path?: string; api?: string }) => issuesArchive(id, false, opts));
issues
  .command("restore")
  .description("bring an archived issue back (clears archived_at)")
  .argument("<id>", "issue id (from 'issues pull --archived')")
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, opts: { path?: string; api?: string }) => issuesArchive(id, true, opts));
issues
  .command("link")
  .description("connect two issues: <from> —kind→ <to> (blocks = from must finish first)")
  .argument("<from>", "issue id")
  .argument("<to>", "issue id")
  .option("--kind <kind>", "blocks | contains | relates", "blocks")
  .option("--remove", "remove the edge instead of adding it", false)
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((from: string, to: string, opts: { kind?: string; remove?: boolean; path?: string; api?: string }) => issuesLink(from, to, opts));
issues
  .command("map")
  .description("place an issue on an issue map, or take it off with --remove (maps are lenses over the issue pool; the issue is never deleted)")
  .argument("<id>", "issue id (from 'issues pull')")
  .option("--map <slug>", "target issue map (omit when the project has just one)")
  .option("--remove", "take the issue off the map instead of placing it", false)
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, opts: Parameters<typeof issuesMap>[1]) => issuesMap(id, opts));
issues
  .command("rm")
  .description("delete an issue (author or project owner only; its edges go with it)")
  .argument("<id>", "issue id")
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, opts: { path?: string; api?: string }) => issuesRm(id, opts));
issues
  .command("comments")
  .description("read issue discussion threads — the decision channel (? = open question)")
  .option("--issue <id>", "restrict to one issue's thread")
  .option("--open", "only unresolved comments (decisions awaiting an answer)", false)
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((opts: { issue?: string; open?: boolean; path?: string; slug?: string; api?: string }) => issuesComments(opts));
issues
  .command("comment")
  .description("post a note on an issue, or a decision question with --question")
  .argument("<id>", "issue id (from 'issues pull')")
  .requiredOption("--body <text>", "comment text")
  .option("--question", "post as a decision question (blocks the issue until resolved)", false)
  .option("--mention <handle...>", "tag member(s) by name/handle — routes 'waiting on you' to them")
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, opts: { body: string; question?: boolean; mention?: string[]; path?: string; api?: string }) => issuesComment(id, opts.body, opts));
issues
  .command("reply")
  .description("reply under an issue comment (id from 'issues comments')")
  .argument("<id>", "parent comment id")
  .requiredOption("--body <text>", "reply text")
  .option("--mention <handle...>", "tag member(s) by name/handle")
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, opts: { body: string; mention?: string[]; path?: string; api?: string }) => issuesReply(id, opts.body, opts));
issues
  .command("resolve")
  .description("resolve a decision question (or reopen it with --reopen)")
  .argument("<id>", "comment id (from 'issues comments')")
  .option("--reopen", "reopen instead of resolving", false)
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, opts: { reopen?: boolean; path?: string; api?: string }) => issuesResolveComment(id, opts));

const notes = program
  .command("notes")
  .description("the hosted Note Map — markdown notes on a mindmap canvas (cloud ADR-017/027)");
notes
  .command("add")
  .description("create a note (a markdown document node; connect it on the canvas)")
  .argument("<title>", "note title")
  .option("--body <markdown>", "note body (markdown)")
  .option("--note-slug <slug>", "explicit note address (default: derived from the title)")
  .option("--folder <path>", "tree-sidebar path like 'raw/articles' (omit = unfiled)")
  .option("--props <json>", "notebook property VALUES as a JSON object, e.g. --props '{\"status\": \"done\", \"topic\": \"ios\"}' (reserved key `tags` = string array)")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--map <slug>", "which note map to add to (a project can hold several)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((title: string, opts: Parameters<typeof notesAdd>[1]) => notesAdd(title, opts));
notes
  .command("list")
  .description("list a note map's notes and links (--q to search title/slug/body)")
  .option("--q <text>", "filter notes by title/slug/body substring")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--map <slug>", "restrict to one note map (default: all readable)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((opts: Parameters<typeof notesList>[0]) => notesList(opts));
notes
  .command("comments")
  .description("read review threads on notes (? = open question; 'outdated' = the quoted passage is gone)")
  .argument("[note]", "restrict to one note (slug or id)")
  .option("--open", "only unresolved threads", false)
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((note: string | undefined, opts: { open?: boolean; path?: string; slug?: string; api?: string }) => notesComments(note, opts));
notes
  .command("comment")
  .description("comment on a note — on a passage with --quote (the words as they read), or the whole note")
  .argument("<note>", "note slug (or id)")
  .requiredOption("--body <text>", "comment text")
  .option("--quote <text>", "the passage this is about, copied as it reads in the note")
  .option("--question", "ask a decision (notifies, stays open until resolved)", false)
  .option("--mention <handle...>", "tag member(s) by name/handle")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((note: string, opts: { body: string; quote?: string; question?: boolean; mention?: string[]; path?: string; slug?: string; api?: string }) => notesComment(note, opts.body, opts));
notes
  .command("reply")
  .description("reply under a note thread (id from 'notes comments')")
  .argument("<id>", "thread id")
  .requiredOption("--body <text>", "reply text")
  .option("--mention <handle...>", "tag member(s) by name/handle")
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, opts: { body: string; mention?: string[]; path?: string; api?: string }) => notesReply(id, opts.body, opts));
notes
  .command("resolve")
  .description("resolve a note thread (or reopen it with --reopen)")
  .argument("<id>", "thread id (from 'notes comments')")
  .option("--reopen", "reopen instead of resolving", false)
  .option("--path <dir>", "project path", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((id: string, opts: { reopen?: boolean; path?: string; api?: string }) => notesResolveComment(id, opts));
notes
  .command("show")
  .description("one note in full: body, connections and backlinks")
  .argument("<note>", "note slug (or id)")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--map <slug>", "which note map (a project can hold several)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((note: string, opts: Parameters<typeof notesShow>[1]) => notesShow(note, opts));
notes
  .command("link")
  .description("connect a note to an issue or a code-map node (note↔note links live in the body as [[refs]])")
  .argument("<from>", "source note slug (or id)")
  .argument("<to>", "target: issue:<uuid>, or code:s:…/code:r:…")
  .option("--remove", "disconnect instead", false)
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((from: string, to: string, opts: Parameters<typeof notesLink>[2]) => notesLink(from, to, opts));
notes
  .command("map")
  .description("move a note to a note map (a note lives on exactly ONE map — the maps are separate notebooks)")
  .argument("<note>", "note slug (or id)")
  .option("--map <slug>", "target note map (omit when the project has just one)")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((note: string, opts: Parameters<typeof notesMap>[1]) => notesMap(note, opts));
notes
  .command("import")
  .description("import a folder of Obsidian-style .md files — one note per file, frontmatter properties harvested (tags etc. → props + registered schema), [[wikilinks]] render from the text (re-run to refresh: matches by title)")
  .argument("<dir>", "folder to walk recursively (dot-dirs like .obsidian are skipped)")
  .option("--map <slug>", "which note map the notes land on (omit when the project has just one)")
  .option("--exclude <name...>", "basenames to skip, e.g. --exclude index log")
  .option("--dry-run", "plan only: show what would be created/updated/linked", false)
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((dir: string, opts: Parameters<typeof notesImport>[1]) => notesImport(dir, opts));
notes
  .command("update")
  .description("edit a note in place — the wiki's upsert half (update, don't re-add)")
  .argument("<note>", "note slug (or id)")
  .option("--title <text>", "new title")
  .option("--body <markdown>", "new body (replaces)")
  .option("--clear-body", "clear the body", false)
  .option("--rename <slug>", "new note address (slug)")
  .option("--folder <path>", "move the note in the tree sidebar (path like 'raw/articles')")
  .option("--unfile", "clear the folder (back to the tree root)", false)
  .option("--props <json>", "notebook property VALUES as a JSON object, shallow-merged (a null value deletes that key), e.g. --props '{\"status\": \"done\", \"topic\": null}'")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--map <slug>", "which note map (a project can hold several)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((note: string, opts: Parameters<typeof notesUpdate>[1]) => notesUpdate(note, opts));
notes
  .command("delete")
  .description("move a note to the project Trash (soft delete — restorable for 30 days); --reason is required")
  .argument("<note>", "note slug (or id)")
  .requiredOption("--reason <text>", "one-line reason (≤200 chars) — shown in the Trash and the activity journal")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--map <slug>", "which note map (a project can hold several)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((note: string, opts: Parameters<typeof notesDelete>[1]) => notesDelete(note, opts));
notes
  .command("props")
  .description("edit a note map's property schema — --define registers definitions, --remove unregisters them (removed defs keep their note values, shown 'unregistered')")
  .option("--define <spec...>", "register a definition 'key:type[:opt1,opt2]' (type ∈ text|select|multi|date|number|checkbox; options only for select/multi), e.g. --define status:select:todo,done topic:text")
  .option("--remove <key...>", "property definition key(s) to unregister (the reserved 'tags' key is refused)")
  .option("--map <slug>", "which note map (a project can hold several)")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((opts: Parameters<typeof notesProps>[0]) => notesProps(opts));
notes
  .command("restore")
  .description("bring a note back from the Trash (undoes a soft delete)")
  .argument("<note>", "note slug (or id)")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--map <slug>", "which note map (a project can hold several)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((note: string, opts: Parameters<typeof notesRestore>[1]) => notesRestore(note, opts));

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

const skills = program
  .command("skills")
  .description("your SKILLS — named markdown instructions an agent follows when writing for you (personal + team, cloud ADR-068/070); managed on the web, read here");
skills
  .command("list")
  .description("list your skills: name, team scope, and the contexts each is the default of")
  .option("--path <dir>", "project path (only used to find your token/API)", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action(async (opts: Parameters<typeof skillsList>[0]) => {
    await skillsList(opts);
    await maybeNotifyUpdate();
  });
skills
  .command("show")
  .description("print one skill's markdown body (pipe it into a prompt); personal wins on a name collision unless --team picks the team copy")
  .argument("<name>", "skill name")
  .option("--team <workspace>", "take the team copy shared in this workspace (slug)")
  .option("--path <dir>", "project path (only used to find your token/API)", ".")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((name: string, opts: Parameters<typeof skillsShow>[1]) => skillsShow(name, opts));

const maps = program
  .command("maps")
  .description("list or create the maps in a project (a project holds many code/issue/note maps)");
maps
  .command("list")
  .description("list the project's maps (code + issue + note) — handy when publish/issues report an ambiguous map")
  .argument("[path]", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--type <type>", "restrict to one type: code | issue | note")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action(async (path: string, opts: { slug?: string; type?: string; api?: string }) => {
    await mapsList(path, opts);
    await maybeNotifyUpdate();
  });
maps
  .command("create")
  .description("create a new map in the project")
  .argument("<slug>", "the new map's slug (lowercase letters, numbers, dashes)")
  .option("--type <type>", "code | issue | note (default: issue)")
  .option("--name <name>", "display name (defaults to the slug)")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((slug: string, opts: { type?: string; name?: string; path?: string; slug?: string; api?: string }) =>
    mapsCreate(slug, opts));

const mapCmd = program
  .command("map")
  .description("ask the product map — the same questions the MCP overview / get_screen / who_calls tools answer (local .alkahest/map.json, or --slug for the published map); JSON output");
mapCmd
  .command("overview")
  .description("screens and resources with their edge counts")
  .option("--path <dir>", "project path", ".")
  .option("--slug <project>", "read the PUBLISHED map of this project instead of the local map.json")
  .option("--map <slug>", "which code map when the project has several (with --slug; default: the oldest)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((opts: Parameters<typeof mapOverview>[0]) => mapOverview(opts));
mapCmd
  .command("screen")
  .description("one screen in full: features, components, navigation in/out, resource calls, summary/PRD")
  .argument("<screen>", "screen id, route or title")
  .option("--path <dir>", "project path", ".")
  .option("--slug <project>", "read the PUBLISHED map of this project instead of the local map.json")
  .option("--map <slug>", "which code map when the project has several (with --slug; default: the oldest)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((screen: string, opts: Parameters<typeof mapScreen>[1]) => mapScreen(screen, opts));
mapCmd
  .command("who-calls")
  .description("which screens call a resource (impact of changing it)")
  .argument("<resource>", "resource id, or a path/label substring")
  .option("--path <dir>", "project path", ".")
  .option("--slug <project>", "read the PUBLISHED map of this project instead of the local map.json")
  .option("--map <slug>", "which code map when the project has several (with --slug; default: the oldest)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action((resource: string, opts: Parameters<typeof mapWhoCalls>[1]) => mapWhoCalls(resource, opts));

program
  .command("search")
  .description("one query across this project's notes and issues and your tasks (title/body substring — the MCP search tool's twin)")
  .argument("<q>", "text to find")
  .option("--path <dir>", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--json", "print the raw result", false)
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action(async (q: string, opts: Parameters<typeof search>[1]) => {
    await search(q, opts);
    await maybeNotifyUpdate();
  });

const tasks = program
  .command("tasks")
  .description("your personal tasks (captured on the phone/web, processed by an agent) — read-only here; writes are MCP/web");
tasks
  .command("list")
  .description("open tasks, with pending thread notes / open questions flagged (--all includes done)")
  .option("--all", "include done tasks", false)
  .option("--project <slug>", "only tasks tagged to this project")
  .option("--q <text>", "title/body substring filter")
  .option("--standing <s>", "only important | normal | backlog tasks")
  .option("--path <dir>", "project path (only used to find your token/API)", ".")
  .option("--json", "print the raw payload", false)
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action(async (opts: Parameters<typeof tasksList>[0]) => {
    await tasksList(opts);
    await maybeNotifyUpdate();
  });

program
  .command("projects")
  .description("list your account's workspaces & projects (recover a slug after a move, etc.)")
  .option("--json", "print the raw payload", false)
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action(async (opts: { json?: boolean; api?: string }) => {
    await projects(opts);
    await maybeNotifyUpdate();
  });

program
  .command("history")
  .description("a code map's publish history — when each publish happened and what changed")
  .argument("[path]", "project path", ".")
  .option("--slug <slug>", "project slug (defaults to the saved slug for this path)")
  .option("--map <slug>", "which code map (defaults to this checkout's / the oldest)")
  .option("--limit <n>", "max versions to show (default 50)")
  .option("--api <url>", "API base URL (or env ALKAHEST_API_URL)")
  .action(async (path: string, opts: { slug?: string; map?: string; limit?: string; api?: string }) => {
    await history(path, opts);
    await maybeNotifyUpdate();
  });

program
  .command("mcp")
  .description("run the MCP server over stdio (agents query the product map; no key)")
  .action(() => mcp());

program
  .command("hook")
  .description("install/remove git hooks — run scan on commit/merge (diff-driven refresh)")
  .argument("<action>", "install | uninstall")
  .action((action: string) => hook(action));

program
  .command("update")
  .description("update alkahest to the latest GitHub release (--check: only report)")
  .option("--check", "only report current vs latest, don't change anything", false)
  .action((opts: { check: boolean }) => update(opts));

program.parseAsync().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
