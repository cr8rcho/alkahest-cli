import { homedir } from "node:os";
import { sep } from "node:path";
import { createInterface } from "node:readline/promises";
import { loadCredentials } from "../core/credentials.js";
import type { ProjectInfo } from "../core/listProjects.js";
import {
  linkRoot, matchProject, readMcpJson, removeMcpEnv, removeMcpServer, shadowedMcpEnv, writeClaudeProjectLine,
  writeLink,
} from "../core/link.js";
import { mcpRegistration, REMOTE_MCP_ADD, REMOTE_MCP_URL, registerRemoteMcp, replaceLocalMcp } from "../core/mcpRegistration.js";
import { localSlug } from "../core/project.js";
import { authStatus } from "../core/status.js";
import { signInWithBrowser } from "./login.js";

/**
 * `alkahest setup [project]` — make this folder ready for an agent, in one idempotent run:
 *   1. signed in?           (if not, the browser sign-in runs right here — same as `alkahest login`)
 *   2. bind the folder       (.alkahest/project.json — same file publish writes — and the project line
 *                             in the repo's CLAUDE.md, which is how agents on the remote MCP server know
 *                             the project; hosted ADR-140)
 *   3. register the remote MCP server (alkahest.app/api/mcp) at Claude Code's USER scope, once per
 *      machine — replacing the old local `alkahest mcp` registration when that is what's there
 *   4. tidy .mcp.json: its `alkahest` entry ran the local server, its env lines are dead
 *
 * `alkahest link [project]` is steps 1, 2 and 4 — rebinding a folder on a machine that is
 * already set up. Both are written to be run BY an agent from a pasted prompt (the web's
 * "Connect a folder" dialog): plain lines, a non-zero exit with the next action when it stops,
 * and no prompt it can't answer without --yes.
 */

export interface SetupOptions {
  path?: string;
  api?: string;
  /** Answer yes to every question (rebind, .mcp.json cleanup). */
  yes?: boolean;
  /** commander's --no-mcp → false. */
  mcp?: boolean;
}

/** ~/… for display — the full scratch/temp paths agents run in are long. */
const tilde = (p: string) => (p === homedir() || p.startsWith(homedir() + sep) ? "~" + p.slice(homedir().length) : p);

const isTTY = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

async function confirm(question: string, yes: boolean | undefined, dflt: boolean): Promise<boolean> {
  if (yes) return true;
  if (!isTTY()) return dflt;
  const a = await ask(`${question} ${dflt ? "[Y/n]" : "[y/N]"} `);
  if (!a) return dflt;
  return /^y(es)?$/i.test(a);
}

function label(p: ProjectInfo): string {
  const ws = p.workspace ? p.workspace.name || p.workspace.slug : "";
  const name = p.name && p.name !== p.slug ? `  ${p.name}` : "";
  return `${p.slug}${name}${ws ? `  (${ws})` : ""}`;
}

function printList(projects: ProjectInfo[]): void {
  for (const p of projects) console.log(`    ${label(p)}`);
}

/** Pick from a list on a terminal; null when there's no terminal or the answer isn't a choice. */
async function pick(projects: ProjectInfo[]): Promise<ProjectInfo | null> {
  if (!isTTY() || !projects.length) return null;
  console.log("  Which project is this folder for?");
  projects.forEach((p, i) => console.log(`    ${String(i + 1).padStart(2)}. ${label(p)}`));
  const a = await ask("  Number or slug: ");
  const n = Number(a);
  if (Number.isInteger(n) && n >= 1 && n <= projects.length) return projects[n - 1];
  return matchProject(a, projects).project ?? null;
}


export async function setup(input: string | undefined, options: SetupOptions = {}, mode: "setup" | "link" = "setup"): Promise<void> {
  const root = linkRoot(options.path ?? ".");
  const fail = (lines: string[]) => {
    console.log(lines.join("\n"));
    process.exitCode = 1;
  };

  // 1. Signed in? If not, sign in through the browser right here (it only waits — nothing to answer,
  //    so an agent running this just relays the link). The project list is also what we verify the
  //    slug against.
  let auth = await authStatus({ api: options.api });
  if (auth.state === "anonymous" || auth.state === "invalid" || auth.state === "expired") {
    const head = auth.state === "anonymous" ? "not signed in" : auth.state === "expired" ? "token expired" : "token invalid or revoked";
    console.log(`· ${head} — signing in with your browser first`);
    if (!(await signInWithBrowser({ api: options.api, verifyAfter: false }))) {
      return fail(["  Then run this command again."]);
    }
    auth = await authStatus({ api: options.api });
    if (!auth.ok && auth.state !== "unreachable") {
      return fail([`✗ the new sign-in didn't verify (${auth.message ?? auth.state})`, "  Run 'alkahest status' to see why."]);
    }
  }
  if (auth.state === "scoped") {
    return fail([
      "✗ this token is scoped (widget/capture) — setup needs a full-access token",
      "  Run 'alkahest login --force' to sign in with your account, then run this command again.",
    ]);
  }
  if (auth.state === "unreachable") {
    return fail([`✗ could not reach the API (${auth.message ?? "network error"})`, "  Check your connection and run this command again."]);
  }
  const projects = auth.projects ?? [];
  console.log(`✓ signed in${auth.workspaces?.length ? ` — ${auth.workspaces.map((w) => w.name || w.slug).join(", ")}` : ""}`);

  // 2. Which project. Named → the folder's current binding → the repo's .mcp.json env (the
  //    config this replaces) → ask.
  const current = localSlug(root);
  const fromMcp = readMcpJson(root)?.env.ALKAHEST_PROJECT;
  const wanted = input?.trim() || current || fromMcp; // an existing link wins at runtime, so it wins here too
  let project: ProjectInfo | undefined;
  if (wanted) {
    const m = matchProject(wanted, projects);
    if (m.project) {
      project = m.project;
      if (!m.exact) console.log(`  "${wanted}" → ${project.slug}`);
    } else if (m.candidates.length) {
      project = (await pick(m.candidates)) ?? undefined;
      if (!project) return fail([`✗ "${wanted}" matches several projects — pass the slug:`, ...m.candidates.map((p) => `    ${label(p)}`)]);
    } else {
      return fail([
        `✗ no project "${wanted}" on this account`,
        ...(projects.length ? ["  Projects you can reach:"] : ["  This account has no projects yet — create one at https://www.alkahest.app/home/projects"]),
      ].concat(projects.length ? projects.map((p) => `    ${label(p)}`) : []));
    }
  } else {
    project = (await pick(projects)) ?? undefined;
    if (!project) {
      if (!projects.length) {
        return fail(["✗ this account has no projects yet", "  Create one at https://www.alkahest.app/home/projects, or run `alkahest publish` in a code repo."]);
      }
      console.log("✗ which project? Run again with one of these:");
      printList(projects);
      console.log(`  e.g. alkahest ${mode} ${projects[0].slug}`);
      process.exitCode = 1;
      return;
    }
  }

  if (current && current !== project.slug) {
    const ok = await confirm(`  This folder is linked to ${current}. Switch it to ${project.slug}?`, options.yes, false);
    if (!ok) {
      return fail([`✗ left linked to ${current}`, `  Pass --yes to switch it to ${project.slug}.`]);
    }
  }
  const link = writeLink(root, project.slug);
  console.log(`✓ this folder → ${project.slug}${link.changed ? "" : " (already linked)"}`);
  console.log(`  ${tilde(root)}/.alkahest/project.json`);
  const claude = writeClaudeProjectLine(root, project.slug);
  if (claude.action !== "unchanged") {
    console.log(`✓ CLAUDE.md ${claude.action === "created" ? "created with" : claude.action === "added" ? "now names" : "updated to"} the project — agents pass it as \`project\``);
  }
  if (project.capability === "viewer") {
    console.log("  Note: you're a viewer on this project — your agent can read it but not write issues or notes.");
  }

  // 3. The remote MCP server, once per machine (hosted ADR-140 — there is no local server anymore).
  let restart = false;
  if (mode === "setup" && options.mcp !== false) {
    const state = mcpRegistration();
    if (state === "remote") {
      console.log(`✓ MCP server "alkahest" already registered (Claude Code, user scope → ${REMOTE_MCP_URL})`);
    } else if (state === "no_claude") {
      console.log("· Claude Code not found — add the alkahest server in your agent yourself:");
      console.log(`    ${REMOTE_MCP_URL}   (it signs in with your Alkahest account)`);
    } else if (state === "other") {
      console.log(`· Claude Code has an "alkahest" server set up some other way — left as it is. The alkahest server is ${REMOTE_MCP_URL}`);
    } else {
      const r = state === "local" ? replaceLocalMcp() : registerRemoteMcp();
      if (r.ok) {
        console.log(state === "local"
          ? `✓ switched MCP server "alkahest" from the local \`alkahest mcp\` to ${REMOTE_MCP_URL} (Claude Code, user scope)`
          : `✓ registered MCP server "alkahest" → ${REMOTE_MCP_URL} (Claude Code, user scope)`);
        restart = true;
      } else {
        console.log(`✗ could not register the MCP server: ${r.message || "claude mcp failed"}`);
        console.log(`    ${REMOTE_MCP_ADD}`);
        process.exitCode = 1;
      }
    }
  }

  // 4. .mcp.json: an `alkahest` entry there ran the local server (`alkahest mcp`), which is gone.
  if (readMcpJson(root)) {
    const ok = await confirm("  This repo's .mcp.json registers the old local alkahest server, which no longer runs. Remove that entry?", options.yes, false);
    if (ok && removeMcpServer(root)) {
      console.log('✓ removed the "alkahest" entry from .mcp.json');
    } else {
      const dead = shadowedMcpEnv(root);
      if (dead.length && (await confirm(`  Remove just its ${dead.join(" and ")} line${dead.length > 1 ? "s" : ""}?`, options.yes, false))) {
        console.log(`✓ removed ${removeMcpEnv(root, dead).join(", ")} from .mcp.json`);
      }
      console.log('· .mcp.json still registers "alkahest" as the local server — delete that entry; the user-scope remote server covers every repo. --yes removes it.');
    }
  }

  console.log("");
  if (restart) console.log("! Restart your Claude Code session; it asks you to sign in to Alkahest the first time it uses the tools (or run /mcp).");
  const name = project.name || project.slug;
  console.log(`Ready. Your agent now works on ${name} from this folder.`);
  if (!loadCredentials().token && process.env.ALKAHEST_TOKEN) {
    console.log("  (Signed in through ALKAHEST_TOKEN only — `alkahest login --token …` saves it for every agent on this machine.)");
  }
}

export async function link(input: string | undefined, options: SetupOptions = {}): Promise<void> {
  return setup(input, options, "link");
}
