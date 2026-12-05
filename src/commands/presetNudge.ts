import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { repoPresetsBehind } from "../core/presetUpdate.js";

/**
 * "This repo's preset files are behind" — one line, printed where the repo is actually in use.
 *
 * On an up-to-date CLI the package's preset bodies ARE the latest, so a repo's copies can be judged
 * right here (offline, repo files only — ADR-108). `alkahest update` used to be the only place that
 * asked, and only for the folder it ran in, so every other repo stayed on an old engine unnoticed.
 * The commands a repo's own tooling runs (`notes import`, which the as-built sync engine calls with
 * `--path <repo>`) and `status` (which the preset snippet runs at the start of docs work) ask too.
 *
 * The line is worded for an agent reading the output: it names the command and the folder.
 * `throttle` keeps a sync that imports several maps in a row to one line per repo per window.
 */

const NUDGE_FILE = join(homedir(), ".alkahest", "preset-nudges.json");
const WINDOW_MS = 10 * 60 * 1000;

/** True when this repo was nudged within the window; otherwise records now and returns false. */
function recentlyNudged(root: string): boolean {
  let seen: Record<string, number> = {};
  try { seen = JSON.parse(readFileSync(NUDGE_FILE, "utf8")) as Record<string, number>; } catch { /* first nudge */ }
  const now = Date.now();
  if (now - (seen[root] ?? 0) < WINDOW_MS) return true;
  for (const [k, t] of Object.entries(seen)) if (now - t >= WINDOW_MS) delete seen[k];
  seen[root] = now;
  try {
    mkdirSync(join(homedir(), ".alkahest"), { recursive: true });
    writeFileSync(NUDGE_FILE, JSON.stringify(seen) + "\n");
  } catch { /* best effort — at worst the line repeats */ }
  return false;
}

/**
 * The repo whose preset files to judge: the nearest folder holding `.git` (a directory, or the
 * file a git worktree has), stopping at $HOME. Not the `.alkahest/` project root — a worktree
 * nested inside its main checkout would otherwise be judged by the main checkout's files.
 */
export function repoRootOf(path: string): string {
  const start = resolve(path || ".");
  const home = homedir();
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dir === home || dirname(dir) === dir) return start;
  }
}

/** The presets whose repo files are behind this CLI, for the repo `path` is in (empty on any failure). */
export async function presetsBehind(path: string): Promise<string[]> {
  try {
    return await repoPresetsBehind(repoRootOf(path));
  } catch {
    return [];
  }
}

/** Print the nudge for `path`, if anything is behind. Never throws, never fails the command. */
export async function presetNudge(path: string, opts: { throttle?: boolean; log?: (line: string) => void } = {}): Promise<void> {
  const root = repoRootOf(path);
  const behind = await presetsBehind(root);
  if (!behind.length) return;
  if (opts.throttle && recentlyNudged(root)) return;
  const log = opts.log ?? ((l: string) => console.log(l));
  log(`[alkahest] this repo's ${behind.join(", ")} preset files are behind this CLI — run \`alkahest preset update\` in ${root}, then commit the files it changes.`);
}
