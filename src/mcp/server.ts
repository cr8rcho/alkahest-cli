import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { runScan, loadOrScan, loadMap } from "../core/pipeline.js";
import { emitMap } from "../core/emit.js";
import { publishMap } from "../core/publish.js";
import { pullComments, resolveComment, enrichComments, postComment, resolveNode, promoteComments } from "../core/comments.js";
import { pullIssues, createIssue, updateIssue, deriveIssueStates, doneStatus, pullIssueComments, postIssueComment, resolveIssueComment, mapIssue, setIssueConfig } from "../core/issues.js";
import { completeTask, createTask, postTaskComment, promoteTask, pullSkills, pullTaskComments, pullTasks, resolveTaskComment, saveSkill, updateTask } from "../core/tasks.js";
import { createNote, editPropDefs, getNote, linkNotes, mapNote, postNoteComment, pullNoteComments, pullNotes, resolveNoteComment, updateNote } from "../core/notes.js";
import { listMaps, createMap } from "../core/maps.js";
import { listPresets, readPresetBundle } from "../core/presets.js";
import { listProjects } from "../core/listProjects.js";
import { listHistory } from "../core/history.js";
import { findProjectRoot } from "../core/project.js";
import { checkForUpdate, cachedUpdateStatus } from "../core/version.js";
import { ICON_128_DATA_URI } from "./icon128.js";
import { setAgentClient } from "../core/agentClient.js";
import { beatWork, LOCAL_TTL_MIN, REMOTE_TTL_MIN, remoteSessionKey, startWork, stopWork, WorkKeeper } from "../core/work.js";
import { fetchPublishedMap } from "../core/mapFetch.js";
import { matchScreen, overview, screenDetail, whoCalls } from "../core/mapQuery.js";
import type { ProductMap, Screen } from "../core/types.js";

// Re-exported so the hosted repo's /api/mcp route needs no direct SDK dependency (ADR-095, hosted repo).
// withAgentClient: the hosted route scopes the caller's tool name to one request (hosted ADR-138).
export { withAgentClient } from "../core/agentClient.js";
export { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

const require = createRequire(import.meta.url);
const pkg = require("../../package.json") as { version: string };

/**
 * MCP server that lets agents (Claude Code/Codex/Cursor) query the product map (ALKAHEST.md §7).
 * No LLM key required — reasoning is done by the calling agent. Tools provide only deterministic structure.
 * Default target is the server's working directory (cwd). Each tool's `path` can point to a different project.
 *
 * Remote mode (hosted ADR-095): the SAME server, mounted behind the web app's /api/mcp/{token}
 * route as a claude.ai custom connector. `remote` carries the request's alk_ token + API base
 * into every core call (env/credential fallbacks never fire on a server), the local-only tools
 * (scan / publish / set_summary / set_prd / check_version) are not
 * registered, and the graph tools read the PUBLISHED map through the `map` edge function
 * instead of the local checkout.
 */
export interface RemoteOptions {
  /** alk_ API token every call authenticates with. */
  token: string;
  /** Functions base URL (default: the hosted service). */
  api?: string;
}

export function buildServer(remote?: RemoteOptions, opts: { keeper?: WorkKeeper } = {}): McpServer {
  const server = new McpServer({
    name: "alkahest",
    title: "Alkahest",
    version: pkg.version,
    // Connector-facing identity (MCP `icons`/`websiteUrl`): clients that render server metadata
    // (e.g. claude.ai custom connectors) show these instead of a generic placeholder glyph.
    // Data URI FIRST — claude.ai was observed rendering the pre-v8 indigo icon from a stale
    // image cache even though every live URL served v8; an embedded icon leaves no fetch for a
    // cache to intercept. The URL entries stay for clients that prefer them (`?v=` marks the
    // icon generation — bump it, and regenerate icon128.ts, when the brand icon changes). v9 points
    // at the rounded icon-mcp-* assets: the maskable icon-512 tile has square corners.
    websiteUrl: "https://www.alkahest.app",
    icons: [
      { src: ICON_128_DATA_URI, mimeType: "image/png", sizes: ["128x128"] },
      { src: "https://www.alkahest.app/icon-mcp-512.png?v=9", mimeType: "image/png", sizes: ["512x512"] },
      { src: "https://www.alkahest.app/icon.svg?v=9", mimeType: "image/svg+xml", sizes: ["any"] },
    ],
  });
  // Which tool this local server serves (hosted ADR-138): the MCP handshake's clientInfo, sent on every
  // hosted call so the web can mark the agent chip with the tool maker. One stdio process = one client.
  // Remote mode is stateless (no handshake on a tool call): the hosted route sets it per request instead.
  if (!remote) {
    server.server.oninitialized = () => {
      const c = server.server.getClientVersion();
      setAgentClient(c?.name, c?.version);
    };
  }
  const rootOf = (path?: string) => resolve(path ?? process.cwd());
  // Work presence (hosted ADR-139). Local: this process IS the agent session — the keeper holds its
  // session id and branch and keeps its rows alive while the session is busy. Remote: one session per
  // connector token, and every tool call extends its rows (no process outlives a request).
  const keeper = remote ? null : (opts.keeper ?? new WorkKeeper(process.cwd()));
  const workSession = remote ? remoteSessionKey(remote.token) : keeper!.session;
  {
    const register = server.registerTool.bind(server) as (...a: any[]) => any;
    (server as any).registerTool = (name: string, config: unknown, cb: (...a: any[]) => any) =>
      register(name, config, async (...args: any[]) => {
        if (keeper) {
          keeper.touch();
          return cb(...args);
        }
        // Remote: extend this connection's live rows alongside the call (a no-op when it has none).
        const [out] = await Promise.all([
          cb(...args),
          name === "start_work" || name === "stop_work"
            ? Promise.resolve()
            : beatWork(process.cwd(), { token: remote!.token, api: remote!.api, session: workSession, ttl: REMOTE_TTL_MIN }).catch(() => undefined),
        ]);
        return out;
      });
  }
  /** Thread the connector's token/api into a core call's params (no-op for local stdio). */
  const withAuth = <const T extends object>(params: T): T =>
    remote ? { ...params, token: remote.token, api: remote.api } : params;
  /** The product map: the local checkout's map.json, or (remote) the published bytes. */
  const getMap = async (path?: string, project?: string, mapSlug?: string): Promise<ProductMap | null> =>
    remote ? fetchPublishedMap({ api: remote.api, token: remote.token, project, mapSlug }) : loadOrScan(rootOf(path));
  const noMapMsg = remote
    ? "No published code map. Pass `project` (a slug from list_projects), and `map` when the project has several code maps."
    : "No screens, or unsupported project.";
  /** Remote connectors have no env/config to edit — steer those hints to the connector URL + `project` arg. */
  const hinted = (local: Record<string, string>): Record<string, string> =>
    remote
      ? {
          ...local,
          no_token: "The connector URL is missing its token — recreate it at alkahest.app → API tokens.",
          no_api: "The connector's API base is misconfigured.",
          no_slug: "Pass `project` — a slug from list_projects.",
          invalid_token: "The token in the connector URL is invalid or revoked — create a new one at alkahest.app → API tokens and update the connector.",
        }
      : local;

  if (!remote) server.registerTool(
    "scan",
    {
      title: "Scan project",
      description:
        "Statically analyze a React/Next project to create/update a product map (.alkahest/map.json). " +
        "Extracts screens, transitions between screens, and the API/data calls each screen makes. Returns a result summary (counts). " +
        "The map is viewed on the hosted viewer — run the publish tool for a shareable link.",
      inputSchema: { path: z.string().optional().describe("Project root (default: cwd)") },
    },
    async ({ path }) => {
      const result = runScan(rootOf(path));
      if (!result) return text("No screens found. Only Next app-router (page.* under app/ or src/app/) is supported.");
      const m = result.map;
      return json({
        framework: m.meta.framework,
        router: m.meta.router,
        screens: m.screens.length,
        resources: m.resources.length,
        transitions: m.transitions.length,
        calls: m.calls.length,
        mapPath: result.outFile,
      });
    },
  );

  server.registerTool(
    "overview",
    {
      title: "Product map overview",
      description:
        "Full product map overview: list of screens (route/title/feature count) and list of resources (label/number of calling screens). " +
        "Auto-scans if map.json is missing. Call this first to grasp the product structure at a glance.",
      inputSchema: {
        path: z.string().optional(),
        project: z.string().optional().describe("Which project (slug) — remote connectors read the PUBLISHED code map (slugs from list_projects). Ignored locally."),
        map: z.string().optional().describe("Which code map when the project has several (remote connectors only; default: the oldest)"),
      },
    },
    async ({ path, project, map: mapSlug }) => {
      const map = await getMap(path, project, mapSlug);
      if (!map) return text(noMapMsg);
      return json(overview(map));
    },
  );

  server.registerTool(
    "get_screen",
    {
      title: "Screen detail",
      description:
        "Full structure of one screen: UI features, outgoing/incoming transitions, called resources (API/data), components, and source location. " +
        "The agent can use this data to write a summary or PRD itself. Specify the screen by id/route/title.",
      inputSchema: {
        screen: z.string().describe("screen id / route / title"),
        path: z.string().optional(),
        project: z.string().optional().describe("Which project (slug) — remote connectors read the PUBLISHED code map (slugs from list_projects). Ignored locally."),
        map: z.string().optional().describe("Which code map when the project has several (remote connectors only; default: the oldest)"),
      },
    },
    async ({ screen, path, project, map: mapSlug }) => {
      const map = await getMap(path, project, mapSlug);
      if (!map) return text(noMapMsg);
      const s = matchScreen(map, screen);
      if (!s) return text(`Screen not found: ${screen}`);
      return json(screenDetail(map, s));
    },
  );

  server.registerTool(
    "who_calls",
    {
      title: "Resource callers (impact)",
      description:
        "Returns the screens that call a specific resource (API endpoint/data). For understanding data dependencies and change impact. " +
        "Specify the resource by id ('GET /api/orders') or a path fragment ('/api/orders').",
      inputSchema: {
        resource: z.string(),
        path: z.string().optional(),
        project: z.string().optional().describe("Which project (slug) — remote connectors read the PUBLISHED code map (slugs from list_projects). Ignored locally."),
        map: z.string().optional().describe("Which code map when the project has several (remote connectors only; default: the oldest)"),
      },
    },
    async ({ resource, path, project, map: mapSlug }) => {
      const map = await getMap(path, project, mapSlug);
      if (!map) return text(noMapMsg);
      return json(whoCalls(map, resource));
    },
  );

  // ---- write-back tools: the agent saves its prose into map.json; publish shows it on the hosted viewer ----

  if (!remote) server.registerTool(
    "set_summary",
    {
      title: "Set screen summary",
      description:
        "Save a one-line, PM-friendly summary ('what the user does here') onto a screen in map.json — it appears " +
        "in the screen's panel on the hosted viewer after the next publish. Write the summary yourself from get_screen data.",
      inputSchema: {
        screen: z.string().describe("screen id / route / title"),
        summary: z.string().describe("a 1-2 sentence summary in the user's language"),
        path: z.string().optional(),
      },
    },
    async ({ screen, summary, path }) => writeField(rootOf(path), screen, (s) => { s.summary = summary; }),
  );

  if (!remote) server.registerTool(
    "set_prd",
    {
      title: "Set screen PRD",
      description:
        "Save a PRD/requirements markdown onto a screen in map.json — it appears in the screen's panel on the " +
        "hosted viewer (rendered) after the next publish. Write the PRD yourself from get_screen / who_calls data.",
      inputSchema: {
        screen: z.string().describe("screen id / route / title"),
        prd: z.string().describe("PRD/requirements as markdown"),
        path: z.string().optional(),
      },
    },
    async ({ screen, prd, path }) => writeField(rootOf(path), screen, (s) => { s.prd = prd; }),
  );

  // ---- publish: upload the map to the hosted viewer for a shareable link ----

  if (!remote) server.registerTool(
    "publish",
    {
      title: "Publish to hosted viewer",
      description:
        "Upload this project's product map (.alkahest/map.json) to the hosted viewer (alkahest.app) and return its " +
        "link — viewed in the browser, no install. A new project is PRIVATE: the link opens only for its members and " +
        "invited people until the owner shares the map in the viewer (the result's `access` says which). Only " +
        "map.json is uploaded; source code never leaves the machine. Run 'scan' first if the map is missing. Auth uses an API token from the ALKAHEST_TOKEN " +
        "env var (set it in this server's MCP config) or a prior 'alkahest login'.",
      inputSchema: {
        path: z.string().optional().describe("Project root (default: cwd)"),
        name: z.string().optional().describe("Project name for the link (first publish only; defaults to folder name)"),
        slug: z.string().optional().describe("Update an existing project by slug (else resolved from the checkout/creds)"),
        map: z.string().optional().describe("Which code map to publish to (a project can hold several; omit when there's one). Passing a new slug creates that code map. List them with the maps tool."),
      },
    },
    async ({ path, name, slug, map }) => {
      const res = await publishMap(rootOf(path), { name, slug, mapSlug: map, source: "mcp" });
      if (!res.ok) {
        const hints: Record<string, string> = {
          no_map: "Run the scan tool first to build .alkahest/map.json.",
          no_token: "Not signed in — ask the user to run `alkahest login` in a shell (it opens their browser to approve; in Claude Code: `! alkahest login`); every agent on this machine picks it up.",
          no_api: "Set ALKAHEST_API_URL in this MCP server's config.",
          plan_limit: "Free plan project limit reached — upgrade to Pro for more.",
          invalid_token: "The API token is invalid or revoked — create a new one at alkahest.app → API tokens.",
          client_too_old: "This alkahest is too old to publish — run 'alkahest update'.",
          no_workspace: "This account has no workspace yet, and a first publish needs one to hold the new project. Ask the user to create one at alkahest.app/home, then call publish again — there is nothing to retry until they do.",
          ambiguous_map: "List the project's code maps with the maps tool, then call publish again with `map` set to one of them (or a new slug to create one).",
          ambiguous_project: "This checkout has no linked project and an existing one looks like it — do NOT create a duplicate. Pick a candidate's slug below (or use list_projects) and call publish again with `slug` set, or pass a deliberately new `name` to create a fresh project.",
        };
        const hint = hints[res.code ?? ""] ? ` ${hints[res.code ?? ""]}` : "";
        // Carry the structured map list (the edge function returns it) so the agent can pick without re-listing.
        const maps = res.maps?.length ? ` Maps: ${JSON.stringify(res.maps)}` : "";
        // Carry slug-less-publish candidates so the agent can re-publish with the right slug.
        const cands = res.candidates?.length
          ? ` Candidates: ${JSON.stringify(res.candidates.map((c) => ({ slug: c.slug, name: c.projectName, workspace: c.workspace, map: c.mapSlug })))}`
          : "";
        return text(`Publish failed (${res.code}): ${res.message}.${hint}${maps}${cands}`);
      }
      const v = await cachedUpdateStatus().catch(() => null);
      // Needs tail (cloud ADR-032): the server counts what's waiting on the token's user in this
      // project (unresolved decision questions + assigned issues). Surface it with an explicit
      // relay hint so agent-driven users hear about blocked decisions in their terminal.
      const waiting = (res.needs?.decisions ?? 0) + (res.needs?.assigned ?? 0);
      return json({
        ok: true,
        slug: res.slug,
        url: res.viewerUrl ?? res.mapUrl,
        created: res.created,
        ...(res.access
          ? {
              access: res.access,
              accessHint: res.access === "private"
                ? "Tell the user: the link is private — only they and people they invite can open it. To share, open the link → ⋯ → Share map."
                : "Anyone with the link can view it — no sign-in needed.",
            }
          : {}),
        ...(res.needs && waiting > 0
          ? {
              needs: res.needs,
              needsHint: `Tell the user: ${[
                res.needs.decisions > 0 ? `${res.needs.decisions} decision${res.needs.decisions === 1 ? "" : "s"}` : null,
                res.needs.assigned > 0 ? `${res.needs.assigned} assigned issue${res.needs.assigned === 1 ? "" : "s"}` : null,
              ].filter(Boolean).join(" and ")} waiting on them${res.needs.url ? ` at ${res.needs.url}` : ""}.`,
            }
          : {}),
        ...(v?.behind
          ? { updateAvailable: `${v.current} → ${v.latest}`, updateHint: "Tell the user to run: alkahest update" }
          : {}),
      });
    },
  );

  // ---- check_version: let the agent tell the user whether to update ----

  if (!remote) server.registerTool(
    "check_version",
    {
      title: "Check for alkahest updates",
      description:
        "Report the installed alkahest version vs the latest published on npm, so you can tell the user whether their " +
        "alkahest is current. If behind, tell them to run 'alkahest update' — you can't update through MCP (the CLI " +
        "updates itself and this MCP server must be restarted to pick it up). No project access; just a version check.",
      inputSchema: {},
    },
    async () => {
      const s = await checkForUpdate();
      return json({
        current: s.current,
        latest: s.latest,
        behind: s.behind,
        action: s.behind
          ? "Out of date — tell the user to run: alkahest update (then restart this MCP server)."
          : s.latest
            ? "Up to date."
            : s.reachable
              ? "Nothing published on npm to compare against."
              : "Couldn't reach the npm registry (offline/proxy?) — version status unknown.",
      });
    },
  );

  // ---- comments: read map comments and act on them in-editor ----

  server.registerTool(
    "comments",
    {
      title: "Map comments",
      description:
        "List the comments people left on this project's PUBLISHED map (hosted viewer). Each comment is joined to its " +
        "node's source location (screen → sourceFile/route/title, resource → path/label) so you can open the right file " +
        "and address it. Use this to drive development from feedback: read open comments, edit the code, then call " +
        "resolve_comment. Needs an API token (ALKAHEST_TOKEN in this server's config, or a prior 'alkahest login') " +
        "and the project named (see `project`).",
      inputSchema: {
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
        open: z.boolean().optional().describe("Only unresolved comments (default: false = all)"),
      },
    },
    async ({ path, open, project }) => {
      const root = rootOf(path);
      const res = await pullComments(root, withAuth({ open, slug: project }));
      if (!res.ok) {
        const hints: Record<string, string> = hinted({
          no_token: "Not signed in — ask the user to run `alkahest login` in a shell (it opens their browser to approve; in Claude Code: `! alkahest login`); every agent on this machine picks it up.",
          no_api: "Set ALKAHEST_API_URL in this MCP server's config.",
          no_slug: "Pass `project` — a slug from list_projects. To bind this folder for good, run `alkahest setup <slug>` in it (shell).",
          invalid_token: "The API token is invalid or revoked — create a new one at alkahest.app → API tokens.",
          not_found: "No accessible project for this slug.",
        });
        const hint = hints[res.code ?? ""] ? ` ${hints[res.code ?? ""]}` : "";
        return text(`Couldn't read comments (${res.code}): ${res.message}.${hint}`);
      }
      const map = remote ? await getMap(undefined, res.slug) : loadMap(res.root ?? root);
      const comments = map ? enrichComments(res.comments ?? [], map) : (res.comments ?? []);
      return json({ ok: true, slug: res.slug, count: comments.length, comments });
    },
  );

  server.registerTool(
    "resolve_comment",
    {
      title: "Resolve a map comment",
      description:
        "Mark a map comment resolved after you've addressed it (or reopen it with resolved:false). Pass the comment id " +
        "from the comments tool. Thread roots only. The comment author, an editor of the map, or a workspace owner/admin " +
        "can change it. Needs an API token.",
      inputSchema: {
        id: z.string().describe("Comment id (from the comments tool)"),
        resolved: z.boolean().optional().describe("true (default) to resolve, false to reopen"),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ id, resolved, path }) => {
      const res = await resolveComment(rootOf(path), id, resolved === undefined ? true : resolved, withAuth({}));
      if (!res.ok) {
        const hints: Record<string, string> = hinted({
          no_token: "Not signed in — ask the user to run `alkahest login` in a shell (it opens their browser to approve; in Claude Code: `! alkahest login`); every agent on this machine picks it up.",
          forbidden: "Only the comment author, an editor of the map, or a workspace owner/admin can resolve it.",
          not_found: "No comment with that id.",
        });
        const hint = hints[res.code ?? ""] ? ` ${hints[res.code ?? ""]}` : "";
        return text(`Resolve failed (${res.code}): ${res.message}.${hint}`);
      }
      return json({ ok: true, id: res.id, resolved: res.resolved });
    },
  );

  server.registerTool(
    "add_comment",
    {
      title: "Add a map comment",
      description:
        "Leave a NEW comment on a node of this project's published map. Specify the node by id/route/title (a screen) " +
        "or id/path/label (a resource/endpoint), or 'map' for the whole map. Use this to record feedback or a finding " +
        "while working. Set question=true to ask the project owner a decision about that screen/resource — it notifies " +
        "them and stays open until decided; read the answer with the comments tool, then resolve_comment. Needs an API " +
        "token; you must be the project owner or a collaborator.",
      inputSchema: {
        node: z.string().describe("screen id/route/title, resource id/path/label, or 'map'"),
        body: z.string().describe("the comment text"),
        question: z.boolean().optional().describe("Ask a decision (kind 'question') instead of leaving a note"),
        mention: z.array(z.string()).optional().describe("Member(s) to tag — names/handles (the issues tool lists project members). A question goes to them instead of the project owner; also write @name in body."),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ node, body, question, mention, path, project }) => {
      const root = findProjectRoot(rootOf(path));
      const map = remote ? await getMap(undefined, project) : loadOrScan(root);
      if (!map) return text(remote ? noMapMsg : "No map for this project — run the scan/publish tools first.");
      const n = resolveNode(map, node);
      if (!n) return text(`No node matches '${node}'. Use the overview tool to list screens/resources.`);
      const res = await postComment(root, withAuth({ node_key: n.node_key, anchor_kind: n.anchor_kind, anchor_label: n.anchor_label, body, slug: project, kind: question ? "question" : "note", mention }));
      if (!res.ok) {
        const hints: Record<string, string> = hinted({
          no_token: "Not signed in — ask the user to run `alkahest login` in a shell (it opens their browser to approve; in Claude Code: `! alkahest login`); every agent on this machine picks it up.",
          no_slug: "Pass `project` — a slug from list_projects. To bind this folder for good, run `alkahest setup <slug>` in it (shell).",
          forbidden: "Only the project owner or a collaborator can comment.",
        });
        return text(`Add comment failed (${res.code}): ${res.message}.${hints[res.code ?? ""] ? " " + hints[res.code ?? ""] : ""}`);
      }
      return json({ ok: true, id: res.comment?.id, kind: question ? "question" : "note", node_key: n.node_key, anchor_label: n.anchor_label });
    },
  );

  server.registerTool(
    "reply_comment",
    {
      title: "Reply to a map comment",
      description:
        "Post a reply under an existing comment (use the comment id from the comments tool) — e.g. to note that you've " +
        "addressed it. The reply inherits the parent's node/anchor. Needs an API token; owner or collaborator only.",
      inputSchema: {
        id: z.string().describe("parent comment id (from the comments tool)"),
        body: z.string().describe("the reply text"),
        mention: z.array(z.string()).optional().describe("Member(s) to tag — names/handles"),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ id, body, mention, path }) => {
      const res = await postComment(rootOf(path), withAuth({ parent_id: id, body, mention }));
      if (!res.ok) {
        const hints: Record<string, string> = hinted({
          no_token: "Not signed in — ask the user to run `alkahest login` in a shell (it opens their browser to approve; in Claude Code: `! alkahest login`); every agent on this machine picks it up.",
          not_found: "No comment with that id (parent).",
          forbidden: "Only the project owner or a collaborator can comment.",
        });
        return text(`Reply failed (${res.code}): ${res.message}.${hints[res.code ?? ""] ? " " + hints[res.code ?? ""] : ""}`);
      }
      return json({ ok: true, id: res.comment?.id, parent_id: id });
    },
  );

  // ADR-111: comments promote to an ALKAHEST issue (was: a GitHub issue via the local `gh` —
  // predates the Issue Map). Cloud-side creation, so the remote connector registers it too.
  server.registerTool(
    "promote_comment",
    {
      title: "Promote map comments to an issue",
      description:
        "Turn one or more code-map comments (ids from the comments tool) into ONE alkahest issue on the project's " +
        "issue map — the code-map twin of promote_task. The issue is targeted at the comments' node when they share " +
        "one, its body aggregates the comments (with replies), and each comment gets a 'promoted' badge linking to " +
        "it in the viewer. Use this to turn feedback into tracked work. Already-promoted comments are refused unless " +
        "force:true (makes a new issue). Needs an API token; editor only.",
      inputSchema: {
        ids: z.array(z.string()).min(1).describe("Comment ids to group into one issue (from the comments tool)"),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
        title: z.string().optional().describe("Issue title (else derived from the comments)"),
        map: z.string().optional().describe("Which issue map (slug) when the project has several"),
        type: z.string().optional().describe("Issue type from issue_config (default: task)"),
        status: z.string().optional().describe("Status from issue_config (default: todo)"),
        force: z.boolean().optional().describe("Promote even if some selected comments already carry an issue"),
      },
    },
    async ({ ids, path, title, map, type, status, force, project }) => {
      const res = await promoteComments(rootOf(path), ids, withAuth({ title, mapSlug: map, type, status, force, slug: project }));
      if (!res.ok) {
        const hints = hinted({
          no_token: "Not signed in — ask the user to run `alkahest login` in a shell (it opens their browser to approve; in Claude Code: `! alkahest login`); every agent on this machine picks it up.",
          no_slug: "Pass `project` — a slug from list_projects. To bind this folder for good, run `alkahest setup <slug>` in it (shell).",
          already_tracked: "Some comments already have an issue — pass force:true to promote again.",
          ambiguous_map: "This project has several issue maps — pass `map` (list them with the maps tool).",
          forbidden: "You need editor access to promote comments.",
          not_found: "One or more ids don't exist — list them with the comments tool.",
        });
        return json({ ok: false, error: res.code, message: res.message, hint: hints[res.code ?? ""], maps: res.maps });
      }
      return json({ ok: true, issue: res.issue, ids: res.ids });
    },
  );

  // ---- issues: the Issue Map — a map-shaped issue tracker on the hosted viewer ----

  const issueHints: Record<string, string> = hinted({
    no_token: "Not signed in — ask the user to run `alkahest login` in a shell (it opens their browser to approve; in Claude Code: `! alkahest login`); every agent on this machine picks it up.",
    no_api: "Set ALKAHEST_API_URL in this MCP server's config.",
    no_slug: "Pass `project` — a slug from list_projects. To bind this folder for good, run `alkahest setup <slug>` in it (shell).",
    invalid_token: "The API token is invalid or revoked — create a new one at alkahest.app → API tokens.",
    forbidden: "Only the project owner or a collaborator can write issues.",
    not_found: "Not found — list ids with the issues tool, or the project's issue maps with the maps tool.",
    ambiguous_map: "List the project's issue maps with the maps tool, then retry with `map` set to one (or create one with create_map).",
  });
  // `maps` (present on ambiguous_map / unknown-slug) is appended as JSON so the agent can pick a map
  // without a second round-trip to the maps tool.
  const issueFail = (what: string, code?: string, message?: string, maps?: { slug: string; name: string | null }[]) =>
    text(`${what} failed (${code}): ${message}.${issueHints[code ?? ""] ? " " + issueHints[code ?? ""] : ""}${maps?.length ? ` Maps: ${JSON.stringify(maps)}` : ""}`);

  server.registerTool(
    "issues",
    {
      title: "Issue Map graph",
      description:
        "Read this project's Issue Map: a dependency-first issue tracker drawn as a graph on the hosted viewer. " +
        "Returns issues (work items with per-project type/status), edges (blocks = dependency, contains = grouping, " +
        "relates), code-map links, and the project's issue_config (valid types/statuses — each status carries a " +
        "`category`: backlog | todo | in_progress | done | canceled, plus the team's `description`; use the category " +
        "when you mean the stage, the id when you mean that exact status). Each issue carries derived " +
        "state: done (terminal status), actionable (not done, nothing unfinished blocks it, and no open decision " +
        "question awaits an answer), and awaitingDecision (open_questions > 0) — use actionable issues to decide what " +
        "to work on next. Each issue also carries `working` (ADR-139): the agent sessions — yours or teammates' — on it " +
        "right now, with their notes; call start_work when you take one up. When you hit a decision you need the user to make mid-task, post it with ask_issue (the issue " +
        "stops being actionable until they answer and you resolve_issue_question). Read the thread with issue_comments. " +
        "Needs an API token and a named project — pass `project` (a slug from list_projects) unless the folder is a linked checkout or ALKAHEST_PROJECT is set. No publish required.",
      inputSchema: {
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
        open: z.boolean().optional().describe("Only issues that are not done (default: false = all)"),
        map: z.string().optional().describe("Restrict to one issue map (a project can hold several; omit when there's one). List them with the maps tool."),
        q: z.string().optional().describe("Filter issues by title/body substring (server-side). Edges/links stay unfiltered, so blockedBy may name issues outside the filtered list."),
        archived: z.boolean().optional().describe("Include archived issues (default: false — archived issues are 'put away' and hidden). Archived rows carry archived_at and are never actionable."),
        status: z.string().optional().describe("Only issues with this exact status id (see issue_config.statuses)"),
        category: z.enum(["backlog", "todo", "in_progress", "done", "canceled"]).optional().describe("Only issues whose status is in this category — e.g. in_progress = what is being worked on now"),
      },
    },
    async ({ path, open, map, q, archived, project, status, category }) => {
      const res = await pullIssues(rootOf(path), withAuth({ mapSlug: map, q, archived, slug: project }));
      if (!res.ok || !res.graph) return issueFail("Read issues", res.code, res.message, res.maps);
      const states = deriveIssueStates(res.graph);
      const categoryOf = new Map((res.graph.issue_config.statuses ?? []).map((s) => [s.id, s.category]));
      const issues = res.graph.issues
        .map((i) => ({ ...i, category: categoryOf.get(i.status) ?? null, ...states.get(i.id)! }))
        .filter((i) => !open || !i.done)
        .filter((i) => !status || i.status === status)
        .filter((i) => !category || i.category === category);
      return json({
        ok: true,
        slug: res.graph.slug,
        issue_config: res.graph.issue_config,
        // Which keys this project overrides itself (set_issue_config, ADR-115); issue_config is already effective.
        issue_config_overrides: res.graph.issue_config_overrides ?? { statuses: false, types: false },
        // The issue map's property schema (ADR-079) — issues carry their `props` values.
        prop_defs: res.graph.prop_defs ?? [],
        // Members = @mention targets for ask_issue (route a decision to a specific person, ADR-020 §9).
        members: res.graph.members,
        count: issues.length,
        issues,
        edges: res.graph.edges,
        links: res.graph.links,
      });
    },
  );

  server.registerTool(
    "add_issue",
    {
      title: "Add an issue",
      description:
        "Create a node on this project's Issue Map. Use it while planning with the user: each work item becomes an " +
        "issue, parent_id groups it under an epic (contains edge), and target ties it to the code map — pass an " +
        "existing node key ('s:…'/'r:…'), or a planned route ('/orders/refund') for a screen that doesn't exist yet " +
        "(it shows as a ghost node and auto-converges when a scan finds the real screen). type/status must come from " +
        "the project's issue_config (see the issues tool) — or pass category to start by meaning without knowing the ids. If the work ALREADY EXISTS as one of the user's tasks " +
        "(list_tasks), do not re-create it here — call promote_task on that task instead, so the task's lineage and " +
        "thread carry over. Needs an API token; owner or collaborator only.",
      inputSchema: {
        title: z.string().describe("Issue title"),
        type: z.string().optional().describe("Node type from issue_config (default: task)"),
        status: z.string().optional().describe("Status id from issue_config (default: the project's default status)"),
        category: z.enum(["backlog", "todo", "in_progress", "done", "canceled"]).optional().describe("Start by MEANING instead of a status id: the project's first status of this category (ADR-113). Ignored when status is given."),
        body: z.string().optional().describe("Issue body as markdown (requirements, context)"),
        priority: z.enum(["none", "low", "medium", "high", "urgent"]).optional().describe("Priority (default: none)"),
        due_on: z.string().optional().describe("Due date as YYYY-MM-DD"),
        assignee_id: z.string().optional().describe("Assign to a project member (user id)"),
        props: z.record(z.string(), z.any()).optional().describe("Issue properties (ADR-079, flat key→value): reserved key `tags` = string array; other keys should match the issue map's schema (see prop_defs in the issues tool) — unknown keys are kept but show as unregistered"),
        parent_id: z.string().optional().describe("Parent issue id — creates a contains edge (epic → task)"),
        target: z.string().optional().describe("Code-map target: 's:…'/'r:…' node key, '/route' (planned screen), or a resource label"),
        external_key: z.string().optional().describe("The source tracker's id (e.g. Jira 'ABC-123'). Unique per project: if an issue already carries it, that issue is UPDATED with the fields you pass instead of a duplicate being created (the result says created:false) — always set it when importing"),
        map: z.string().optional().describe("Which issue map to add to (a project can hold several; omit when there's one). List them with the maps tool, or create one with create_map."),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ title, type, status, category, body, priority, due_on, assignee_id, props, parent_id, target, external_key, map, path, project }) => {
      const targetFields = target
        ? {
            target_kind: (target.startsWith("s:") || target.startsWith("r:") ? "node" : target.startsWith("/") ? "route" : "resource") as
              "node" | "route" | "resource",
            target_key: target,
          }
        : {};
      const res = await createIssue(rootOf(path), withAuth({ title, type, status, category, body, priority, due_on, assignee_id, props, parent_id, external_key, mapSlug: map, slug: project, ...targetFields }));
      if (!res.ok || !res.issue) return issueFail("Add issue", res.code, res.message, res.maps);
      return json({ ok: true, created: res.created !== false, issue: res.issue });
    },
  );

  // ---- tasks: the PERSONAL lightweight sibling of an issue — a private checklist item (ADR-049/050) ----
  server.registerTool(
    "list_tasks",
    {
      title: "List tasks",
      description:
        "Read your PERSONAL tasks (ADR-050) — a private checklist item (title + done + optional due, a project tag, " +
        "and free tags); only you see it. Use tasks for your own quick throughput and issues for shared/team work that " +
        "needs a decision/code link. Returns open tasks by default (status:'all' includes done); pass `project` " +
        "(slug) to see only tasks tagged to it. **Read this before add_task when you are generating several tasks** — " +
        "update or skip what is already on the list instead of adding a near-duplicate. Each task carries " +
        "`pending_notes` / `open_questions` (ADR-062): unresolved thread input waiting on you — when either is > 0, " +
        "read it with task_comments, fold it into the body (update_task), then resolve_task_comment. Each task also " +
        "carries `url`, its page on the web — link it when you tell the user about a task, and `standing` " +
        "(ADR-135): 'important' (the user starred it — it leads their list), 'normal', or 'backlog' (parked, off " +
        "their Home). Pass `standing` to read just one of those. Each open task carries `working` (ADR-139): the agent " +
        "sessions on it right now, each with its `note` — check it before you start on a task (see start_work).\n\n" +
        "A task may carry `note_mode` ('keep'|'enrich', ADR-067): the user wants its CONTENT merged into a project " +
        "note. When asked to process these (\"인박스 처리\", \"merge my notes\", or the task itself is your assignment):\n" +
        "1. Collect the queue: every OPEN task with a note_mode, PLUS — a manual done is \"the work is finished\", " +
        "not \"cancel the note\" — recently-done ones (status:'all') whose thread has no merge report yet (check " +
        "task_comments for a kind:'result' reply; done + note_mode + a result = already processed, skip).\n" +
        "2. Gather the material — the task body plus its thread (task_comments).\n" +
        "3. Target: `note` (slug) if set → get_note it; else search the project's notes for the best home; no fit → " +
        "a NEW note via add_note, placed on the notebook (map) where its linked neighbors live.\n" +
        "4. 'keep' = fold the material in as-is (update_note replaces the WHOLE body: read first, integrate — fill " +
        "gaps, don't rewrite what's already said). 'enrich' = research/verify first (web/code search), cite sources, " +
        "and drop claims you can't confirm.\n" +
        "5. Write it the user's way (ADR-068/070): call `skills` once — the task's `skill` (name; its `skill_scope` " +
        "picks between a same-named personal and team entry) selects its instruction document, else use the one " +
        "whose default_for includes 'task_note'; follow that body (tone, structure, must-includes) while composing. " +
        "No skills / no default → your judgment.\n" +
        "6. Close the loop: reply_task (kind 'result') summarizing what went where — ALWAYS, it is the processed " +
        "marker — then complete_task (skip completing a task that was already done). Blocked (two candidate targets, " +
        "or your material contradicts the note)? ask_task and leave it — never guess over a conflict.\n" +
        "Needs an API token — no project or publish required.",
      inputSchema: {
        status: z.enum(["open", "all"]).optional().describe("open (default) = not done; all = include done"),
        project: z.string().optional().describe("Only tasks tagged to this project (slug)"),
        q: z.string().optional().describe("Filter by title/body substring (server-side)"),
        standing: z.enum(["important", "normal", "backlog"]).optional().describe("Only tasks with this standing — 'important' = what the user marked as most important"),
        path: z.string().optional().describe("Project root (default: cwd — used only to find your token/API)"),
      },
    },
    async ({ status, project, q, standing, path }) => {
      const res = await pullTasks(rootOf(path), withAuth({ status, project, q, standing }));
      if (!res.ok || !res.tasks) return issueFail("List tasks", res.code, res.message);
      return json({ ok: true, count: res.tasks.length, tasks: res.tasks });
    },
  );

  server.registerTool(
    "add_task",
    {
      title: "Add a task",
      description:
        "Add a PERSONAL task to the token user's list (ADR-050) — a private checklist item (title + optional body, due, " +
        "a project tag, free tags). Only they see it; it shows in their home Tasks band + activity feed (chipped as the " +
        'agent). Reach for it when you spot small personal work ("remind me to X", "add a task to Y") or when asked to ' +
        "surface work that might be getting missed. **No project or publish is required** — omit `project` for a personal " +
        "Inbox task. For shared/team work that needs a thread, decision, status, or code-map link, use add_issue instead " +
        "(a task can be promoted to an issue later with promote_task). Needs an API token.\n\n" +
        "WRITE A USEFUL TASK, not just a title:\n" +
        "- `title` — the action, imperative and specific ('Bump MIN_CLI_VERSION for the 0.2 map schema'), not a topic ('버전').\n" +
        "- `body` — markdown, and it RENDERS with clickable links, so put the context there: why it matters, what 'done' " +
        "looks like, and **a link to the evidence** as `[label](url)` — a repo file/PR/issue URL, or a hosted page like " +
        "`https://alkahest.app/p/<project-slug>/<map-slug>`. There is no separate link field; the body is where a pointer belongs. " +
        "A task that falls out of an issue should link that issue the same way, so the reader can jump to the thread.\n" +
        "- `dedup_key` — REQUIRED whenever you are re-scanning or generating a batch (anything that could run twice). " +
        "Re-posting the same key updates that task instead of piling up duplicates. Use a stable key derived from the " +
        "SUBJECT, not the wording — e.g. 'stale-doc:docs/deploy.md', not a hash of the sentence.\n" +
        "- `tags` — free labels, e.g. a batch: ['audit-2026-07']. Priority is NOT a tag — it is `standing`.\n" +
        "- `standing` (ADR-135) — 'important' puts the task above everything on the user's list (use it only when " +
        "it really is urgent/important — the user's own star); 'backlog' parks it in a folded section, off their " +
        "Home: use it for ideas and nice-to-haves nobody asked you to act on now, so they don't bury the real list. " +
        "Omit for normal.\n" +
        "- `note_mode` (ADR-067) — set it when the task's CONTENT should end up in a project note once processed: " +
        "'keep' = merge the body/thread as-is, 'enrich' = research/verify before merging. `note` names the target note " +
        "(slug); omit it and the processing agent picks the destination by search. A capture like \"fold this finding " +
        "into the wiki\" is note_mode:'keep' + the raw material in the body.\n" +
        "Generating several at once: one task = one action someone can finish in a sitting. Split anything bigger, and " +
        "call list_tasks first so you update what is already there instead of re-adding it. When the work a task " +
        "describes is finished, close the loop with complete_task.",
      inputSchema: {
        title: z.string().describe("The action, imperative and specific — what someone would actually do"),
        body: z
          .string()
          .optional()
          .describe("Markdown detail: why it matters, what 'done' looks like, and a [label](url) link to the evidence. Renders with clickable links."),
        project: z.string().optional().describe("Tag the task to a project (slug). Omit for a personal Inbox task. (You must belong to its workspace.)"),
        workspace: z.string().optional().describe("Which workspace an Inbox task lives in (slug) — only needed with no project AND you belong to several workspaces"),
        tags: z.array(z.string()).optional().describe("Free personal labels, e.g. a batch ['audit-2026-07'] (priority is `standing`, not a tag)"),
        standing: z.enum(["important", "normal", "backlog"]).optional().describe("important = top of the user's list; backlog = parked, off Home (ideas nobody asked you to act on now). Omit for normal."),
        due_on: z.string().optional().describe("Due date as YYYY-MM-DD"),
        dedup_key: z.string().optional().describe("Stable per-subject key, required for re-scans/batches (e.g. 'stale-doc:docs/deploy.md') — re-posting updates instead of duplicating"),
        note_mode: z.enum(["keep", "enrich"]).optional().describe("Note-ification intent (ADR-067): this task's content should become a note — keep = merge as-is, enrich = research first"),
        note: z.string().optional().describe("Target note slug for the merge. Omit for auto (the processing agent searches). Implies note_mode 'keep' when unset."),
        skill: z.string().optional().describe("Skill name (ADR-068/070) — which writing instructions the merge follows; personal names win over same-named team skills. Omit for the user's 'task_note' default. See `skills`."),
        path: z.string().optional().describe("Project root (default: cwd — a linked checkout auto-tags its project)"),
      },
    },
    async ({ title, body, project, workspace, tags, standing, due_on, dedup_key, note_mode, note, skill, path }) => {
      const res = await createTask(rootOf(path), withAuth({ title, body, slug: project, workspace, tags, standing, due_on, dedup_key, note_mode, note, skill }));
      if (!res.ok || !res.task) {
        const wsHint = res.workspaces?.length ? ` Workspaces: ${JSON.stringify(res.workspaces)}` : "";
        return issueFail("Add task", res.code, `${res.message ?? ""}${wsHint}`);
      }
      return json({ ok: true, task: res.task });
    },
  );

  server.registerTool(
    "complete_task",
    {
      title: "Complete a task",
      description:
        "Mark one of your PERSONAL tasks done — the close half of the add_task loop. Call it the moment the work a " +
        "task describes is actually finished (or the user says it is), so their list reflects reality: the task moves " +
        "into Done on their Tasks page, and project-tagged tasks log a Completed row in the activity feed. Get the id " +
        "from list_tasks (or the add_task response). The result's task carries `url` (its page) — give the user that link " +
        "when you report it done. reopen:true puts a done task back on the open list instead. A " +
        "task that was promoted to an issue is refused — complete the issue itself (complete_issue). NEVER use this to " +
        "\"close a task because it became an issue\" — that is promote_task, which keeps the lineage and moves the thread. Needs a publish " +
        "token — no project or publish required.",
      inputSchema: {
        id: z.string().describe("Task id (from list_tasks / add_task)"),
        reopen: z.boolean().optional().describe("true → reopen a done task instead of completing it"),
        path: z.string().optional().describe("Project root (default: cwd — used only to find your token/API)"),
      },
    },
    async ({ id, reopen, path }) => {
      const res = await completeTask(rootOf(path), withAuth({ id, reopen }));
      if (!res.ok || !res.task) return issueFail(reopen ? "Reopen task" : "Complete task", res.code, res.message);
      return json({ ok: true, task: res.task });
    },
  );

  // ---- work presence (hosted ADR-139): "this agent session is on this task / issue" ----
  server.registerTool(
    "start_work",
    {
      title: "Start working on a task or issue",
      description:
        "Say that THIS agent session is working on a task or an issue, so other agents (the user's other sessions, " +
        "teammates' agents) and the user see it on the item: a \"Working\" chip with your tool's mark, and your `note` " +
        "under the title. Call it when you START on an item from list_tasks or issues — before editing code or notes " +
        "for it. It is presence, not a lock: it never refuses. The result's `others` lists the sessions already on the " +
        "item, each with its `note` (what it is doing) — read them: if your part overlaps theirs, pick another item or " +
        "ask the user; if it is a different part, go ahead and say which part in your note. For queue-style work " +
        "(processing an inbox, sweeping a backlog) skip items whose `working` list is not empty. Calling again on the " +
        "same item updates your note. You do NOT need to renew it: this server keeps it alive while your session is " +
        "active and it disappears shortly after the session ends. Completing the task (complete_task) or moving the " +
        "issue to a done status clears it; if you stop without finishing, call stop_work. Needs an API token.",
      inputSchema: {
        task: z.string().optional().describe("Task id (from list_tasks / add_task)"),
        issue: z.string().optional().describe("Issue id, or its number (12 / '#12') together with `project`"),
        project: z.string().optional().describe("Project slug — required when `issue` is a number"),
        note: z.string().optional().describe("One line: what you are doing on it ('migration 0178', 'settings screen layout'). Shown to people and other agents."),
        path: z.string().optional().describe("Project root (default: cwd — used only to find your token/API)"),
      },
    },
    async ({ task, issue, project, note, path }) => {
      if (!task === !issue) return text("Pass exactly one of `task` or `issue`.");
      const branch = keeper ? await keeper.getBranch() : null;
      const res = await startWork(rootOf(path), withAuth({
        task, issue, slug: project, note, branch, session: workSession, ttl: keeper ? LOCAL_TTL_MIN : REMOTE_TTL_MIN,
      }));
      if (!res.ok) return issueFail("Start work", res.code, res.message);
      keeper?.started();
      return json({ ok: true, item: res.item, others: res.others ?? [] });
    },
  );

  server.registerTool(
    "stop_work",
    {
      title: "Stop working on a task or issue",
      description:
        "Take this session's \"Working\" mark off a task or issue you stopped on WITHOUT finishing it (handing it back, " +
        "switching to something else, blocked). Not needed after complete_task or completing an issue — that clears it. " +
        "Name nothing to clear every item this session is on.",
      inputSchema: {
        task: z.string().optional().describe("Task id"),
        issue: z.string().optional().describe("Issue id, or its number together with `project`"),
        project: z.string().optional().describe("Project slug — required when `issue` is a number"),
        path: z.string().optional().describe("Project root (default: cwd — used only to find your token/API)"),
      },
    },
    async ({ task, issue, project, path }) => {
      const res = await stopWork(rootOf(path), withAuth({ task, issue, slug: project, session: workSession }));
      if (!res.ok) return issueFail("Stop work", res.code, res.message);
      return json({ ok: true, removed: res.removed ?? 0 });
    },
  );

  server.registerTool(
    "promote_task",
    {
      title: "Promote a task to an issue",
      description:
        "Turn one of your PERSONAL tasks into a full issue — the same single verb as the web's \"Promote to issue\" " +
        "button (ADR-105). Use it whenever the user says a task should become an issue, or a task grows a thread, " +
        "dependencies, a status or a code-map link: the issue is created from the task's title/body, the task keeps " +
        "a lineage pointer and leaves the open list, its comment thread MOVES onto the issue, and the activity feed " +
        "logs one 'Promoted' row. Do NOT emulate this with add_issue + complete_task — that loses the lineage and " +
        "strands the thread. Get the id from list_tasks. The task must be filed in a project (an Inbox task is " +
        "refused with `unfiled` — ask the user to file it, or add_issue directly if they name a project) and you " +
        "need editor access there. By default the issue joins the project's pool without a map (like the web); pass " +
        "`map` to place it on an issue map right away, or use map_issue later. Already-promoted tasks answer " +
        "`promoted` with the existing issue id. Needs an API token.",
      inputSchema: {
        id: z.string().describe("Task id (from list_tasks / add_task)"),
        map: z.string().optional().describe("Issue map slug to place the new issue on (default: none — see maps)"),
        path: z.string().optional().describe("Project root (default: cwd — used only to find your token/API)"),
      },
    },
    async ({ id, map, path }) => {
      const res = await promoteTask(rootOf(path), withAuth({ id, map }));
      if (!res.ok) {
        if (res.code === "promoted" && res.issue?.id) {
          return json({ ok: false, code: "promoted", message: res.message, issue: res.issue });
        }
        return issueFail("Promote task", res.code, res.message);
      }
      return json({ ok: true, issue: res.issue, task: res.task, project: res.project });
    },
  );

  server.registerTool(
    "update_task",
    {
      title: "Edit a task",
      description:
        "Edit one of your PERSONAL tasks — title, body, due date, tags, standing. Pass only what changes; the rest stays. Use it " +
        "to keep a task honest as work evolves (sharpen the title, add findings/links to the body, move the due date, " +
        "retag) instead of re-adding a near-duplicate. `tags` REPLACES the whole set. An empty string clears body, " +
        "due_on, note_mode, or note. Get the id from list_tasks (or the add_task response). For done/reopen use " +
        "complete_task; a task promoted to an issue is refused (act on the issue). Needs an API token — no project " +
        "or publish required.",
      inputSchema: {
        id: z.string().describe("Task id (from list_tasks / add_task)"),
        title: z.string().optional().describe("New title (imperative and specific)"),
        body: z.string().optional().describe("New markdown body — renders with clickable links. Empty string clears it."),
        due_on: z.string().optional().describe("New due date as YYYY-MM-DD. Empty string clears it."),
        tags: z.array(z.string()).optional().describe("REPLACES the whole tag set (pass the full list you want to keep)"),
        note_mode: z.enum(["keep", "enrich", ""]).optional().describe("Note-ification intent (ADR-067): keep = merge as-is, enrich = research first. Empty string switches it off (and clears the target)."),
        note: z.string().optional().describe("Target note slug for the merge. Empty string clears the target (agent picks). Implies note_mode 'keep' when unset."),
        skill: z.string().optional().describe("Skill name (ADR-068/070) for the merge — personal names win over same-named team skills. Empty string clears (falls back to the 'task_note' default). See `skills`."),
        standing: z.enum(["important", "normal", "backlog"]).optional().describe("important = top of the user's list; normal; backlog = parked, off Home (ADR-135)"),
        path: z.string().optional().describe("Project root (default: cwd — used only to find your token/API)"),
      },
    },
    async ({ id, title, body, due_on, tags, note_mode, note, skill, standing, path }) => {
      const res = await updateTask(rootOf(path), withAuth({
        id,
        title,
        body: body === "" ? null : body,
        due_on: due_on === "" ? null : due_on,
        tags,
        note_mode: note_mode === "" ? null : note_mode,
        note: note === "" ? null : note,
        skill: skill === "" ? null : skill,
        standing,
      }));
      if (!res.ok || !res.task) return issueFail("Update task", res.code, res.message);
      return json({ ok: true, task: res.task });
    },
  );

  // ---- presets: the installable opinions (ADR-083), readable by the agent ----
  // Not a new capability — every step of an install already rides add_skill / create_map /
  // file writes. What was missing is DISCOVERY: the bundles live in this package's presets/
  // dir and on the web gallery, so an agent asked to "start documenting this repo" had no
  // way to learn they exist and wrote its own conventions instead. Read-only, no auth, no
  // filesystem: it works on the remote connector too.
  server.registerTool(
    "presets",
    {
      title: "List or read a preset",
      description:
        "START HERE when the user asks to set up documentation for a repo — \"start documenting this project\", " +
        "\"set up as-built docs / an ADR log\", \"연동해줘/문서화 시작해줘\" — OR a knowledge wiki the agent maintains " +
        "(\"set up my wiki\", \"Karpathy-style LLM wiki\", \"위키 만들어줘\"). PRESETS are alkahest's packaged " +
        "opinions (ADR-083/106): a convention the agent follows plus everything needed to run it. Call with no " +
        "argument to list what's available; call with `preset` to get that bundle's full contents — skill bodies, " +
        "the note maps it expects, and (when the preset has a repo half) scaffold files, a reference script and a " +
        "CLAUDE.md snippet. TO INSTALL ONE, use the tools you already have: (1) `skills` first, then `add_skill` " +
        "for each preset skill whose name is NOT already there — an existing same-name skill is the user's own, " +
        "LEAVE IT; (2) `create_map` for each map slug that doesn't exist yet (type 'note'); (3) write any scaffold " +
        "files and scripts at their given paths, never overwriting an existing file (a script with owner 'preset' is " +
        "the preset's ENGINE — never edit it; repo-specific settings go in the owner 'repo' file beside it); (4) ASK before appending a " +
        "snippet to CLAUDE.md. Then do what the bundle's `handoff` sentence says — the first docs pass, or the " +
        "wiki's Conventions page and first ingest — so the user ends the session with a map link rather than an " +
        "empty install. The CLI equivalent is `alkahest preset install <id>`; doing it through these tools reaches " +
        "the same state. TO UPDATE an installed preset (the user asks to update presets, or `alkahest update` said " +
        "its files are behind): with a shell, run `alkahest preset update` in the repo — unedited copies are " +
        "replaced, edited ones merged; where an edit and a preset change hit the same lines the preset's lines win " +
        "and the command lists the replaced lines — READ that list and restore any line that was a deliberate " +
        "customization. A copy it can't merge safely (the repo's own rewrite, or a merge that wouldn't run) is " +
        "left untouched and the preset's change is printed: apply that change to the repo's version yourself, keeping " +
        "how it works. Then show the user `git diff`. Without a shell, update the skills only: compare each " +
        "installed skill with this bundle's body, and rewrite it with add_skill keeping the user's own edits. " +
        "No token or project needed.",
      inputSchema: {
        preset: z.string().optional().describe("Preset id ('as-built', 'llm-wiki') — omit to list the registry"),
      },
    },
    async ({ preset }) => {
      if (!preset) {
        const res = listPresets();
        if (!res.ok || !res.presets) return issueFail("List presets", res.code, res.message);
        return json({ ok: true, count: res.presets.length, presets: res.presets });
      }
      const res = readPresetBundle(preset);
      if (!res.ok || !res.bundle) return issueFail("Read preset", res.code, res.message);
      return json({ ok: true, preset: res.bundle });
    },
  );

  // ---- skills: personal writing/processing instruction documents (ADR-068) ----
  server.registerTool(
    "skills",
    {
      title: "List skills",
      description:
        "Read the user's SKILLS (ADR-068/070): named markdown instruction documents — \"how I want this kind of " +
        "output written\" (tone, structure, must-includes). The list is the UNION of personal skills and the team " +
        "skills shared in the user's workspaces — each entry carries `scope` ('personal' | 'workspace') and, for " +
        "team ones, `workspace` (slug); skills the user hid are already excluded. They are managed on the web " +
        "(personal: /home/skills, team: /home/team-skills); through MCP you READ and APPLY them (write with " +
        "add_skill — personal only). Current use: the task note-ification loop (ADR-067) — when merging a note_mode " +
        "task, follow the body of the task's `skill` (its `skill_scope` says which entry the name means if a " +
        "personal and a team skill collide), else the one whose `default_for` includes 'task_note', else use your " +
        "judgment. Call once per processing run, not per task. Needs an API token — no project or publish required.",
      inputSchema: {
        path: z.string().optional().describe("Project root (default: cwd — used only to find your token/API)"),
      },
    },
    async ({ path }) => {
      const res = await pullSkills(rootOf(path), withAuth({}));
      if (!res.ok || !res.skills) return issueFail("List skills", res.code, res.message);
      return json({ ok: true, count: res.skills.length, skills: res.skills });
    },
  );

  server.registerTool(
    "add_skill",
    {
      title: "Add or update a skill",
      description:
        "Create or update one of the user's PERSONAL skills by name (ADR-068) — UPSERT: an existing name is updated, so " +
        "migrating instruction documents is idempotent (re-running refreshes instead of duplicating). Use it when the " +
        "user wants an existing writing guide moved into their account (\"내 wiki 스킬 옮겨줘\" — read the local " +
        "skill/instructions, distill the WRITING rules into markdown, save under a short recognizable name) or when " +
        "they describe how notes should be written and want it remembered. `body` is the whole document (omitting it " +
        "keeps the current body); keep it a compact brief — tone, structure, must-includes — not a transcript. " +
        "`default_for: ['task_note']` also makes it the note-mode default (unlisted contexts untouched; UNSETTING a " +
        "default is web-only, so you can promote but never silently strip). RENAME with `rename_from`: the skill " +
        "currently named that becomes `name` — defaults and task selections follow automatically; a `name` already " +
        "taken by another skill is refused (409 — skills don't merge). List with `skills` first to update the right " +
        "name. Team skills (ADR-070, scope 'workspace') are read-only copies — sharing/deploying/unsharing them is " +
        "web-only, so this tool never touches them. Needs an API token — no project or publish required.",
      inputSchema: {
        name: z.string().describe("Skill name (unique per owner) — an existing name is UPDATED"),
        body: z.string().optional().describe("The full markdown instructions (replaces the body). Omit to keep the existing body."),
        default_for: z.array(z.string()).optional().describe("Contexts to make this skill the default of — currently ['task_note']"),
        rename_from: z.string().optional().describe("Rename: the skill currently named this becomes `name` (its defaults and task selections follow)"),
        path: z.string().optional().describe("Project root (default: cwd — used only to find your token/API)"),
      },
    },
    async ({ name, body, default_for, rename_from, path }) => {
      const res = await saveSkill(rootOf(path), withAuth({ name, body, default_for, rename_from }));
      if (!res.ok || !res.skill) return issueFail("Add skill", res.code, res.message);
      return json({ ok: true, skill: res.skill });
    },
  );

  // ---- task thread: the issue decision channel's grammar on a personal task (ADR-062) ----
  server.registerTool(
    "task_comments",
    {
      title: "Read a task's thread",
      description:
        "Read the comment thread on your PERSONAL tasks (ADR-062) — the same grammar as the issue decision channel " +
        "(kind note/question/answer/result, replies, resolved), with one twist: a NOTE with resolved=false is input " +
        "waiting for you to fold into the task's body ('pending'), and resolving it stamps it Integrated. Pass `task` " +
        "for one task's full thread, or open:true to sweep every unresolved note/question across all your tasks — " +
        "call that sweep when list_tasks shows pending_notes/open_questions. THE LOOP: read the pending input → " +
        "update_task to fold it into the body → resolve_task_comment on each → reply_task kind:'result' as the " +
        "receipt. Needs an API token — no project or publish required.",
      inputSchema: {
        task: z.string().optional().describe("One task's full thread (task id from list_tasks)"),
        open: z.boolean().optional().describe("Only unresolved notes/questions across ALL your tasks — the pending sweep"),
        path: z.string().optional().describe("Project root (default: cwd — used only to find your token/API)"),
      },
    },
    async ({ task, open, path }) => {
      const res = await pullTaskComments(rootOf(path), withAuth({ task, open }));
      if (!res.ok || !res.comments) return issueFail("Read task comments", res.code, res.message);
      return json({ ok: true, count: res.comments.length, comments: res.comments });
    },
  );

  server.registerTool(
    "ask_task",
    {
      title: "Ask a question on a task",
      description:
        "Post a QUESTION on one of the user's tasks and stop — the task-side twin of ask_issue (ADR-062). Use it when " +
        "integrating task input hits a fork the user should decide (A vs B, ambiguous instruction). It posts a " +
        "kind='question' comment; the task shows an open-question badge (and a project-tagged task pings the needs " +
        "webhook) until the user answers and you resolve_task_comment. State the options clearly in `body`. Re-read " +
        "with task_comments to pick up the answer. The result carries `url`, the task's page — share it so they can " +
        "answer there. Needs an API token.",
      inputSchema: {
        task: z.string().describe("Task id to ask about (from list_tasks)"),
        body: z.string().describe("The question / decision needed — lay out the options so the user can just pick one"),
        path: z.string().optional().describe("Project root (default: cwd — used only to find your token/API)"),
      },
    },
    async ({ task, body, path }) => {
      const res = await postTaskComment(rootOf(path), withAuth({ task_id: task, body, kind: "question" }));
      if (!res.ok || !res.comment) return issueFail("Ask task", res.code, res.message);
      return json({ ok: true, comment: res.comment, note: "Question posted — re-check with task_comments, then resolve_task_comment once answered." });
    },
  );

  server.registerTool(
    "reply_task",
    {
      title: "Comment on a task thread",
      description:
        "Post a comment on one of the user's tasks (ADR-062): a top-level note with `task`, or a reply under a comment " +
        "with `parent` (defaults to kind 'answer' for a reply, 'note' otherwise; pass `kind` to override). Two uses " +
        "matter most: kind:'note' to leave input you noticed ('needs fact-check: …') for a later session, and " +
        "kind:'result' as the RECEIPT after you folded pending input into the body ('본문 반영 완료 — …'). The thread " +
        "is raw material — the task's body stays the single source of truth, so anything that should live on gets " +
        "folded in with update_task, not left in a comment. Needs an API token.",
      inputSchema: {
        task: z.string().optional().describe("Task id for a top-level comment (omit when replying)"),
        parent: z.string().optional().describe("Comment id to reply under (inherits the task)"),
        body: z.string().describe("Comment body (markdown)"),
        kind: z.enum(["note", "question", "answer", "result"]).optional().describe("Override the comment kind"),
        path: z.string().optional().describe("Project root (default: cwd — used only to find your token/API)"),
      },
    },
    async ({ task, parent, body, kind, path }) => {
      const res = await postTaskComment(rootOf(path), withAuth({ task_id: task, parent, body, kind }));
      if (!res.ok || !res.comment) return issueFail("Comment on task", res.code, res.message);
      return json({ ok: true, comment: res.comment });
    },
  );

  server.registerTool(
    "resolve_task_comment",
    {
      title: "Resolve a task comment",
      description:
        "Stamp a task-thread comment resolved (ADR-062): a NOTE becomes '✓ Integrated' — call it right after " +
        "update_task folds that note's input into the task body — and a QUESTION becomes '✓ Decided' once the user " +
        "answered and you've acted on it. resolved=false reopens. Only notes and questions are resolvable. This is " +
        "what clears the task's pending badge, so don't leave integrated input unstamped. Needs an API token.",
      inputSchema: {
        id: z.string().describe("Comment id (from task_comments)"),
        resolved: z.boolean().optional().describe("false to reopen (default: true)"),
        path: z.string().optional().describe("Project root (default: cwd — used only to find your token/API)"),
      },
    },
    async ({ id, resolved, path }) => {
      const res = await resolveTaskComment(rootOf(path), withAuth({ id, resolved }));
      if (!res.ok) return issueFail("Resolve task comment", res.code, res.message);
      return json({ ok: true, id: res.id, resolved: res.resolved });
    },
  );

  // ---- search: one query across notes · issues · tasks ----
  server.registerTool(
    "search",
    {
      title: "Search notes, issues, and tasks",
      description:
        "One text query across this project's NOTES and ISSUES plus your personal TASKS — the find-it-first verb. " +
        "Use it before creating anything (does a note/issue/task on this topic already exist?) and before linking " +
        "(which note should cite this issue?). Matching is a server-side substring over title + full body (and note " +
        "slug); results come back compact — note bodies as 240-char excerpts (read one in full with get_note), issues " +
        "with status/type, tasks with done state. Notes and issues need a named project (they fail soft with a " +
        "reason if there isn't one — pass `project`); tasks are yours and always searchable. For a deeper dive into one kind, use the " +
        "notes / issues / list_tasks tools with their own `q`.",
      inputSchema: {
        q: z.string().describe("Text to find — substring match over titles and full bodies"),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ q, path, project }) => {
      const root = rootOf(path);
      const [notesRes, issuesRes, tasksRes] = await Promise.all([
        pullNotes(root, withAuth({ q, bodies: "excerpt", slug: project })),
        pullIssues(root, withAuth({ q, slug: project })),
        pullTasks(root, withAuth({ q, status: "all", project })),
      ]);
      const notes = notesRes.ok && notesRes.maps
        ? notesRes.maps.flatMap((m) => m.notes.map((n: any) => ({ slug: n.slug, title: n.title, map: m.slug, folder: n.folder ?? null, excerpt: n.body ?? null })))
        : { unavailable: notesRes.message ?? notesRes.code ?? "unavailable" };
      const issues = issuesRes.ok && issuesRes.graph
        ? issuesRes.graph.issues.map((i: any) => ({ id: i.id, title: i.title, status: i.status, type: i.type, priority: i.priority ?? null, open_questions: i.open_questions ?? 0 }))
        : { unavailable: issuesRes.message ?? issuesRes.code ?? "unavailable" };
      const tasks = tasksRes.ok && tasksRes.tasks
        ? tasksRes.tasks.map((t) => ({ id: t.id, title: t.title, done: t.done, due_on: t.due_on, tags: t.tags, project: t.project?.slug ?? null }))
        : { unavailable: tasksRes.message ?? tasksRes.code ?? "unavailable" };
      const count = (x: unknown) => (Array.isArray(x) ? x.length : 0);
      return json({ ok: true, q, counts: { notes: count(notes), issues: count(issues), tasks: count(tasks) }, notes, issues, tasks });
    },
  );

  // ---- notes: the Note Map — markdown documents on a mindmap canvas (ADR-017/027) ----
  // Bodies are PLAIN markdown (ADR-028): never parsed for links. Connections are drawn on the
  // canvas by hand (a future tool may add explicit linking).
  server.registerTool(
    "notes",
    {
      title: "Note map graph",
      description:
        "Read this project's Note Map — markdown notes drawn as a mindmap on the hosted viewer. Returns each map's " +
        "notes (with per-map slug addresses) and its connections — explicit agent-drawn edges AND the [[wikilink]] references derived from bodies at read time (kind 'wikilink', derived:true). Bodies come back as EXCERPTS (first 240 chars, " +
        "body_more marks truncation) so listing a big wiki stays cheap — read one full document with get_note, or " +
        "pass full_bodies only when you truly need every document at once. Each map payload carries prop_defs — " +
        "the notebook's property schema (key/type/options); notes carry their props values (reserved key `tags`). " +
        "ALWAYS check this before add_note when " +
        "recording knowledge: if a note on the topic exists, update_note it instead of adding a near-duplicate. " +
        "`q` searches title/slug/FULL body server-side. Needs an API token and a named project — pass `project` (a slug from list_projects) unless the folder is a linked checkout or ALKAHEST_PROJECT is set. No publish required.",
      inputSchema: {
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
        q: z.string().optional().describe("Filter notes by title/slug/body substring (matches the full body)"),
        map: z.string().optional().describe("Restrict to one note map (default: all readable). List them with the maps tool."),
        full_bodies: z.boolean().optional().describe("Return complete bodies instead of 240-char excerpts (heavy on a big wiki)"),
      },
    },
    async ({ path, q, map, full_bodies, project }) => {
      const res = await pullNotes(rootOf(path), withAuth({ mapSlug: map, q, bodies: full_bodies ? undefined : "excerpt", slug: project }));
      if (!res.ok || !res.maps) return issueFail("Read notes", res.code, res.message, res.mapList);
      return json({ ok: true, project: res.project, count: res.maps.reduce((n, m) => n + m.notes.length, 0), maps: res.maps });
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Read one note",
      description:
        "One note in full: markdown body, outgoing connections and backlinks — explicit edges plus [[wikilink]] references derived from bodies at read time (kind 'wikilink'). Address by note slug " +
        "(see the notes tool), or uuid. Needs an API token.",
      inputSchema: {
        note: z.string().describe("Note slug (or id)"),
        map: z.string().optional().describe("Which note map (omit when the slug is unique across maps)"),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ note, map, path, project }) => {
      const res = await getNote(rootOf(path), withAuth({ note, mapSlug: map, slug: project }));
      if (!res.ok || !res.note) return issueFail("Get note", res.code, res.message, res.mapList);
      const { ok: _ok, code: _code, message: _message, mapList: _ml, ...rest } = res;
      return json({ ok: true, ...rest });
    },
  );

  server.registerTool(
    "add_note",
    {
      title: "Add a note",
      description:
        "Create a note on this project's Note Map. Use it to record durable knowledge as you work — a policy decided " +
        "while closing an issue, a convention, a constraint — one topic per note, body as a markdown document. Check " +
        "the notes tool first: if a note on the topic exists, update_note it instead of adding a near-duplicate. " +
        "Connect it to other notes by writing [[Title]] refs in the body — the graph derives them at read time. If the " +
        "project has several note maps, pass `map`. Needs an API token; owner or collaborator only.",
      inputSchema: {
        title: z.string().describe("Note title (the node label)"),
        body: z.string().optional().describe("Note body as a markdown document (details, context)"),
        note_slug: z.string().optional().describe("Explicit note address (default: derived from the title)"),
        folder: z.string().optional().describe("Tree-sidebar path like 'raw/articles' (omit = unfiled) — the web viewer's Obsidian-style tree groups by it"),
        props: z.record(z.string(), z.any()).optional().describe("Notebook properties (flat key→value): reserved key `tags` = string array; other keys should match the map's schema (see prop_defs in the notes tool) — unknown keys are kept but show as unregistered"),
        map: z.string().optional().describe("Which note map to add to (a project can hold several; omit when there's one). List them with the maps tool, or create one with create_map."),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ title, body, note_slug, folder, props, map, path, project }) => {
      const res = await createNote(rootOf(path), withAuth({ title, body, note_slug, folder, props, mapSlug: map, slug: project }));
      if (!res.ok || !res.note) return issueFail("Add note", res.code, res.message, res.maps);
      return json({ ok: true, note: res.note });
    },
  );

  server.registerTool(
    "link_notes",
    {
      title: "Link a note to an issue or a code-map node",
      description:
        "Connect a note to an ISSUE or a CODE-MAP node — cross links that record provenance and show in the " +
        "note's document view: to='issue:<uuid>' cites the issue a decision came out of (use it when a " +
        "completed issue's outcome is distilled into a note); to='code:s:<screen id>' / 'code:r:<resource id>' " +
        "ties the note to a code-map node (node ids come from the overview/scan tools). NOTE↔NOTE links are " +
        "NOT made here: write a [[Title]] ref into the note's body (update_note) — the graph derives it at " +
        "read time. remove=true disconnects instead. Needs an API token; owner or collaborator only.",
      inputSchema: {
        from: z.string().describe("Source note slug (or id)"),
        to: z.string().describe("Target: 'issue:<uuid>', or 'code:s:…' / 'code:r:…'"),
        remove: z.boolean().optional().describe("true → disconnect from→to instead"),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ from, to, remove, path, project }) => {
      const res = await linkNotes(rootOf(path), withAuth({ from, to, remove, slug: project }));
      if (!res.ok) return issueFail(remove ? "Unlink notes" : "Link notes", res.code, res.message, res.maps);
      return json({ ok: true, ...(remove ? { removed: `${from} → ${to}` } : { linked: `${from} → ${to}` }) });
    },
  );

  server.registerTool(
    "map_note",
    {
      title: "Move a note to a note map",
      description:
        "MOVE an existing note to another note map. A note lives on exactly ONE map — the maps are separate " +
        "notebooks (e.g. an llm-wiki and a company-wiki), so this re-homes the note rather than adding a second " +
        "placement. Its folder path and layout carry along. Address the note by its project-unique slug (see the " +
        "notes tool). Needs an API token; owner or collaborator only.",
      inputSchema: {
        note: z.string().describe("Note slug (or id)"),
        map: z.string().optional().describe("Target note map (a project can hold several; omit when there's one). List them with the maps tool."),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ note, map, path, project }) => {
      const res = await mapNote(rootOf(path), withAuth({ noteRef: note, mapSlug: map, slug: project }));
      if (!res.ok) return issueFail("Move note", res.code, res.message, res.maps);
      return json({ ok: true, note: res.note, map: res.map });
    },
  );

  server.registerTool(
    "update_note",
    {
      title: "Update a note",
      description:
        "Edit a note in place — when knowledge on a topic evolves, update its note rather than adding a near-" +
        "duplicate. Replaces title and/or markdown body; new_slug renames the note's address; folder moves it in the tree sidebar; " +
        "props patches notebook properties. Address by note slug " +
        "(see the notes tool), or uuid. Also the DELETE verb: delete:true SOFT-deletes the note to the project's " +
        "Trash — restorable for 30 days, then purged — and requires `reason`, a one-line why shown to the user in " +
        "the Trash and the activity journal (write something meaningful like 'stale mirror, superseded by [[X]]', " +
        "not 'cleanup'). restore:true brings a trashed note back; edits to a trashed note fail with note_deleted " +
        "until restored. Note author or workspace owner/admin only for delete. Needs an API token.",
      inputSchema: {
        note: z.string().describe("Note slug (or id) to edit"),
        title: z.string().optional().describe("New title"),
        body: z.string().optional().describe("New body as markdown (replaces the old one)"),
        new_slug: z.string().optional().describe("New note address (slug)"),
        folder: z.string().nullable().optional().describe("Tree-sidebar path like 'raw/articles'; null unfiles the note; omit = untouched"),
        props: z.record(z.string(), z.any()).optional().describe("Notebook properties, SHALLOW-MERGED onto the note's current values — pass only the keys to change; a null value deletes that key; reserved key `tags` = string array"),
        delete: z.boolean().optional().describe("true → soft-delete the note to the project Trash (restorable for 30 days) instead of editing; requires `reason`"),
        reason: z.string().optional().describe("REQUIRED with delete (≤200 chars): a one-line reason the user sees in the Trash and the activity journal — say WHY the note should go, not just 'cleanup'"),
        restore: z.boolean().optional().describe("true → restore the note from the Trash (undoes a soft delete)"),
        map: z.string().optional().describe("Which note map (a project can hold several; omit when there's one)"),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ note, title, body, new_slug, folder, props, delete: del, reason, restore, map, path, project }) => {
      const res = await updateNote(rootOf(path), withAuth({ note, title, body, new_slug, folder, props, delete: del, reason, restore, mapSlug: map, slug: project }));
      const what = del ? "Delete note" : restore ? "Restore note" : "Update note";
      if (!res.ok) return issueFail(what, res.code, res.message, res.maps);
      if (res.deleted) {
        return json({
          ok: true, deleted: true, id: res.id, slug: res.noteSlug,
          ...(res.unchanged ? { unchanged: true } : {}),
          trash: "in the project Trash — restorable for 30 days (restore: true, or the web Trash view)",
        });
      }
      if (res.restored) return json({ ok: true, restored: true, note: res.note });
      if (!res.note) return issueFail(what, res.code, res.message, res.maps);
      return json({ ok: true, note: res.note });
    },
  );

  server.registerTool(
    "note_props",
    {
      title: "Edit note-map property schema",
      description:
        "Register or unregister a note map's property DEFINITIONS (key/type/options — the notebook's schema; " +
        "values ride notes.props). `define` adds definitions so the web shows typed rows instead of 'unregistered' " +
        "badges — same merge as `notes import` (unknown key inserts, same-type select/multi options union, type " +
        "mismatch skips). `remove` is the cleanup verb — drops the def row only, non-destructively (note VALUES " +
        "survive as 'unregistered'). Pass either or both. The reserved `tags` key is refused in both; unknown " +
        "remove keys are silent no-ops. See prop_defs in the notes tool for the current schema. Needs an API token.",
      inputSchema: {
        define: z.array(z.object({
          key: z.string().describe("Property key (≤64 chars; `tags` is reserved)"),
          type: z.enum(["text", "select", "multi", "date", "number", "checkbox"]).describe("Property type"),
          options: z.array(z.string()).optional().describe("Shared option vocabulary — select/multi only"),
        })).optional().describe("Definitions to register/merge onto the note map's schema"),
        remove: z.array(z.string()).optional().describe("Property definition key(s) to unregister; note values are kept. Reserved key `tags` is refused."),
        map: z.string().optional().describe("Which note map (a project can hold several; omit when there's one)"),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ define, remove, map, path, project }) => {
      if (!define?.length && !remove?.length) {
        return json({ ok: false, error: "bad_request", message: "Pass `define` (definitions to register) and/or `remove` (keys to unregister)." });
      }
      const res = await editPropDefs(rootOf(path), withAuth({ defs: define, remove, mapSlug: map, slug: project }));
      if (!res.ok) return issueFail("Edit note props", res.code, res.message, res.maps);
      return json({ ok: true, added: res.added ?? 0, merged: res.merged ?? 0, removed: res.removed ?? 0, skipped: res.skipped ?? 0 });
    },
  );

  // ---- note comments: review threads on a note's passages (cloud ADR-122) ----
  server.registerTool(
    "note_comments",
    {
      title: "Read comments on notes",
      description:
        "Read the review threads people (and agents) left on this project's notes. Each thread is about a QUOTED " +
        "passage (`quote`, the words as they read on the page, under `heading`) or the whole note (quote null). " +
        "`anchor_found: false` means the quoted passage is no longer in the note (it was edited away). kind 'question' " +
        "with resolved=false is a decision someone is waiting on. When a thread asks for a change, edit the note with " +
        "update_note — but if `note.source_path` is set the note is a mirror of that repo file: edit the FILE, or the " +
        "next sync overwrites your fix. Then reply_note_comment with what you changed and resolve_note_comment. " +
        "Pass `note` for one note, `open` for unresolved threads only. Needs an API token.",
      inputSchema: {
        note: z.string().optional().describe("Restrict to one note (slug or id)"),
        open: z.boolean().optional().describe("Only unresolved threads (default: false)"),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ note, open, path, project }) => {
      const res = await pullNoteComments(rootOf(path), withAuth({ note, open, slug: project }));
      if (!res.ok || !res.threads) return issueFail("Read note comments", res.code, res.message);
      return json({ ok: true, count: res.threads.length, threads: res.threads });
    },
  );

  server.registerTool(
    "comment_note",
    {
      title: "Comment on a note",
      description:
        "Start a thread on a note — about one passage (`quote`) or the whole note (omit quote). Use it when reviewing " +
        "a document: point at the exact words instead of describing where they are. `quote` must be text that is " +
        "actually in the note, copied as it READS (no markdown markers like **, `, [](), #) and inside one paragraph " +
        "or list item; a quote that isn't there is refused. Set question=true to ask the reader a decision — it " +
        "notifies them and stays open until resolved. `mention` routes it to specific members. Needs an API token.",
      inputSchema: {
        note: z.string().describe("Note slug (or id)"),
        body: z.string().describe("The comment (markdown)"),
        quote: z.string().optional().describe("The passage this is about, as it reads in the note (omit = whole note)"),
        question: z.boolean().optional().describe("Ask a decision (kind 'question') instead of leaving a remark"),
        mention: z.array(z.string()).optional().describe("Member(s) to tag — names/handles"),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ note, body, quote, question, mention, path, project }) => {
      const res = await postNoteComment(rootOf(path), withAuth({ note, body, quote, kind: question ? "question" : "note", mention, slug: project }));
      if (!res.ok || !res.comment) return issueFail("Comment on note", res.code, res.message);
      return json({ ok: true, comment: res.comment, url: res.url });
    },
  );

  server.registerTool(
    "reply_note_comment",
    {
      title: "Reply on a note thread",
      description:
        "Reply under a note comment thread (id from note_comments) — e.g. say what you changed in the note, or answer " +
        "a question. A reply under a question is its answer. Needs an API token.",
      inputSchema: {
        parent: z.string().describe("Thread id (the first comment's id, from note_comments)"),
        body: z.string().describe("Reply (markdown)"),
        mention: z.array(z.string()).optional().describe("Member(s) to tag — names/handles"),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ parent, body, mention, path }) => {
      const res = await postNoteComment(rootOf(path), withAuth({ parent, body, mention }));
      if (!res.ok || !res.comment) return issueFail("Reply on note thread", res.code, res.message);
      return json({ ok: true, comment: res.comment });
    },
  );

  server.registerTool(
    "resolve_note_comment",
    {
      title: "Resolve a note thread",
      description:
        "Mark a note comment thread resolved (or reopen it with resolved=false) — once the requested change is made or " +
        "the question is answered. The thread's author, a workspace owner/admin, or anyone who can edit the note may " +
        "do it. Needs an API token.",
      inputSchema: {
        id: z.string().describe("Thread id (from note_comments)"),
        resolved: z.boolean().optional().describe("false to reopen (default: true)"),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ id, resolved, path }) => {
      const res = await resolveNoteComment(rootOf(path), withAuth({ id, resolved }));
      if (!res.ok) return issueFail("Resolve note thread", res.code, res.message);
      return json({ ok: true, id: res.id, resolved: res.resolved });
    },
  );

  server.registerTool(
    "maps",
    {
      title: "List a project's maps",
      description:
        "List the maps in this published project. A project is a container of many maps (ADR-011): code maps " +
        "(published from a scan) and issue maps — each with a per-project slug, addressed at /p/:project/:map. Maps " +
        "are equal (no default), so when a project has several of a type the publish / add_issue / issues tools return " +
        "'ambiguous_map' — call this to see the slugs, then pass `map`. Needs an API token and a named project — pass `project` (a slug from list_projects) unless the folder is a linked checkout or ALKAHEST_PROJECT is set. No publish required.",
      inputSchema: {
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
        type: z.enum(["code", "issue", "note"]).optional().describe("Restrict to one type (default: all)"),
      },
    },
    async ({ path, type, project }) => {
      const res = await listMaps(rootOf(path), withAuth({ type, slug: project }));
      if (!res.ok || !res.maps) return issueFail("List maps", res.code, res.message);
      return json({ ok: true, slug: res.slug, count: res.maps.length, maps: res.maps });
    },
  );

  server.registerTool(
    "list_projects",
    {
      title: "List account projects & workspaces",
      description:
        "List every workspace and project this account's token can reach (ADR-022). **This is how you get the `project` " +
        "slug** the notes / issues / maps tools take — call it whenever the user names a project in words ('my wiki') " +
        "and you don't have its slug, or when a tool answers no_slug. Also useful " +
        "to recover the right publish target after the local link was lost (a workspace move, a fresh clone, CI), " +
        "or before publishing to confirm which existing project to update instead of creating a duplicate. Each project " +
        "includes isOwner (only owned projects can be re-published/overwritten) and per-code-map fingerprints " +
        "(screens/resources counts) so you can match a local scan by structure. Needs an API token; no project context.",
      inputSchema: {},
    },
    async () => {
      const res = await listProjects(withAuth({}));
      if (!res.ok || !res.projects) {
        const h = hinted({ no_token: "Not signed in — ask the user to run `alkahest login` in a shell (it opens their browser to approve; in Claude Code: `! alkahest login`); every agent on this machine picks it up." })[res.code ?? ""];
        return text(`List projects failed (${res.code}): ${res.message}.${h ? ` ${h}` : ""}`);
      }
      return json({
        ok: true,
        workspaces: res.workspaces ?? [],
        projects: res.projects.map((p) => ({
          slug: p.slug,
          name: p.name,
          workspace: p.workspace?.name ?? p.workspace?.slug ?? null,
          isOwner: p.isOwner,
          capability: p.capability,
          isPublic: p.isPublic,
          updatedAt: p.updatedAt,
          codeMaps: p.codeMaps.map((m) => ({ mapSlug: m.mapSlug, stats: m.stats, lastPublishedAt: m.lastPublishedAt })),
        })),
      });
    },
  );

  server.registerTool(
    "history",
    {
      title: "Code map publish history",
      description:
        "Show a code map's publish timeline (ADR-023) — when each publish happened, the screen/resource/" +
        "transition counts, and which nodes were added/removed since the previous publish. Use it to answer " +
        "'when did this last publish' and 'what changed' without diffing manually. Needs an API token and a " +
        "named project (see `project`); `map` picks the code map when the project has several (else the oldest). " +
        "This one DOES read published versions — an unpublished project simply has no history yet.",
      inputSchema: {
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
        map: z.string().optional().describe("Which code map (default: this checkout's / the oldest)"),
        limit: z.number().optional().describe("Max versions (default 50)"),
      },
    },
    async ({ path, map, limit, project }) => {
      const res = await listHistory(rootOf(path), withAuth({ map, limit, slug: project }));
      if (!res.ok || !res.versions) return issueFail("History", res.code, res.message);
      // Newest first; include count deltas vs the previous version so the agent needn't recompute.
      const vs = res.versions;
      return json({
        ok: true,
        slug: res.slug,
        mapSlug: res.mapSlug,
        count: vs.length,
        versions: vs.map((v, i) => {
          const prev = vs[i + 1]?.stats ?? null;
          const delta = v.stats && prev
            ? Object.fromEntries((["screens", "resources", "transitions", "calls"] as const)
                .map((k) => [k, (v.stats![k] ?? 0) - (prev[k] ?? 0)]).filter(([, d]) => d !== 0))
            : null;
          return { createdAt: v.createdAt, stats: v.stats, delta, diff: v.diff };
        }),
      });
    },
  );

  server.registerTool(
    "create_map",
    {
      title: "Create a map",
      description:
        "Create a new map in this project — a code map (a slot you later publish a scan into) or an issue map. Use it " +
        "when the user wants a separate map (e.g. a second issue map for a workstream), or after an 'ambiguous_map' " +
        "error when none of the existing maps fit. The slug is addressed at /p/:project/:slug. Needs an API token; " +
        "owner or collaborator only.",
      inputSchema: {
        slug: z.string().describe("The new map's slug (lowercase letters, numbers, dashes; the server slugifies)"),
        type: z.enum(["code", "issue", "note"]).optional().describe("Map type (default: issue)"),
        name: z.string().optional().describe("Display name (defaults to the slug)"),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ slug, type, name, path, project }) => {
      const res = await createMap(rootOf(path), withAuth({ mapSlug: slug, type, mapName: name, slug: project }));
      if (!res.ok || !res.map) return issueFail("Create map", res.code, res.message);
      return json({ ok: true, map: res.map });
    },
  );

  server.registerTool(
    "set_issue_config",
    {
      title: "Set a project's issue statuses / types",
      description:
        "Give ONE project its own issue statuses and/or types — the override layer above the workspace vocabulary " +
        "(web ADR-115). Reach for it when bringing work in from another tracker (Jira, Linear, GitHub Projects): read " +
        "the source's statuses and issue types, copy them here with the same ids/labels, then add_issue each ticket " +
        "with those ids. Every status needs a `category` (backlog | todo | in_progress | done | canceled — Jira's " +
        "statusCategory maps To Do → todo, In Progress → in_progress, Done → done); every type may carry a `shape` " +
        "(circle | square | diamond). Pass an array to set, null to inherit the workspace again, omit to leave a key " +
        "alone. **An array REPLACES the whole list** — to add a status/type, read the project's current `issue_config` " +
        "(issues tool) and send existing entries + the new ones; sending only the new ones removes the rest. Before " +
        "creating vocabulary the project doesn't have, show the user what is missing and ask whether to create it or " +
        "map to an existing status/type. Ids of statuses/types that disappear must be reassigned for the project's existing issues: pass " +
        "`reassign` or `auto_reassign` (status → first new status of the same category, type → the default). " +
        "The workspace's own vocabulary is never changed from here — that stays a settings-page decision. " +
        "Project owner or workspace admin only. Needs an API token and a named project.",
      inputSchema: {
        statuses: z.array(z.object({
          id: z.string().describe("Stable id: lowercase letters, digits, - or _ (≤32)"),
          label: z.string().describe("Shown name (≤32)"),
          category: z.enum(["backlog", "todo", "in_progress", "done", "canceled"]).describe("The meaning the app reads"),
          color: z.enum(["gray", "indigo", "blue", "violet", "pink", "teal", "red", "amber", "green"]).optional(),
          description: z.string().optional().describe("When an issue belongs here (≤140)"),
          is_default: z.boolean().optional().describe("The status new issues get (todo category; exactly one)"),
        })).nullable().optional().describe("The project's own statuses (≤12, ≥1 todo + ≥1 done); null = inherit the workspace again"),
        types: z.array(z.object({
          id: z.string().describe("Stable id: lowercase letters, digits, - or _ (≤32)"),
          label: z.string().describe("Shown name (≤32)"),
          shape: z.enum(["circle", "square", "diamond"]).optional().describe("Node outline on the issue map (default circle)"),
          description: z.string().optional().describe("When an issue is this type (≤140)"),
          is_default: z.boolean().optional().describe("The type new issues get (exactly one)"),
        })).nullable().optional().describe("The project's own types (1–8); null = inherit the workspace again"),
        reassign: z.object({
          statuses: z.record(z.string(), z.string()).optional().describe("old status id → new status id"),
          types: z.record(z.string(), z.string()).optional().describe("old type id → new type id"),
        }).optional().describe("Where existing issues go when their status/type id disappears"),
        auto_reassign: z.boolean().optional().describe("Fill reassign gaps by meaning (same category / default type)"),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ statuses, types, reassign, auto_reassign, project, path }) => {
      const res = await setIssueConfig(rootOf(path), withAuth({ statuses, types, reassign, auto_reassign, slug: project }));
      if (!res.ok) return issueFail("Set issue config", res.code, res.message);
      return json({ ok: true, issue_config: res.issue_config, overrides: res.overrides, moved: res.moved });
    },
  );

  server.registerTool(
    "update_issue",
    {
      title: "Update an issue",
      description:
        "Mutate an Issue Map node: move its status (e.g. to 'done' when you finish the work — this is how progress " +
        "gets painted onto the map), edit title/body/type, set its priority or due date, set or clear its code-map target, archive it " +
        "(put away without deleting — archived: true; archived: false restores), move it under another epic (parent_id; '' detaches), or delete it " +
        "(delete: author/owner only). Statuses/types must come from the project's issue_config — or move by `category` " +
        "(the project's first status of that category) when you mean the stage rather than a named status. Needs an API token.",
      inputSchema: {
        id: z.string().describe("Issue id (from the issues tool)"),
        status: z.string().optional().describe("New status id from issue_config (wins over category when both are given)"),
        category: z.enum(["backlog", "todo", "in_progress", "done", "canceled"]).optional().describe("Move to the project's first status of this category — use when you don't know the team's status ids"),
        title: z.string().optional(),
        body: z.string().optional().describe("New body markdown"),
        type: z.string().optional().describe("New node type from issue_config"),
        priority: z.enum(["none", "low", "medium", "high", "urgent"]).optional().describe("New priority"),
        due_on: z.string().optional().describe("New due date YYYY-MM-DD; pass '' to clear"),
        assignee_id: z.string().optional().describe("Assign to a project member (user id); pass '' to unassign"),
        target: z.string().optional().describe("New code-map target ('s:…'/'r:…'/'/route'/resource label); pass '' to clear"),
        props: z.record(z.string(), z.any()).optional().describe("Properties patch (ADR-079), SHALLOW-merged: a null value deletes that key; other keys are untouched. See prop_defs in the issues tool."),
        archived: z.boolean().optional().describe("true archives the issue (put away: hidden from the issues tool unless archived:true, never actionable, not deleted); false restores it (archived_at → null)"),
        parent_id: z.string().optional().describe("Move the issue under another epic (replaces its contains parent); pass '' to detach it from any epic"),
        delete: z.boolean().optional().describe("Delete the issue instead of updating it"),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ id, status, category, title, body, type, priority, due_on, assignee_id, target, props, archived, parent_id, delete: del, path }) => {
      const set: Record<string, unknown> = {};
      if (status !== undefined) set.status = status;
      else if (category !== undefined) set.category = category;
      if (archived !== undefined) set.archived_at = archived ? new Date().toISOString() : null;
      if (title !== undefined) set.title = title;
      if (body !== undefined) set.body = body;
      if (type !== undefined) set.type = type;
      if (priority !== undefined) set.priority = priority;
      if (due_on !== undefined) set.due_on = due_on === "" ? null : due_on;
      if (assignee_id !== undefined) set.assignee_id = assignee_id === "" ? null : assignee_id;
      if (props !== undefined) set.props = props;
      if (parent_id !== undefined) set.parent_id = parent_id === "" ? null : parent_id;
      if (target !== undefined) {
        if (target === "") Object.assign(set, { target_kind: null, target_key: null });
        else {
          set.target_kind = target.startsWith("s:") || target.startsWith("r:") ? "node" : target.startsWith("/") ? "route" : "resource";
          set.target_key = target;
        }
      }
      const res = await updateIssue(rootOf(path), withAuth({ id, ...(del ? { delete: true } : { set }) }));
      if (!res.ok) return issueFail("Update issue", res.code, res.message);
      return json(res.deleted ? { ok: true, deleted: true, id } : { ok: true, issue: res.issue });
    },
  );

  server.registerTool(
    "link_issues",
    {
      title: "Link two issues",
      description:
        "Add or remove an edge between two issues on the Issue Map: from —kind→ to. kind 'blocks' means `from` must " +
        "finish before `to` can start (the dependency arrows that make the map readable), 'contains' groups (epic → " +
        "task), 'relates' is a loose association. Needs an API token; owner or collaborator only.",
      inputSchema: {
        from: z.string().describe("Issue id the edge starts at"),
        to: z.string().describe("Issue id the edge points to"),
        kind: z.enum(["blocks", "contains", "relates"]).optional().describe("Edge kind (default: blocks)"),
        remove: z.boolean().optional().describe("Remove the edge instead of adding it"),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ from, to, kind, remove, path }) => {
      const edge = [{ to, kind: kind ?? ("blocks" as const) }];
      const res = await updateIssue(rootOf(path), withAuth({ id: from, ...(remove ? { remove_edges: edge } : { add_edges: edge }) }));
      if (!res.ok) return issueFail("Link issues", res.code, res.message);
      return json({ ok: true, from, to, kind: kind ?? "blocks", removed: Boolean(remove) });
    },
  );

  server.registerTool(
    "map_issue",
    {
      title: "Place an issue on / off an issue map",
      description:
        "Place an existing issue onto an issue map (issue maps are lenses over the project's issue pool — an issue " +
        "can appear on several maps at once), or take it off with remove:true. The issue itself is never deleted — " +
        "membership only changes which maps show it. Adding is idempotent. Use it to compose per-workstream issue " +
        "maps. Needs an API token; owner or collaborator only.",
      inputSchema: {
        issue: z.string().describe("Issue id (from the issues tool)"),
        map: z.string().optional().describe("Which issue map (a project can hold several; omit when there's one). List them with the maps tool."),
        remove: z.boolean().optional().describe("true → take the issue off the map (the issue itself is never deleted)"),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ issue, map, remove, path, project }) => {
      const res = await mapIssue(rootOf(path), withAuth({ issueId: issue, mapSlug: map, remove, slug: project }));
      if (!res.ok) return issueFail(remove ? "Unmap issue" : "Map issue", res.code, res.message, res.maps);
      return json({ ok: true, issue: res.issue, map: res.map, member: res.member });
    },
  );

  // ---- issue discussion thread: the decision channel (ADR-020) ----
  server.registerTool(
    "issue_comments",
    {
      title: "Read an issue's discussion",
      description:
        "Read the discussion thread on this project's issues — the decision channel where you ask the user questions " +
        "mid-task and they answer (ADR-020). Each comment has a kind (question = a decision you need, answer = the " +
        "user's reply, result = a completion summary, note), a resolved flag (a question with resolved=false is still " +
        "awaiting an answer), and parent_id for replies. Pass `issue` to read one issue's thread, or `open` to see only " +
        "unresolved comments across the project (the decisions waiting on the user). Needs an API token.",
      inputSchema: {
        issue: z.string().optional().describe("Restrict to one issue's thread (issue id from the issues tool)"),
        open: z.boolean().optional().describe("Only unresolved comments — the decisions still awaiting an answer (default: false)"),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ issue, open, path, project }) => {
      const res = await pullIssueComments(rootOf(path), withAuth({ issue, open, slug: project }));
      if (!res.ok || !res.comments) return issueFail("Read issue comments", res.code, res.message);
      return json({ ok: true, count: res.comments.length, comments: res.comments });
    },
  );

  server.registerTool(
    "ask_issue",
    {
      title: "Ask the user a decision on an issue",
      description:
        "Post a decision QUESTION on an issue and stop — this is how you escalate a choice to the user mid-task " +
        "(ADR-020). It posts a kind='question' comment on the issue's thread, which makes the issue stop being " +
        "actionable until the user answers and the question is resolved. Use it whenever you hit a fork the user should " +
        "decide (A vs B, an ambiguous requirement, a risky change). State the options clearly in `body`. With multiple " +
        "people, `mention` the member(s) who should decide (their name from the issues tool's `members`, or just their " +
        "handle) — it then surfaces as 'waiting on you' for exactly them, not the whole team. Re-read with issue_comments " +
        "to pick up the answer, then resolve_issue_question to close it and continue. Needs an API token.",
      inputSchema: {
        issue: z.string().describe("Issue id to ask about (from the issues tool)"),
        body: z.string().describe("The question / decision needed — lay out the options so the user can just pick one"),
        mention: z.array(z.string()).optional().describe("Member(s) who should decide — names/handles from the issues tool's `members` (also write @name in body). Routes 'waiting on you' to them."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ issue, body, mention, path }) => {
      const res = await postIssueComment(rootOf(path), withAuth({ issue_id: issue, body, kind: "question", mention }));
      if (!res.ok || !res.comment) return issueFail("Ask issue", res.code, res.message);
      return json({ ok: true, comment: res.comment, note: "Question posted — the issue is now awaiting the user's decision. Re-check with issue_comments, then resolve_issue_question once answered." });
    },
  );

  server.registerTool(
    "reply_issue",
    {
      title: "Reply on an issue thread",
      description:
        "Post a reply or a note on an issue's discussion thread (ADR-020). Reply under a comment with `parent` (e.g. to " +
        "acknowledge the user's decision or add follow-up), or start a top-level note with `issue`. Defaults to kind " +
        "'answer' for a reply and 'note' otherwise; pass `kind` to override. To close the issue as well, use " +
        "complete_issue (its optional `result` posts the summary for you). Needs an API token.",
      inputSchema: {
        issue: z.string().optional().describe("Issue id for a top-level note (omit when replying)"),
        parent: z.string().optional().describe("Comment id to reply under (inherits the issue)"),
        body: z.string().describe("Comment body (markdown)"),
        kind: z.enum(["note", "question", "answer", "result"]).optional().describe("Override the comment kind"),
        mention: z.array(z.string()).optional().describe("Member(s) to tag — names/handles from the issues tool's `members`"),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ issue, parent, body, kind, mention, path }) => {
      const res = await postIssueComment(rootOf(path), withAuth({ issue_id: issue, parent, body, kind, mention }));
      if (!res.ok || !res.comment) return issueFail("Reply on issue", res.code, res.message);
      return json({ ok: true, comment: res.comment });
    },
  );

  server.registerTool(
    "resolve_issue_question",
    {
      title: "Resolve an issue question",
      description:
        "Mark a decision question on an issue's thread resolved (or reopen it with resolved=false) — the 'decision " +
        "closed' signal (ADR-020). Resolve a question once the user has answered and you've captured the decision; the " +
        "issue becomes actionable again. Also closes a plain note thread. Thread roots only. The comment author, anyone " +
        "who can edit the issue, or a workspace owner/admin can toggle it. Needs an API token.",
      inputSchema: {
        id: z.string().describe("Comment id of the question (from issue_comments)"),
        resolved: z.boolean().optional().describe("false to reopen (default: true)"),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ id, resolved, path }) => {
      const res = await resolveIssueComment(rootOf(path), withAuth({ id, resolved }));
      if (!res.ok) return issueFail("Resolve question", res.code, res.message);
      return json({ ok: true, id: res.id, resolved: res.resolved });
    },
  );

  server.registerTool(
    "complete_issue",
    {
      title: "Complete an issue",
      description:
        "Finish an issue: move it to the project's first DONE-category status (usually 'done'; never a canceled status). " +
        "Completion IS the status change — the same write the web's status chip makes — so nothing else is required " +
        "(ADR-107 in the web repo retired the mandatory result note). Pass `result` only when there is something worth " +
        "a line on the thread (an outcome the user should read, a caveat); routine closes need none — the issue's " +
        "discussion already holds the why. After this, run scan + publish so the code map reflects your changes; the " +
        "publish stamps this issue with the map version that shipped it. Needs an API token.",
      inputSchema: {
        id: z.string().describe("Issue id to complete (from the issues tool)"),
        result: z.string().optional().describe("Optional outcome note — posted as a 'result' comment on the issue's thread when given"),
        status: z.string().optional().describe("Terminal status id from issue_config (default: the first done-category status, usually 'done')"),
        project: z.string().optional().describe("Which project (slug) — say it explicitly when the folder isn't a linked checkout. List them with list_projects."),
        path: z.string().optional().describe("Project root (default: cwd)"),
      },
    },
    async ({ id, result, status, path, project }) => {
      const root = rootOf(path);
      // Resolve the status to move to: explicit, else the project's first DONE-category status
      // (not "first terminal" — a team may list Canceled before Done; ADR-113).
      let target = status;
      if (!target) {
        const g = await pullIssues(root, withAuth({ slug: project }));
        if (!g.ok || !g.graph) return issueFail("Complete issue", g.code, g.message, g.maps);
        const done = doneStatus(g.graph.issue_config);
        if (!done) return text("Complete issue failed: this project's issue_config has no done-category status. Add one in the workspace settings, or use update_issue with an explicit status.");
        target = done;
      }
      const upd = await updateIssue(root, withAuth({ id, set: { status: target } }));
      if (!upd.ok) return issueFail("Complete issue", upd.code, upd.message);
      // The status flip is the completion. A result note is optional (ADR-107): when the caller has
      // one, it lands on the thread as before; when not, nothing is posted — a silent close is the
      // normal close, as it is from the web's status chip.
      let comment: unknown = null;
      if (result && result.trim()) {
        const cmt = await postIssueComment(root, withAuth({ issue_id: id, body: result, kind: "result" }));
        if (!cmt.ok) return issueFail("Complete issue (result note)", cmt.code, cmt.message);
        comment = cmt.comment;
      }
      return json({
        ok: true,
        issue: upd.issue,
        ...(comment ? { result: comment } : {}),
        note: (comment ? "Done + result recorded. " : "Done. ") + "Now run scan + publish so the code map reflects the change — publish stamps this issue with the shipping map version.",
      });
    },
  );

  return server;
}

// ---------- helpers ----------

function text(t: string) {
  return { content: [{ type: "text" as const, text: t }] };
}
function json(obj: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(obj, null, 2) }] };
}

/** Load map.json, mutate the matched screen, then re-emit map.json. */
function writeField(root: string, screenArg: string, mutate: (s: Screen) => void) {
  const map = loadMap(root);
  if (!map) return text("No map.json found — run scan first.");
  const s = matchScreen(map, screenArg);
  if (!s) return text(`Screen not found: ${screenArg}`);
  mutate(s);
  emitMap(root, map);
  return text(`Saved to ${s.id}. Publish to update the hosted map.`);
}

