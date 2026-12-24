import { readFileSync } from "node:fs";

/**
 * Leftover notes: notes on the import's target map that no imported file claimed (cloud ADR-149).
 * Import only ever adds and updates, so a document deleted from the repo used to leave its note on
 * the map for good, silently.
 *
 * "This folder has no such file" does NOT mean the document was deleted: it may live on another
 * branch, or this checkout may be behind. Only the caller's version control can tell, so the caller
 * (the as-built sync engine) hands over a sources file:
 *   present — documents that exist in the checkout or on the main branch;
 *   deleted — documents the main branch's history removed.
 * Only a note whose document is in `deleted` may be sent to the Trash, and only when asked (`prune`).
 * Everything else that looks left over is listed for a person to judge.
 */

export interface SourcesFile {
  present: string[];
  deleted: string[];
}

export type LeftoverKind =
  /** Its document was deleted, by the caller's evidence — the only kind `prune` touches. */
  | "deleted"
  /** Another note on this map mirrors the same document, and that one is the note kept current. */
  | "duplicate"
  /** Its document is neither present nor known to be deleted (another branch's, another repo's). */
  | "unknown"
  /** Carries no source_path: written by hand, or imported before the prop existed. */
  | "no_source";

export interface Leftover {
  id: string;
  slug: string;
  title: string;
  kind: LeftoverKind;
  source?: string;
  /** For duplicates: the slug of the note that stays current. */
  keeps?: string;
  /** Set when `prune` sent it to the Trash. */
  trashed?: boolean;
}

export interface LeftoverCandidate {
  id: string;
  slug: string;
  title: string;
  /** props.source_path, trimmed; undefined when the note has none. */
  source?: string;
}

/** Read and check a sources file. Throws with a plain message on anything malformed. */
export function readSourcesFile(file: string): SourcesFile {
  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
  const list = (key: "present" | "deleted"): string[] => {
    const v = (raw as Record<string, unknown> | null)?.[key];
    if (!Array.isArray(v) || v.some((s) => typeof s !== "string")) throw new Error(`"${key}" must be a list of paths`);
    return v as string[];
  };
  return { present: list("present"), deleted: list("deleted") };
}

/**
 * Sort the target map's notes into leftovers. `claimed` = note id → the source it mirrors now, for
 * every note an imported file matched or created. A path in both lists counts as present.
 */
export function findLeftovers(notes: LeftoverCandidate[], claimed: Map<string, { source: string; slug: string }>, sources: SourcesFile): Leftover[] {
  const present = new Set(sources.present);
  const deleted = new Set(sources.deleted);
  const keeper = new Map([...claimed.values()].map((c) => [c.source, c.slug]));
  const out: Leftover[] = [];
  for (const { id, slug, title, source } of notes) {
    if (claimed.has(id)) continue;
    const base = { id, slug, title };
    if (!source) out.push({ ...base, kind: "no_source" });
    else if (keeper.has(source)) out.push({ ...base, kind: "duplicate", source, keeps: keeper.get(source) });
    else if (present.has(source)) continue; // exists, just not part of this import
    else out.push({ ...base, kind: deleted.has(source) ? "deleted" : "unknown", source });
  }
  return out;
}

/** The Trash reason (server limit: 200 characters). The path's tail identifies the document. */
export function trashReason(source: string): string {
  const lead = "document deleted from the repo: ";
  const room = 200 - lead.length;
  return lead + (source.length > room ? `…${source.slice(-(room - 1))}` : source);
}
