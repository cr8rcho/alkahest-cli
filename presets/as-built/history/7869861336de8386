<!-- alkahest as-built preset — installed by `alkahest preset install as-built`. Owned by this repo: edit freely; `alkahest preset update` merges later preset changes into your edits. -->
## Documentation — as-built docs + ADR

This repo keeps **as-built documentation** under `docs/` (four layers: system / components /
features / modules — see docs/README.md) and **ADRs** under `docs/decisions/`. The writing
instructions live in the account skills `alkahest/as-built-docs` and `alkahest/adr` — read them via the
alkahest MCP `skills` tool before writing docs.

1. **After finishing any code change, update the affected docs in the same session.**
   The layer mapping and the update checklist are in the `alkahest/as-built-docs` skill. Write an
   ADR only for decisions whose "why" a code diff cannot reconstruct (criteria and the
   template are in the `alkahest/adr` skill).
2. **First documentation pass (repo has no docs yet)?** Follow the bootstrap protocol in
   the `alkahest/as-built-docs` skill: one system map + 2–3 core modules + ADR-001 (architecture
   snapshot) — small first, then mirror and hand the user the note-map link. Grow the rest
   incrementally with later work.
3. **After changing `docs/`, mirror it to the hosted note maps** by running
   `node scripts/sync-docs-maps.mjs` (background recommended — one POST per document).
   The script stages the docs (title from the first H1, H1 line stripped, intra-set
   relative links → `[[wikilinks]]`, the original repo path injected as `source_path:`
   frontmatter) and uploads with `alkahest notes import --map <adr|as-built>`. The import
   is idempotent by source_path first, title second — re-runs and retitles update notes in
   place. The script is the preset's engine — don't edit it (`alkahest preset update` replaces
   it). This repo's settings (project, extra files, title rules, which folders go to which map)
   live in `scripts/sync-docs-maps.config.mjs`, which updates never touch.
4. **Signing in is yours to run, not the user's.** When you start docs work, run
   `alkahest status`; if it says you are not signed in, run `alkahest login` right then, while
   the user is still around. The sync also signs in by itself when it needs to (the browser
   opens and it waits). Either way, don't ask the user to run a command: tell them a browser tab
   is asking them to approve this machine and to check the code it shows. If the sync exits 2,
   run `alkahest login` yourself (a rerun resumes the same request), wait for the approval,
   then rerun the sync.
5. **Deleted a document? Its note stays until you prune.** Once the deletion is merged to the
   main branch, run `node scripts/sync-docs-maps.mjs --prune`: the notes of deleted documents go to
   the project Trash (restorable for 30 days). Notes the sync lists as "to check by hand" are never
   trashed automatically: find out why each one is there, show the user the ones you would remove
   and why, and trash only what they approve (steps in the `alkahest/as-built-docs` skill).
<!-- /alkahest as-built preset -->
