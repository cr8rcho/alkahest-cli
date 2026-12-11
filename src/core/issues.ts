import { agentClientHeaders } from "./agentClient.js";
import { loadCredentials, resolveApiUrl, resolveToken } from "./credentials.js";
import { resolveProject } from "./project.js";

/**
 * Client for the hosted Issue Map (alkahest ADR-004): a human/agent-authored
 * graph of work items per published project — issues as nodes, blocks/contains/relates
 * edges, optional links into the code map. Issues live only in the cloud (the web
 * viewer edits them via RLS); the CLI/MCP read and write through the issues-pull /
 * issues-post / issues-update edge functions with an alk_ token.
 *
 * Like publish.ts/comments.ts, everything returns a structured result and never
 * writes to stdout/stderr.
 */

/** The meaning layer behind a status (web ADR-113). The server reads only this; names are the team's. */
export type StatusCategory = "backlog" | "todo" | "in_progress" | "done" | "canceled";
export const STATUS_CATEGORIES: readonly StatusCategory[] = ["backlog", "todo", "in_progress", "done", "canceled"];

export interface IssueConfig {
  nodeTypes: {
    id: string;
    label?: string;
    /** The node's outline on the issue map: circle | square | diamond (web ADR-114). */
    shape?: string;
    /** The type new issues get. */
    is_default?: boolean;
    description?: string;
  }[];
  statuses: {
    id: string;
    label?: string;
    /** Derived by the server from `category` (done | canceled); older servers set it directly. */
    terminal?: boolean;
    category?: StatusCategory;
    /** The status new issues get. */
    is_default?: boolean;
    /** The team's one-liner on when an issue belongs here. */
    description?: string;
    color?: string;
  }[];
}

export interface Issue {
  id: string;
  type: string;
  status: string;
  title: string;
  body: string | null;
  /** Fixed enum: none | low | medium | high | urgent (cloud migration 0020). */
  priority: string;
  /** Due date as YYYY-MM-DD, or null. */
  due_on: string | null;
  /** Assigned user id (a project member), or null. Names resolve on the hosted viewer. */
  assignee_id: string | null;
  /** 'node' (existing map node) | 'route'/'resource' (prospective — awaits convergence). */
  target_kind: "node" | "route" | "resource" | null;
  target_key: string | null;
  shipped_map_version_id: string | null;
  /** Issue properties (ADR-079): flat object; reserved key `tags` = string array. */
  props?: Record<string, unknown> | null;
  /** When the issue was archived ("put away", ADR-024), or null. Archived issues only
   *  appear in a pull that opted in with `archived: true`; they are never actionable. */
  archived_at?: string | null;
  /** Unresolved decision questions on this issue (ADR-020). >0 ⇒ awaiting a human answer. */
  open_questions?: number;
  /** Agent sessions on the issue right now (hosted ADR-139) — absent from servers older than 2026-12. */
  working?: import("./work.js").WorkingEntry[];
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** A node on the per-issue discussion thread (ADR-020 decision channel). */
export interface IssueComment {
  id: string;
  issue_id: string;
  parent_id: string | null;
  /** note | question | answer | result. */
  kind: string;
  body: string;
  resolved: boolean;
  author_id: string;
  author_name: string | null;
  /** Mentioned member user ids (ADR-020 §9) — who the decision is routed to. */
  mentions: string[];
  created_at: string;
  updated_at: string;
}

/** A project member (for @mention targets). */
export interface IssueMember {
  id: string;
  name: string | null;
}

export interface IssueEdge {
  from_issue: string;
  to_issue: string;
  kind: "blocks" | "contains" | "relates";
}

export interface IssueMapLink {
  issue_id: string;
  node_key: string; // 's:…' | 'r:…'
  kind: "navigate" | "call";
}

export interface IssueGraph {
  slug: string;
  name: string | null;
  issue_config: IssueConfig;
  /** Which keys this project overrides itself (ADR-115) — `issue_config` is already the effective result. */
  issue_config_overrides?: { statuses: boolean; types: boolean };
  /** Project members — @mention targets for routing a decision (ADR-020 §9). */
  members: IssueMember[];
  /** The issue map's property schema (ADR-079 — the scoped/sole map's; [] when ambiguous). */
  prop_defs?: { key: string; type: string; options: string[] | null; sort: number }[];
  issues: Issue[];
  edges: IssueEdge[];
  links: IssueMapLink[];
}

export interface IssuesResult {
  ok: boolean;
  graph?: IssueGraph;
  /** Resolved project root (nearest ancestor with .alkahest/). */
  root?: string;
  /** no_api | no_token | no_slug | not_found | ambiguous_map | invalid_token | network | <server error>. */
  code?: string;
  message?: string;
  /** Present on ambiguous_map / unknown-slug: the project's issue maps (slug + name). */
  maps?: { slug: string; name: string | null }[];
}

interface AuthContext {
  apiUrl: string;
  token: string;
  root: string;
  slug?: string;
}

/** Resolve api/token/slug once; shared by every call below (and by core/tasks.ts). */
export function authContext(
  path: string,
  params: { api?: string; token?: string; slug?: string },
  needSlug: boolean,
): AuthContext | { code: string; message: string; root: string } {
  const creds = loadCredentials();
  const { root, slug } = resolveProject(path, params.slug);
  const apiUrl = resolveApiUrl(params.api, creds);
  if (!apiUrl) {
    return { root, code: "no_api", message: "Missing API URL. Set ALKAHEST_API_URL (or run 'alkahest login --api <url>')." };
  }
  const token = resolveToken(params.token, creds);
  if (!token) {
    return { root, code: "no_token", message: "Not authenticated. Set ALKAHEST_TOKEN (or run 'alkahest login')." };
  }
  if (needSlug && !slug) {
    return { root, code: "no_slug", message: "Which project? Name it explicitly, or bind this folder by publishing" };
  }
  return { apiUrl, token, root, slug };
}

export async function request(
  url: string,
  token: string,
  body?: unknown,
): Promise<{ ok: boolean; status: string; body: any }> {
  let res: Response;
  try {
    res = await fetch(url, body === undefined
      ? { headers: { authorization: `Bearer ${token}`, ...agentClientHeaders() } }
      : { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...agentClientHeaders() }, body: JSON.stringify(body) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, status: "network", body: { error: `could not reach ${url} (${msg})` } };
  }
  let parsed: any = null;
  try {
    parsed = await res.json();
  } catch {
    /* non-JSON error body */
  }
  return { ok: res.ok, status: String(res.status), body: parsed };
}

export const fail = (res: { status: string; body: any }, what: string) => ({
  ok: false as const,
  code: res.body?.error ?? "http",
  message: res.body?.message ?? res.body?.error ?? `${what} failed (${res.status})`,
  // `ambiguous_map` / unknown-slug errors carry a structured map list so callers can guide
  // ("pick one of …, or create one") without parsing the message string.
  ...(Array.isArray(res.body?.maps) ? { maps: res.body.maps as { slug: string; name: string | null }[] } : {}),
});

export interface PullIssuesParams {
  api?: string;
  token?: string;
  slug?: string;
  /** Restrict to one issue map within the project (a project can hold several). */
  mapSlug?: string;
  /** Server-side text filter: title/body substring. Edges/links stay unfiltered. */
  q?: string;
  /** Include archived issues (default: false — the server hides them as non-workable). */
  archived?: boolean;
}

/** Fetch the project's issue graph (issues + edges + map links + effective config). */
export async function pullIssues(path: string, params: PullIssuesParams = {}): Promise<IssuesResult> {
  const ctx = authContext(path, params, true);
  if ("code" in ctx) return { ok: false, ...ctx };

  const mapQ = params.mapSlug ? `&map=${encodeURIComponent(params.mapSlug)}` : "";
  const textQ = params.q ? `&q=${encodeURIComponent(params.q)}` : "";
  const archQ = params.archived ? "&archived=1" : "";
  const res = await request(`${ctx.apiUrl}/issues-pull?slug=${encodeURIComponent(ctx.slug!)}${mapQ}${textQ}${archQ}`, ctx.token);
  if (!res.ok) return fail(res, "pull");
  const proj = (res.body?.projects ?? []).find((p: any) => p.slug === ctx.slug) ?? res.body?.projects?.[0];
  return {
    ok: true,
    root: ctx.root,
    graph: {
      slug: ctx.slug!,
      name: proj?.name ?? null,
      issue_config: proj?.issue_config ?? { nodeTypes: [], statuses: [] },
      issue_config_overrides: proj?.issue_config_overrides,
      prop_defs: proj?.prop_defs ?? [],
      members: proj?.members ?? [],
      issues: proj?.issues ?? [],
      edges: proj?.edges ?? [],
      links: proj?.links ?? [],
    },
  };
}

export interface CreateIssueParams {
  api?: string;
  token?: string;
  slug?: string;
  /** Which issue map to add to (a project can hold several). Omit → the sole one (else error). */
  mapSlug?: string;
  title: string;
  type?: string;
  status?: string;
  /** Start by MEANING: the server picks the project's first status of this category (ADR-113).
   *  Ignored when `status` is also given. */
  category?: StatusCategory;
  body?: string;
  /** none | low | medium | high | urgent (default none). */
  priority?: string;
  /** Due date YYYY-MM-DD. */
  due_on?: string | null;
  /** Assignee user id (must be a project member; the server validates). */
  assignee_id?: string | null;
  target_kind?: "node" | "route" | "resource";
  target_key?: string;
  /** Issue properties (ADR-079): flat object; reserved key `tags` = string array. */
  props?: Record<string, unknown>;
  /** Existing issue id — creates a contains edge parent→new (epic→task). */
  parent_id?: string;
  links?: { node_key: string; kind: "navigate" | "call" }[];
  /** The source tracker's id (e.g. a Jira key). Unique per project: an issue that already carries
   *  it is UPDATED instead of duplicated (web 0154) — re-running an import is safe. */
  external_key?: string;
}

export interface IssueWriteResult {
  ok: boolean;
  issue?: Issue;
  /** createIssue: false when an issue with the same external_key existed and was updated. */
  created?: boolean;
  deleted?: boolean;
  code?: string;
  message?: string;
  /** Present on ambiguous_map / unknown-slug: the project's issue maps (slug + name). */
  maps?: { slug: string; name: string | null }[];
}

export async function createIssue(path: string, params: CreateIssueParams): Promise<IssueWriteResult> {
  const ctx = authContext(path, params, true);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  if (!params.title?.trim()) return { ok: false, code: "no_title", message: "Issue title is required." };

  const res = await request(`${ctx.apiUrl}/issues-post`, ctx.token, {
    slug: ctx.slug,
    mapSlug: params.mapSlug,
    title: params.title.trim(),
    type: params.type,
    status: params.status,
    category: params.category,
    body: params.body,
    priority: params.priority,
    due_on: params.due_on ?? null,
    assignee_id: params.assignee_id ?? null,
    target_kind: params.target_kind ?? null,
    target_key: params.target_key ?? null,
    props: params.props,
    external_key: params.external_key,
    parent_id: params.parent_id,
    links: params.links,
  });
  if (!res.ok) return fail(res, "create");
  return { ok: true, created: res.body?.created !== false, issue: res.body?.issue };
}

export interface UpdateIssueParams {
  api?: string;
  token?: string;
  id: string;
  set?: {
    title?: string;
    body?: string | null;
    type?: string;
    status?: string;
    /** Move by MEANING: the server picks the project's first status of this category (ADR-113).
     *  Ignored when `status` is also given. */
    category?: StatusCategory;
    priority?: string;
    due_on?: string | null;
    assignee_id?: string | null;
    target_kind?: "node" | "route" | "resource" | null;
    target_key?: string | null;
    /** ADR-079: SHALLOW-merged — a null value deletes that key; null clears all. */
    props?: Record<string, unknown> | null;
    /** ADR-024 archive ("put away"): an ISO timestamp archives, null restores. Archived issues
     *  are hidden from pulls (unless `archived: true`) and never actionable. */
    archived_at?: string | null;
    /** Reparent: replaces the `contains` edge into this issue (null = detach from any epic). */
    parent_id?: string | null;
  };
  /** Edge specs name the OTHER endpoint; the issue `id` fills the omitted side. */
  add_edges?: { from?: string; to?: string; kind: IssueEdge["kind"] }[];
  remove_edges?: { from?: string; to?: string; kind: IssueEdge["kind"] }[];
  add_links?: { node_key: string; kind: IssueMapLink["kind"] }[];
  remove_links?: string[];
  delete?: boolean;
}

export async function updateIssue(path: string, params: UpdateIssueParams): Promise<IssueWriteResult> {
  const ctx = authContext(path, params, false);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  if (!params.id) return { ok: false, code: "no_id", message: "Issue id is required." };

  const { api: _a, token: _t, ...body } = params;
  const res = await request(`${ctx.apiUrl}/issues-update`, ctx.token, body);
  if (!res.ok) return fail(res, "update");
  return res.body?.deleted ? { ok: true, deleted: true } : { ok: true, issue: res.body?.issue };
}

export interface MapIssueParams {
  api?: string;
  token?: string;
  slug?: string;
  /** Issue id (uuid, from 'issues pull' / the issues tool). */
  issueId: string;
  /** Which issue map to place it on. Omit → the sole one (else `ambiguous_map`). */
  mapSlug?: string;
  /** true → take the issue OFF the map instead. The issue itself is never deleted. */
  remove?: boolean;
}

export interface IssueMembershipResult {
  ok: boolean;
  /** The issue row (id + title) echoed by the server. */
  issue?: { id: string; title: string };
  /** The resolved issue map (id + slug). */
  map?: { id: string; slug: string };
  /** Whether the issue sits on the map after the call. */
  member?: boolean;
  code?: string;
  message?: string;
  /** Present on ambiguous_map / unknown-slug: the project's issue maps (slug + name). */
  maps?: { slug: string; name: string | null }[];
}

/**
 * Place an issue on an issue map, or take it off (map membership). Issue maps are lenses
 * over the project's issue pool — an issue can appear on several maps at once, and removing
 * it from one never deletes the issue. Add is an idempotent upsert. (Canvas x/y went with the
 * hosted 0134 migration — the sim owns every position; the server accepts and ignores them
 * from older clients.)
 */
export async function mapIssue(path: string, params: MapIssueParams): Promise<IssueMembershipResult> {
  const ctx = authContext(path, params, true);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  if (!params.issueId?.trim()) return { ok: false, code: "no_id", message: "Issue id is required." };

  const res = await request(`${ctx.apiUrl}/issues-map`, ctx.token, {
    slug: ctx.slug,
    issue: params.issueId.trim(),
    map: params.mapSlug,
    remove: params.remove === true,
  });
  if (!res.ok) return fail(res, params.remove ? "unmap" : "map");
  return { ok: true, issue: res.body?.issue, map: res.body?.map, member: !!res.body?.member };
}

// ── Issue discussion thread (ADR-020 decision channel) ─────────────────────────────────
// The per-issue Q&A loop: an agent posts a `question` to ask the user a decision while
// working, a member replies (the decision), resolving the question closes it, and a
// `result` records what shipped. Reads/writes go through the issue-comments-{pull,post,
// resolve} edge functions with the same alk_ token — mirroring comments.ts.

export interface IssueCommentsResult {
  ok: boolean;
  comments?: IssueComment[];
  root?: string;
  code?: string;
  message?: string;
}

export interface PullIssueCommentsParams {
  api?: string;
  token?: string;
  slug?: string;
  /** Restrict to one issue's thread. */
  issue?: string;
  /** Only unresolved comments (the decision-pending signal). */
  open?: boolean;
}

/** Fetch issue discussion threads (optionally one issue's, optionally only unresolved). */
export async function pullIssueComments(path: string, params: PullIssueCommentsParams = {}): Promise<IssueCommentsResult> {
  const ctx = authContext(path, params, true);
  if ("code" in ctx) return { ok: false, ...ctx };

  const q = new URLSearchParams({ slug: ctx.slug! });
  if (params.issue) q.set("issue", params.issue);
  if (params.open) q.set("open", "1");
  const res = await request(`${ctx.apiUrl}/issue-comments-pull?${q.toString()}`, ctx.token);
  if (!res.ok) return fail(res, "pull comments");
  const proj = (res.body?.projects ?? []).find((p: any) => p.slug === ctx.slug) ?? res.body?.projects?.[0];
  return { ok: true, root: ctx.root, comments: proj?.comments ?? [] };
}

export interface PostIssueCommentParams {
  api?: string;
  token?: string;
  /** Target issue (new comment). Omit when replying — `parent` carries the thread. */
  issue_id?: string;
  /** Reply under this comment id (inherits the issue). */
  parent?: string;
  body: string;
  /** note | question | answer | result. Defaults: 'answer' for a reply, else 'note'. */
  kind?: string;
  /** @mention targets (ADR-020 §9): member ids OR display-name handles. The server keeps only
   *  project members. Tag who should decide so it surfaces as "waiting on you" for them. */
  mention?: string | string[];
}

export interface IssueCommentResult {
  ok: boolean;
  comment?: IssueComment;
  code?: string;
  message?: string;
}

/** Post a comment on an issue, or a reply (`parent`). kind 'question' asks for a decision. */
export async function postIssueComment(path: string, params: PostIssueCommentParams): Promise<IssueCommentResult> {
  const ctx = authContext(path, params, false);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  if (!params.body?.trim()) return { ok: false, code: "no_body", message: "Comment body is required." };
  if (!params.issue_id && !params.parent) return { ok: false, code: "no_target", message: "issue_id (or parent for a reply) is required." };

  const mentions = params.mention === undefined ? undefined : (Array.isArray(params.mention) ? params.mention : [params.mention]);
  const res = await request(`${ctx.apiUrl}/issue-comments-post`, ctx.token, {
    issue_id: params.issue_id,
    parent_id: params.parent,
    body: params.body.trim(),
    kind: params.kind,
    mentions,
  });
  if (!res.ok) return fail(res, "post comment");
  return { ok: true, comment: res.body?.comment };
}

/** Resolve (or reopen) an issue comment — the "decision closed" signal for a question. */
export async function resolveIssueComment(
  path: string,
  params: { api?: string; token?: string; id: string; resolved?: boolean },
): Promise<{ ok: boolean; id?: string; resolved?: boolean; code?: string; message?: string }> {
  const ctx = authContext(path, params, false);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  if (!params.id) return { ok: false, code: "no_id", message: "Comment id is required." };

  const res = await request(`${ctx.apiUrl}/issue-comments-resolve`, ctx.token, {
    id: params.id,
    resolved: params.resolved ?? true,
  });
  if (!res.ok) return fail(res, "resolve comment");
  return { ok: true, id: res.body?.id, resolved: res.body?.resolved };
}

/** Status ids marked terminal in the config (= "this work is finished", done OR canceled). */
export function terminalStatuses(config: IssueConfig): Set<string> {
  return new Set((config.statuses ?? []).filter((s) => s.terminal).map((s) => s.id));
}

/** Status ids of one category, in config order (empty on a pre-category server). */
export function statusesOfCategory(config: IssueConfig, category: StatusCategory): string[] {
  return (config.statuses ?? []).filter((s) => s.category === category).map((s) => s.id);
}

/**
 * The status "I finished this" should land on: the first DONE-category status. Terminal now also
 * covers canceled (ADR-113), so "first terminal" could mean "Canceled" when a team lists it first;
 * the terminal fallback only applies to servers that don't send categories yet.
 */
export function doneStatus(config: IssueConfig): string | null {
  return statusesOfCategory(config, "done")[0]
    ?? ((config.statuses ?? []).some((s) => s.category) ? null : [...terminalStatuses(config)][0] ?? null);
}

/**
 * Derive what the graph itself can't store: which issues are DONE (terminal status)
 * and which are ACTIONABLE — not done, every incoming `blocks` edge comes from a done
 * issue, AND no open decision question is awaiting a human answer (ADR-020). An issue
 * blocked on a decision is no more workable than one blocked by a dependency, so it
 * drops out of "what can I start right now" until the question is resolved.
 */
export function deriveIssueStates(
  graph: IssueGraph,
): Map<string, { done: boolean; actionable: boolean; blockedBy: string[]; awaitingDecision: boolean }> {
  const terminal = terminalStatuses(graph.issue_config);
  const byId = new Map(graph.issues.map((i) => [i.id, i]));
  const out = new Map<string, { done: boolean; actionable: boolean; blockedBy: string[]; awaitingDecision: boolean }>();
  for (const issue of graph.issues) {
    const done = terminal.has(issue.status);
    const blockedBy = graph.edges
      .filter((e) => e.kind === "blocks" && e.to_issue === issue.id)
      .map((e) => e.from_issue)
      .filter((from) => !terminal.has(byId.get(from)?.status ?? ""));
    const awaitingDecision = (issue.open_questions ?? 0) > 0;
    out.set(issue.id, {
      done,
      // An archived issue is "put away" — never workable, whatever its status.
      actionable: !done && blockedBy.length === 0 && !awaitingDecision && !issue.archived_at,
      blockedBy,
      awaitingDecision,
    });
  }
  return out;
}

// ---- project issue config (ADR-115) ----------------------------------------------------------

export interface SetIssueConfigParams {
  api?: string;
  token?: string;
  slug?: string;
  /** An array sets the project's own statuses; null inherits the workspace's again; omit = untouched. */
  statuses?: IssueConfig["statuses"] | null;
  /** An array sets the project's own types; null inherits the workspace's again; omit = untouched. */
  types?: IssueConfig["nodeTypes"] | null;
  /** Where issues go whose status/type id disappears: {statuses: {old: new}, types: {old: new}}. */
  reassign?: { statuses?: Record<string, string>; types?: Record<string, string> };
  /** Fill reassign gaps by meaning: a status → the first new status of its category, a type → the default. */
  auto_reassign?: boolean;
}

export interface SetIssueConfigResult {
  ok: boolean;
  /** The project's EFFECTIVE config after the write. */
  issue_config?: IssueConfig;
  overrides?: { statuses: boolean; types: boolean };
  moved?: { statuses: number; types: number };
  code?: string;
  message?: string;
}

/**
 * Set or reset a PROJECT's own issue statuses/types (the override layer above the workspace
 * vocabulary — `issues-config` edge function, web ADR-115). Owner / workspace admin only. The
 * workspace's vocabulary is never written from here; that is a web-settings decision.
 */
export async function setIssueConfig(path: string, params: SetIssueConfigParams): Promise<SetIssueConfigResult> {
  const ctx = authContext(path, params, true);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  if (params.statuses === undefined && params.types === undefined) {
    return { ok: false, code: "nothing_to_change", message: "Pass statuses and/or types (an array to set, null to inherit the workspace again)." };
  }
  const body: Record<string, unknown> = { slug: ctx.slug, reassign: params.reassign ?? {}, auto_reassign: !!params.auto_reassign };
  if (params.statuses !== undefined) body.statuses = params.statuses;
  if (params.types !== undefined) body.types = params.types;
  const res = await request(`${ctx.apiUrl}/issues-config`, ctx.token, body);
  if (!res.ok) return fail(res, "issues config");
  return { ok: true, issue_config: res.body?.issue_config, overrides: res.body?.overrides, moved: res.body?.moved };
}
