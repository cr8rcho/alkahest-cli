#!/usr/bin/env node
// cloud ADR-142 check: two builds of `notes import` must plan every file the same way.
// Runs importNotes({ dryRun: true }) from each build over the same staged folder and compares the
// per-file plan (action, matched_by, retitle, title, folder, source) and the counts. Dry runs write
// nothing; each build does its own pull, so run the two close together.
//
// Usage: node scripts/import-plan-compare.mjs <old dist/core/notesImport.js> <new dist/core/notesImport.js> \
//          <repo root (for the saved project binding)> <staged map dir> <map slug> [project slug]
// Exit 0 = same plan, 1 = a difference (printed).
import { relative } from "node:path";
import { pathToFileURL } from "node:url";

const [oldMod, newMod, root, dir, mapSlug, slug] = process.argv.slice(2);
const load = async (p) => (await import(pathToFileURL(p).href)).importNotes;
const run = async (importNotes) => {
  const res = await importNotes(root, { dir, mapSlug, slug, dryRun: true });
  if (!res.ok) throw new Error(`${res.code}: ${res.message}`);
  const files = res.files.map((f) => ({
    file: relative(dir, f.file), title: f.title, action: f.action, matched_by: f.matched_by ?? null,
    retitle: !!f.retitle, folder: f.folder, source: f.source,
  })).sort((a, b) => a.file.localeCompare(b.file));
  return { files, counts: { created: res.created, updated: res.updated, unchanged: res.unchanged, renamed: res.renamed } };
};
const [a, b] = [await run(await load(oldMod)), await run(await load(newMod))];
let diffs = 0;
for (let i = 0; i < Math.max(a.files.length, b.files.length); i++) {
  if (JSON.stringify(a.files[i]) !== JSON.stringify(b.files[i])) {
    diffs++;
    console.log("DIFF old:", JSON.stringify(a.files[i]));
    console.log("     new:", JSON.stringify(b.files[i]));
  }
}
if (JSON.stringify(a.counts) !== JSON.stringify(b.counts)) { diffs++; console.log("DIFF counts", a.counts, b.counts); }
console.log(`${mapSlug}: ${a.files.length} files — ${JSON.stringify(a.counts)} — ${diffs ? `${diffs} DIFFERENCES` : "same plan"}`);
process.exit(diffs ? 1 : 0);
