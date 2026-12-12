import { importNotes } from "../core/notesImport.js";
import { presetNudge } from "./presetNudge.js";

/**
 * `alkahest notes import <dir>` — the one note command left in the CLI, because it reads a local folder
 * (hosted ADR-140): a folder of markdown files becomes notes on a note map, matched by source path so a
 * re-run updates instead of duplicating (the as-built docs sync runs it). Reading and editing notes is
 * the hosted MCP server's job (`notes`, `get_note`, `add_note`, `update_note`, …).
 */

const die = (msg: string): void => {
  console.error(`[alkahest] ${msg}`);
  process.exitCode = 1;
};

const failMessage = (code: string | undefined, message: string | undefined, action: string): string => {
  const known: Record<string, string> = {
    invalid_token: "✗ Token invalid or revoked. Run 'alkahest login' again.",
    forbidden: "✗ Only the project owner or a collaborator can do this.",
    not_found: `✗ ${message ?? "Not found."}`,
    no_slug: `${message ?? "Which project?"}\n  Pass --slug <slug> ('alkahest link' lists them), or run 'alkahest setup <slug>' to link this folder.`,
    slug_taken: `✗ ${message ?? "That note slug is already taken in this map."}`,
    ambiguous_map: `✗ ${message ?? "This project has several note maps."}\n  Pass --map <slug> — the project's Maps page at alkahest.app lists them and makes new ones.`,
    note_deleted: `✗ ${message ?? "This note is in the Trash."}\n  Restore it from the project's Trash at alkahest.app first.`,
  };
  return known[code ?? ""] ?? `${action} failed: ${message}`;
};

export interface NotesImportOptions {
  api?: string; slug?: string; path?: string; map?: string;
  exclude?: string[]; dryRun?: boolean;
}

/** Import a folder of Obsidian-style .md files — one note per file; [[wikilinks]] stay in the text and render at read time. */
export async function notesImport(dir: string, options: NotesImportOptions): Promise<void> {
  const res = await importNotes(options.path || ".", {
    api: options.api, slug: options.slug, mapSlug: options.map,
    dir, exclude: options.exclude, dryRun: options.dryRun,
  });
  if (!res.ok) {
    if (res.code === "ambiguous_map" && res.maps?.length) {
      return die(`${res.message}\n  Pass --map with one of: ${res.maps.map((m) => m.slug).join(", ")}`);
    }
    return die(failMessage(res.code, res.message, "notes import"));
  }
  const label = options.dryRun ? "would import" : "imported";
  const renames = res.renamed ? `, ${res.renamed} retitled in place (source_path match)` : "";
  console.log(`[alkahest] ${label} ${res.files?.length ?? 0} file(s): ${res.created} new, ${res.updated} updated, ${res.unchanged ?? 0} unchanged${renames} — ${res.linked} [[ref]](s) resolve (drawn from the text at read time)`);
  if (res.withProps) {
    const schema = options.dryRun
      ? "schema will be registered on the map"
      : `schema registered: ${res.defsAdded ?? 0} definition(s) added${res.defsMerged ? `, ${res.defsMerged} option set(s) merged` : ""}`;
    console.log(`[alkahest] frontmatter properties harvested from ${res.withProps} file(s) — ${schema}`);
  }
  if (res.unresolved?.length) {
    console.log(`[alkahest] unresolved [[targets]] (no matching file or note): ${res.unresolved.join(", ")}`);
  }
  for (const f of res.failures ?? []) console.error(`[alkahest] ✗ ${f.file}: ${f.message}`);
  if (res.failures?.length) process.exitCode = 1;
  // A repo's docs sync runs this with --path <repo>: the moment to say its preset files are old.
  await presetNudge(options.path || ".", { throttle: true });
}
