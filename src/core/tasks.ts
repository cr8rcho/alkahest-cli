/**
 * Tasks — the PERSONAL lightweight sibling of an issue (ADR-050 §8): a private checklist item
 * (title + done + optional due / project tag / free tags). Only its creator sees it. The web
 * reads/writes via RLS; the CLI/MCP go through tasks-pull / tasks-post with an alk_ token. Agent
 * writes land with origin='agent', for the token user's own list. No published project is required —
 * omit the project and it's a personal Inbox task in the token user's workspace.
 */
import { authContext, request, fail } from "./issues.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type TaskStanding = "important" | "normal" | "backlog";

export interface Task {
  id: string;
  title: string;
  body: string | null;
  done: boolean;
  due_on: string | null;
  tags: string[];
  /** Where it sits in the list (cloud ADR-135): important = above everything, under any sort;
   * backlog = parked in a folded section, off Home. Absent from servers older than 2026-12. */
  standing?: TaskStanding;
  origin: string;
  /** Note-ification intent (ADR-067): keep = merge content as-is into a note, enrich = research
   * first, null = plain task. The processing loop scans open tasks that carry a mode. */
  note_mode: "keep" | "enrich" | null;
  /** Target note slug (project-unique), null = the agent picks the destination. */
  note: string | null;
  /** Selected skill NAME (ADR-068), null = the owner's 'task_note' default applies. */
  skill: string | null;
  /** Unresolved thread notes waiting to be folded into the body (ADR-062). */
  pending_notes: number;
  /** Open questions on the thread awaiting an answer (ADR-062). */
  open_questions: number;
  project: { slug: string; name: string | null } | null;
  /** The task's page on the web (/home/tasks/:id, cloud ADR-120) — absent from servers older than 2026-12. */
  url?: string;
  /** Agent sessions on the task right now (hosted ADR-139) — absent from servers older than 2026-12. */
  working?: import("./work.js").WorkingEntry[];
}

export interface TasksResult {
  ok: boolean;
  root?: string;
  tasks?: Task[];
  code?: string;
  message?: string;
  /** Present on ambiguous_workspace: the user's workspaces to disambiguate. */
  workspaces?: { slug: string; name: string | null }[];
}

export interface PullTasksParams {
  api?: string;
  token?: string;
  /** Restrict to tasks tagged to this project (slug). Default: all my tasks. */
  project?: string;
  /** open (default) = not done; all = include done. Promoted tasks excluded. */
  status?: "open" | "all";
  /** Server-side text filter: title/body substring. */
  q?: string;
  /** Only tasks with this standing (ADR-135). */
  standing?: TaskStanding;
}

/** List the token user's personal tasks (open by default). */
export async function pullTasks(path: string, params: PullTasksParams = {}): Promise<TasksResult> {
  const ctx = authContext(path, { api: params.api, token: params.token }, false);
  if ("code" in ctx) return { ok: false, ...ctx };
  const qs: string[] = [];
  if (params.status === "all") qs.push("status=all");
  if (params.project) qs.push(`slug=${encodeURIComponent(params.project)}`);
  if (params.q) qs.push(`q=${encodeURIComponent(params.q)}`);
  if (params.standing) qs.push(`standing=${params.standing}`);
  const res = await request(`${ctx.apiUrl}/tasks-pull${qs.length ? `?${qs.join("&")}` : ""}`, ctx.token);
  if (!res.ok) return fail(res, "pull");
  return { ok: true, root: ctx.root, tasks: (res.body?.tasks ?? []) as Task[] };
}

export interface CreateTaskParams {
  api?: string;
  token?: string;
  /** Optional PROJECT tag (slug). Omit for a personal Inbox task. Overrides the local checkout's link. */
  slug?: string;
  /** Which workspace the Inbox task lives in (slug/id) — only needed when no project and you're in several. */
  workspace?: string;
  title: string;
  body?: string;
  /** Due date YYYY-MM-DD. */
  due_on?: string | null;
  /** Free tags (personal labels). */
  tags?: string[];
  /** Per-user idempotency: re-posting the same dedup_key updates the live task instead of duplicating. */
  dedup_key?: string;
  /** Note-ification intent (ADR-067): keep = merge as-is, enrich = research first. */
  note_mode?: "keep" | "enrich";
  /** Target note slug. Setting a target without note_mode implies 'keep'. */
  note?: string;
  /** Skill name (ADR-068) — how the note should be written. Omit for the 'task_note' default. */
  skill?: string;
  /** important / normal / backlog (ADR-135). Omit for normal; on a dedup re-post, omitting keeps it. */
  standing?: TaskStanding;
}

export interface TaskWriteResult {
  ok: boolean;
  task?: any;
  code?: string;
  message?: string;
  workspaces?: { slug: string; name: string | null }[];
}

export interface CompleteTaskParams {
  api?: string;
  token?: string;
  /** Task id (from list_tasks / add_task). */
  id: string;
  /** true → reopen a done task instead of completing it. */
  reopen?: boolean;
}

/** Complete (or reopen) one of the token user's personal tasks. A promoted task is refused by
 * the backend (409 `promoted`) — its live copy is the issue, so completion belongs there. */
export async function completeTask(path: string, params: CompleteTaskParams): Promise<TaskWriteResult> {
  const ctx = authContext(path, { api: params.api, token: params.token }, false);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  if (!params.id?.trim()) return { ok: false, code: "no_id", message: "Task id is required." };
  const res = await request(`${ctx.apiUrl}/tasks-update`, ctx.token, {
    id: params.id.trim(),
    done: !params.reopen,
  });
  if (!res.ok) return fail(res, "update") as TaskWriteResult;
  return { ok: true, task: res.body?.task };
}

export interface UpdateTaskParams {
  api?: string;
  token?: string;
  /** Task id (from list_tasks / add_task). */
  id: string;
  title?: string;
  /** New body; null clears it. */
  body?: string | null;
  /** New due date (YYYY-MM-DD); null clears it. */
  due_on?: string | null;
  /** REPLACES the whole tag set. */
  tags?: string[];
  /** Note-ification intent (ADR-067); null switches it off (and clears the target). */
  note_mode?: "keep" | "enrich" | null;
  /** Target note slug; null clears the target (keeps the mode). Implies note_mode 'keep' when unset. */
  note?: string | null;
  /** Skill name (ADR-068); null clears (falls back to the 'task_note' default). */
  skill?: string | null;
  /** important / normal / backlog (ADR-135). */
  standing?: TaskStanding;
}

/** Edit one of the token user's personal tasks — only the passed keys change. Promoted tasks
 * are refused by the backend (409 `promoted` — act on the issue instead). */
export async function updateTask(path: string, params: UpdateTaskParams): Promise<TaskWriteResult> {
  const ctx = authContext(path, { api: params.api, token: params.token }, false);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  if (!params.id?.trim()) return { ok: false, code: "no_id", message: "Task id is required." };
  const payload: Record<string, unknown> = { id: params.id.trim() };
  if (params.title !== undefined) payload.title = params.title;
  if (params.body !== undefined) payload.body = params.body;
  if (params.due_on !== undefined) payload.due_on = params.due_on;
  if (params.tags !== undefined) payload.tags = params.tags;
  if (params.note_mode !== undefined) payload.note_mode = params.note_mode;
  if (params.note !== undefined) payload.note = params.note;
  if (params.skill !== undefined) payload.skill = params.skill;
  if (params.standing !== undefined) payload.standing = params.standing;
  if (Object.keys(payload).length === 1) return { ok: false, code: "no_fields", message: "Pass at least one field to change (title, body, due_on, tags, note_mode, note, skill, standing)." };
  const res = await request(`${ctx.apiUrl}/tasks-update`, ctx.token, payload);
  if (!res.ok) return fail(res, "update") as TaskWriteResult;
  return { ok: true, task: res.body?.task };
}

export interface PromoteTaskParams {
  api?: string;
  token?: string;
  /** Task id (from list_tasks / add_task). */
  id: string;
  /** Optional ISSUE map slug to place the new issue on (default: none — pool issue, map_issue later). */
  map?: string;
}

export interface PromoteTaskResult extends TaskWriteResult {
  /** The issue the task became — cite `ref` ("#13") from here on. */
  issue?: { id: string; ref?: number | null; title?: string };
  project?: string | null;
}

/** Promote one of the token user's personal tasks into an issue (ADR-105) — the SAME atomic path
 * as the web's "Promote to issue": issue created from the title/body, lineage stamped on the task
 * (it leaves the open list), the task thread MOVED onto the issue, one `task_promoted` journal row.
 * Refused by the backend: 404 not yours, 400 `unfiled` (Inbox task — file it first), 403
 * `forbidden` (needs editor), 409 `promoted` (already an issue — carries `issue_id`). */
export async function promoteTask(path: string, params: PromoteTaskParams): Promise<PromoteTaskResult> {
  const ctx = authContext(path, { api: params.api, token: params.token }, false);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  if (!params.id?.trim()) return { ok: false, code: "no_id", message: "Task id is required." };
  const res = await request(`${ctx.apiUrl}/tasks-promote`, ctx.token, {
    id: params.id.trim(),
    map: params.map?.trim() || undefined,
  });
  if (!res.ok) {
    const f = fail(res, "promote") as PromoteTaskResult;
    if (res.body?.issue_id) f.issue = { id: res.body.issue_id };
    return f;
  }
  return { ok: true, task: res.body?.task, issue: res.body?.issue, project: res.body?.project ?? null };
}

/** Create a personal task (origin='agent'). No published project required — the project is an
 * optional tag; without one the task lands in the token user's workspace Inbox. */
export async function createTask(path: string, params: CreateTaskParams): Promise<TaskWriteResult> {
  // needSlug=false: a task doesn't require a project. ctx.slug is the local checkout's link (if any),
  // or params.slug when passed — sent only when present so an unlinked cwd still makes an Inbox task.
  const ctx = authContext(path, { api: params.api, token: params.token, slug: params.slug }, false);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  if (!params.title?.trim()) return { ok: false, code: "no_title", message: "Task title is required." };

  const res = await request(`${ctx.apiUrl}/tasks-post`, ctx.token, {
    slug: ctx.slug ?? undefined,
    workspace: params.workspace,
    title: params.title.trim(),
    body: params.body,
    due_on: params.due_on ?? null,
    // No assignee: a task is PERSONAL (0073 — RLS reads gate on created_by), so pointing one at
    // someone else only hides it from them. The shared unit of work is an issue.
    tags: params.tags,
    dedup_key: params.dedup_key,
    note_mode: params.note_mode,
    note: params.note,
    skill: params.skill,
    standing: params.standing,
  });
  if (!res.ok) {
    const r = fail(res, "create") as TaskWriteResult;
    if (Array.isArray(res.body?.workspaces)) r.workspaces = res.body.workspaces;
    return r;
  }
  return { ok: true, task: res.body?.task };
}

// ---- skills (ADR-068/070) — writing/processing instruction documents ----
// A skill's body is markdown the processing agent FOLLOWS when producing output for the
// user; first consumer is the note-ification loop (ADR-067). `default_for` lists the
// contexts a skill is the default of (currently just 'task_note'). Since ADR-070 the
// list is the UNION of the user's personal skills and the team skills shared in their
// workspaces — `scope` ('personal' | 'workspace') + `workspace` (slug) tell them apart
// (absent on servers predating ADR-070).

export interface SkillDoc {
  id: string;
  name: string;
  body: string | null;
  scope?: "personal" | "workspace";
  workspace?: string | null;
  default_for: string[];
}

export interface SkillsResult {
  ok: boolean;
  skills?: SkillDoc[];
  code?: string;
  message?: string;
}

/** List the token user's skills (names + instruction bodies + per-context defaults). */
export async function pullSkills(path: string, params: { api?: string; token?: string } = {}): Promise<SkillsResult> {
  const ctx = authContext(path, { api: params.api, token: params.token }, false);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  const res = await request(`${ctx.apiUrl}/skills-pull`, ctx.token);
  if (!res.ok) return fail(res, "pull") as SkillsResult;
  return { ok: true, skills: (res.body?.skills ?? []) as SkillDoc[] };
}

export interface SaveSkillParams {
  api?: string;
  token?: string;
  /** Skill name (unique per owner) — an existing name is UPDATED (idempotent migration). */
  name: string;
  /** Markdown instructions. Omit to keep an existing skill's body on update. */
  body?: string;
  /** Contexts this skill becomes the default of (e.g. ['task_note']). Unlisted contexts untouched. */
  default_for?: string[];
  /** Rename: the skill currently named this becomes `name` (defaults/task selections follow). */
  rename_from?: string;
}

export interface SaveSkillResult {
  ok: boolean;
  skill?: SkillDoc;
  code?: string;
  message?: string;
}

/** Create or update a skill by name (skills-post upsert — safe to re-run). */
export async function saveSkill(path: string, params: SaveSkillParams): Promise<SaveSkillResult> {
  const ctx = authContext(path, { api: params.api, token: params.token }, false);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  if (!params.name?.trim()) return { ok: false, code: "no_name", message: "Skill name is required." };
  const res = await request(`${ctx.apiUrl}/skills-post`, ctx.token, {
    name: params.name.trim(),
    body: params.body,
    default_for: params.default_for,
    rename_from: params.rename_from,
  });
  if (!res.ok) return fail(res, "save") as SaveSkillResult;
  return { ok: true, skill: res.body?.skill as SkillDoc };
}

// ---- task thread (ADR-062) — the issue decision channel's grammar on a personal task ----
// kind note|question|answer|result + parent replies + resolved, with one delta: notes resolve
// too (resolved note = "integrated into the task body"). Backed by the task-comments-{pull,post,
// resolve} edge functions; agent writes land with origin='agent'.

export interface TaskComment {
  id: string;
  task_id: string;
  parent_id: string | null;
  kind: string;
  body: string;
  resolved: boolean;
  origin: string;
  created_at: string;
  updated_at: string;
}

export interface TaskCommentsResult {
  ok: boolean;
  comments?: TaskComment[];
  code?: string;
  message?: string;
}

/** Read one task's thread (`task`), or every unresolved note/question across the user's tasks
 * (`open`) — the "what's waiting to be integrated" sweep. One of the two is required. */
export async function pullTaskComments(
  path: string,
  params: { api?: string; token?: string; task?: string; open?: boolean } = {},
): Promise<TaskCommentsResult> {
  const ctx = authContext(path, { api: params.api, token: params.token }, false);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  const qs: string[] = [];
  if (params.task) qs.push(`task=${encodeURIComponent(params.task)}`);
  if (params.open) qs.push("open=1");
  if (!qs.length) return { ok: false, code: "bad_request", message: "Pass a task id or open:true." };
  const res = await request(`${ctx.apiUrl}/task-comments-pull?${qs.join("&")}`, ctx.token);
  if (!res.ok) return fail(res, "pull") as TaskCommentsResult;
  return { ok: true, comments: (res.body?.comments ?? []) as TaskComment[] };
}

export interface PostTaskCommentParams {
  api?: string;
  token?: string;
  /** Task id for a top-level comment (omit when replying). */
  task_id?: string;
  /** Comment id to reply under (inherits the task). */
  parent?: string;
  body: string;
  /** Default: 'answer' for a reply, 'note' otherwise. */
  kind?: "note" | "question" | "answer" | "result";
}

export interface TaskCommentResult {
  ok: boolean;
  comment?: TaskComment;
  code?: string;
  message?: string;
}

/** Post a comment (or reply) on one of the token user's tasks — origin='agent'. A promoted
 * task is refused by the backend (409 `promoted` — its thread lives on the issue). */
export async function postTaskComment(path: string, params: PostTaskCommentParams): Promise<TaskCommentResult> {
  const ctx = authContext(path, { api: params.api, token: params.token }, false);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  if (!params.body?.trim()) return { ok: false, code: "no_body", message: "Comment body is required." };
  if (!params.task_id?.trim() && !params.parent?.trim()) {
    return { ok: false, code: "no_target", message: "Pass a task id (top-level) or a parent comment id (reply)." };
  }
  const res = await request(`${ctx.apiUrl}/task-comments-post`, ctx.token, {
    task_id: params.task_id?.trim() || undefined,
    parent_id: params.parent?.trim() || undefined,
    body: params.body,
    kind: params.kind,
  });
  if (!res.ok) return fail(res, "post") as TaskCommentResult;
  return { ok: true, comment: res.body?.comment as TaskComment };
}

/** Stamp a task comment resolved (note = integrated into the body, question = decided) or
 * reopen it with resolved=false. Only notes and questions are resolvable. */
export async function resolveTaskComment(
  path: string,
  params: { api?: string; token?: string; id: string; resolved?: boolean },
): Promise<{ ok: boolean; id?: string; resolved?: boolean; code?: string; message?: string }> {
  const ctx = authContext(path, { api: params.api, token: params.token }, false);
  if ("code" in ctx) return { ok: false, code: ctx.code, message: ctx.message };
  if (!params.id?.trim()) return { ok: false, code: "no_id", message: "Comment id is required." };
  const res = await request(`${ctx.apiUrl}/task-comments-resolve`, ctx.token, {
    id: params.id.trim(),
    resolved: params.resolved,
  });
  if (!res.ok) return fail(res, "resolve") as { ok: boolean; code?: string; message?: string };
  return { ok: true, id: res.body?.id, resolved: res.body?.resolved };
}
