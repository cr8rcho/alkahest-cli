#!/usr/bin/env node
// cloud ADR-149 check: the as-built sync removes the note of a deleted document, and no other note.
// Each scenario gets its own throwaway git repo + bare origin, HOME and in-memory notes API on
// localhost, then runs the real sync engine against the built CLI. Nothing leaves this machine.
//
// Usage: npm run build && node scripts/sync-prune-check.mjs [name filter]
// Exit 0 = every scenario behaved, 1 = a difference (printed).
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "dist", "cli.js");
const ENGINE = process.env.SYNC_ENGINE || join(ROOT, "presets", "as-built", "sync-docs-maps.mjs");
if (!existsSync(CLI)) { console.error("run `npm run build` first"); process.exit(1); }

const sha = (s) => createHash("sha256").update(s ?? "", "utf8").digest("hex");

/** Just enough of the notes edge functions: pull (hash mode), post, update, delete, props. */
async function fakeApi() {
  const state = { notes: [], deletes: [], pulls: 0, failUpdate: null, forbidDelete: false, n: 0 };
  const add = (map, title, source, body = "x") => {
    const id = `id-${++state.n}`;
    const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "note";
    let slug = base;
    for (let i = 2; state.notes.some((n) => n.slug === slug); i++) slug = `${base}-${i}`;
    const note = { id, slug, title, body, folder: null, props: source ? { source_path: source } : null, map, trashed: false };
    state.notes.push(note);
    return note;
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    let raw = "";
    for await (const c of req) raw += c;
    const b = raw ? JSON.parse(raw) : {};
    const send = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    const out = (n) => ({ ...n, body_sha256: sha(n.body) });
    if (url.pathname === "/notes-pull") {
      state.pulls++;
      return send(200, { project: { slug: "p" }, maps: ["adr", "as-built"].map((slug) => ({
        slug, name: slug, edges: [], notes: state.notes.filter((n) => n.map === slug && !n.trashed).map((n) => { const { body, ...o } = out(n); return o; }),
      })) });
    }
    if (url.pathname === "/notes-post") {
      const n = add(b.mapSlug, b.title, undefined, b.body);
      Object.assign(n, { folder: b.folder ?? null, props: b.props ?? null });
      return send(200, { note: out(n) });
    }
    if (url.pathname === "/notes-update") {
      const n = state.notes.find((x) => x.id === b.note || x.slug === b.note);
      if (!n) return send(404, { error: "not_found" });
      if (b.delete) {
        if (state.forbidDelete) return send(403, { error: "forbidden", message: "Only the note author or a workspace owner/admin can delete or restore it." });
        if (!b.reason || b.reason.length > 200) return send(400, { error: "bad_request", message: "bad reason" });
        n.trashed = true;
        state.deletes.push({ title: n.title, reason: b.reason });
        return send(200, { ok: true, deleted: true, id: n.id, slug: n.slug });
      }
      if (state.failUpdate && (n.props?.source_path ?? "").includes(state.failUpdate)) return send(500, { error: "boom", message: "update exploded" });
      for (const k of ["title", "body", "folder"]) if (b[k] !== undefined) n[k] = b[k];
      if (b.props) n.props = { ...n.props, ...b.props };
      return send(200, { note: out(n) });
    }
    if (url.pathname === "/notes-props") return send(200, { added: 0, merged: 0, skipped: 0 });
    return send(200, { ok: true, workspaces: [], projects: [], skills: [] }); // sign-in state and the like
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { state, add, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

const scenarios = [];
const scenario = (name, fn, opts) => scenarios.push({ name, fn, opts });

async function sandbox({ sub = "" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "alkahest-prune-check-"));
  const home = join(dir, "home"), bin = join(dir, "bin"), origin = join(dir, "origin.git"), repo = join(dir, "repo");
  for (const d of [home, bin, repo]) mkdirSync(d, { recursive: true });
  const shim = (text) => { writeFileSync(join(bin, "alkahest"), text); chmodSync(join(bin, "alkahest"), 0o755); };
  shim(`#!/bin/sh\nexec "${process.execPath}" "${CLI}" "$@"\n`);
  const api = await fakeApi();
  const env = {
    PATH: `${bin}${delimiter}${process.env.PATH}`, HOME: home, TMPDIR: dir, CI: "1",
    ALKAHEST_API_URL: api.url, ALKAHEST_TOKEN: "alk_check", ALKAHEST_PROJECT: "p", ALKAHEST_NO_UPDATE_NOTIFIER: "1",
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
  };
  const git = (...a) => execFileSync("git", a, { cwd: repo, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const root = join(repo, sub);
  const doc = (p, h1, body = "body") => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), `# ${h1}\n\n${body}\n`); };
  const rm = (p) => rmSync(join(root, p));
  const commit = (m) => { git("add", "-A"); git("commit", "-qm", m); };
  git("init", "-q", "-b", "main");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin], { env });
  git("remote", "add", "origin", origin);
  mkdirSync(join(root, "scripts"), { recursive: true });
  copyFileSync(ENGINE, join(root, "scripts", "sync-docs-maps.mjs"));
  const push = () => { git("push", "-q", "-u", "origin", "HEAD"); };
  const sync = (...args) => new Promise((resolve) => {
    const p = spawn(process.execPath, [join(root, "scripts", "sync-docs-maps.mjs"), ...args], { cwd: root, env });
    let out = "";
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => resolve({ code, out }));
  });
  const live = () => api.state.notes.filter((n) => !n.trashed).map((n) => n.title).sort();
  return { dir, repo, root, origin, api, git, doc, rm, commit, push, sync, live, shim, done: () => { api.close(); rmSync(dir, { recursive: true, force: true }); } };
}

const eq = (what, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);
};
const has = (r, text) => { if (!r.out.includes(text)) throw new Error(`output lacks ${JSON.stringify(text)}\n${r.out}`); };
const lacks = (r, text) => { if (r.out.includes(text)) throw new Error(`output should not have ${JSON.stringify(text)}\n${r.out}`); };

scenario("a deleted document's note is listed, planned, then trashed; every other note stays", async (s) => {
  s.doc("docs/modules/keep.md", "Module — Keep");
  s.doc("docs/modules/gone.md", "Module — Gone");
  s.doc("docs/features/팔로우.md", "Feature — 팔로우");
  s.doc("docs/modules/back.md", "Module — Back");
  s.doc("docs/decisions/001-first.md", "ADR-001: First");
  s.commit("docs"); s.push();
  eq("first sync", (await s.sync()).code, 0);
  s.api.add("as-built", "From another repo", "docs/modules/elsewhere.md");
  s.api.add("as-built", "Hand written", undefined);
  // another branch's document, already synced from there
  s.git("checkout", "-qb", "feature"); s.doc("docs/decisions/002-open-pr.md", "ADR-002: Open PR"); s.commit("adr 2");
  await s.sync();
  s.git("checkout", "-q", "main");
  s.rm("docs/modules/gone.md"); s.rm("docs/features/팔로우.md"); s.rm("docs/modules/back.md"); s.commit("delete");
  s.doc("docs/modules/back.md", "Module — Back"); s.commit("restore back"); s.push();
  const before = s.live();

  const plain = await s.sync();
  eq("plain exit", plain.code, 0); eq("plain trashes nothing", s.api.state.deletes, []);
  has(plain, "2 note(s) whose document was deleted"); has(plain, "--prune to send them"); has(plain, "From another repo"); has(plain, "ADR-002 Open PR");
  const dry = await s.sync("--dry-run", "--prune");
  eq("dry exit", dry.code, 0); eq("dry run trashes nothing", s.api.state.deletes, []); has(dry, "would go to the Trash");
  const pruned = await s.sync("--prune");
  eq("prune exit", pruned.code, 0);
  eq("trashed exactly", s.api.state.deletes.map((d) => d.title).sort(), ["Gone", "팔로우"]);
  eq("reason", s.api.state.deletes.find((d) => d.title === "Gone").reason, "document deleted from the repo: docs/modules/gone.md");
  eq("the rest stays", s.live(), before.filter((t) => !["Gone", "팔로우"].includes(t)));
  const again = await s.sync("--prune");
  eq("second prune", [again.code, s.api.state.deletes.length], [0, 2]); lacks(again, "whose document was deleted");
});

scenario("a deletion that is only on a branch waits for the merge", async (s) => {
  s.doc("docs/modules/a.md", "Module — A"); s.doc("docs/modules/b.md", "Module — B"); s.commit("docs"); s.push();
  await s.sync();
  s.git("checkout", "-qb", "cut"); s.rm("docs/modules/b.md"); s.commit("cut b");
  const onBranch = await s.sync("--prune");
  eq("on the branch", [onBranch.code, s.api.state.deletes.length], [0, 0]); lacks(onBranch, "whose document was deleted");
  s.git("push", "-q", "origin", "cut:main"); // merged; the local origin/main moves with --prune's own fetch
  await s.sync("--prune");
  eq("after the merge", s.api.state.deletes.map((d) => d.title), ["B"]);
});

scenario("a checkout behind main neither loses nor reports main's newer documents", async (s) => {
  s.doc("docs/modules/a.md", "Module — A"); s.commit("docs"); s.push();
  s.doc("docs/modules/new.md", "Module — New"); s.commit("new"); s.push();
  await s.sync();
  s.git("reset", "-q", "--hard", "HEAD~1");
  const r = await s.sync("--prune");
  eq("nothing trashed", [r.code, s.api.state.deletes.length], [0, 0]); lacks(r, "to check by hand");
});

scenario("a document deleted, then back on a main this machine has not fetched, keeps its note", async (s) => {
  s.doc("docs/modules/a.md", "Module — A"); s.doc("docs/modules/b.md", "Module — B"); s.commit("docs"); s.push();
  await s.sync();
  s.rm("docs/modules/b.md"); s.commit("cut b"); s.push();
  const at = s.git("rev-parse", "HEAD").trim();
  s.doc("docs/modules/b.md", "Module — B"); s.commit("b is back"); s.push();
  s.git("reset", "-q", "--hard", at); s.git("update-ref", "refs/remotes/origin/main", at);
  const r = await s.sync("--prune");
  eq("nothing trashed", [r.code, s.api.state.deletes.length], [0, 0]);
});

scenario("moved: same note. Moved and retitled at once: new note, the old one is trashed", async (s) => {
  s.doc("docs/modules/a.md", "Module — A"); s.doc("docs/modules/b.md", "Module — B"); s.commit("docs"); s.push();
  await s.sync();
  const idA = s.api.state.notes.find((n) => n.title === "A").id;
  s.git("mv", "docs/modules/a.md", "docs/modules/a2.md");
  s.rm("docs/modules/b.md"); s.doc("docs/modules/c.md", "Module — C"); s.commit("move"); s.push();
  await s.sync("--prune");
  eq("live", s.live(), ["A", "C"]);
  eq("A kept its note", s.api.state.notes.find((n) => n.title === "A").id, idA);
  eq("trashed", s.api.state.deletes.map((d) => d.title), ["B"]);
});

scenario("restoring a trashed note after a sync made its replacement shows up as a duplicate", async (s) => {
  s.doc("docs/decisions/003-x.md", "ADR-003: X"); s.commit("docs"); s.push();
  await s.sync();
  const first = s.api.state.notes[0];
  first.trashed = true; await s.sync(); first.trashed = false;
  const r = await s.sync("--prune");
  eq("two notes, none trashed", [s.live(), s.api.state.deletes.length], [["ADR-003 X", "ADR-003 X"], 0]);
  has(r, "'adr-003-x-2' is the note kept current");
});

scenario("the last document of a map can go", async (s) => {
  s.doc("docs/decisions/001-only.md", "ADR-001: Only"); s.doc("docs/modules/a.md", "Module — A"); s.commit("docs"); s.push();
  await s.sync();
  s.rm("docs/decisions/001-only.md"); s.commit("cut"); s.push();
  const r = await s.sync("--prune");
  eq("exit + live", [r.code, s.live()], [0, ["A"]]);
});

scenario("a failed file stops the trashing", async (s) => {
  s.doc("docs/modules/a.md", "Module — A"); s.doc("docs/modules/b.md", "Module — B"); s.commit("docs"); s.push();
  await s.sync();
  s.doc("docs/modules/a.md", "Module — A", "changed"); s.rm("docs/modules/b.md"); s.commit("edit"); s.push();
  s.api.state.failUpdate = "modules/a.md";
  const r = await s.sync("--prune");
  eq("exit 1, nothing trashed", [r.code, s.api.state.deletes.length], [1, 0]); has(r, "nothing is trashed while files fail");
  s.api.state.failUpdate = null;
  const ok = await s.sync("--prune");
  eq("then it goes", [ok.code, s.api.state.deletes.length], [0, 1]);
});

scenario("no right to delete: exit 3, no retry", async (s) => {
  s.doc("docs/modules/a.md", "Module — A"); s.doc("docs/modules/b.md", "Module — B"); s.commit("docs"); s.push();
  await s.sync();
  s.rm("docs/modules/b.md"); s.commit("cut"); s.push();
  s.api.state.forbidDelete = true;
  const r = await s.sync("--prune");
  eq("exit", r.code, 3); has(r, "could not trash b: Only the note author"); lacks(r, "(retry");
});

for (const [name, break_] of [
  ["a shallow clone", (s) => {
    s.git("fetch", "-q", "--depth=1", "origin", "main"); // grafts the history at the tip
    writeFileSync(join(s.repo, ".git", "shallow"), s.git("rev-parse", "HEAD"));
  }],
  ["an unreachable origin", (s) => rmSync(s.origin, { recursive: true, force: true })],
  ["no git repository", (s) => rmSync(join(s.repo, ".git"), { recursive: true, force: true })],
  ["no origin", (s) => s.git("remote", "remove", "origin")],
]) {
  scenario(`${name}: syncs, lists, trashes nothing, says why (exit 3)`, async (s) => {
    s.doc("docs/modules/a.md", "Module — A"); s.doc("docs/modules/b.md", "Module — B"); s.commit("docs"); s.push();
    await s.sync();
    s.rm("docs/modules/b.md"); s.commit("cut"); s.push();
    break_(s);
    const r = await s.sync("--prune");
    eq("exit + deletes", [r.code, s.api.state.deletes.length], [3, 0]); has(r, "nothing was trashed"); has(r, "docs/modules/b.md");
    eq("a plain sync is still fine", (await s.sync()).code, 0);
  });
}

scenario("docs in a subfolder of the repo", async (s) => {
  s.doc("docs/modules/a.md", "Module — A"); s.doc("docs/modules/b.md", "Module — B"); s.commit("docs"); s.push();
  await s.sync();
  s.rm("docs/modules/b.md"); s.commit("cut"); s.push();
  const r = await s.sync("--prune");
  eq("exit + trashed", [r.code, s.api.state.deletes.map((d) => d.title)], [0, ["B"]]); lacks(r, "to check by hand");
}, { sub: "apps/web" });

scenario("an older CLI: the sync works as before, --prune says to update", async (s) => {
  s.shim(`#!/bin/sh\ncase "$*" in *--help*) echo "Usage: old"; exit 0;; *--sources*) echo "unknown option" >&2; exit 1;; esac\nexec "${process.execPath}" "${CLI}" "$@"\n`);
  s.doc("docs/decisions/001-a.md", "ADR-001: A"); s.doc("docs/modules/a.md", "Module — A"); s.commit("docs"); s.push();
  eq("plain", (await s.sync()).code, 0);
  const r = await s.sync("--prune");
  eq("prune", r.code, 3); has(r, "too old for --prune");
});

const filter = process.argv[2];
const results = await Promise.all(scenarios.filter((x) => !filter || x.name.includes(filter)).map(async ({ name, fn, opts }) => {
  const s = await sandbox(opts);
  try { await fn(s); return { name }; } catch (err) { return { name, err }; } finally { s.done(); }
}));
for (const r of results) console.log(r.err ? `✗ ${r.name}\n    ${r.err.message}` : `✓ ${r.name}`);
const bad = results.filter((r) => r.err).length;
console.log(bad ? `\n${bad} of ${results.length} FAILED` : `\nall ${results.length} scenarios pass`);
process.exit(bad ? 1 : 0);
