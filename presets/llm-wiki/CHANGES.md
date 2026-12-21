# llm-wiki preset — changes

Why each shipped file changed, newest first. `alkahest preset update` prints the entries newer
than the version an installed copy came from. One `## <version>` per release that touched the
preset; each bullet names its file.

## 0.1.123
- `skills/wiki-lint.md` reads the map once with `notes edges: true` and finds orphans from that
  listing, calling `get_note` only for the candidates (to count backlinks from other maps). It
  used to call `get_note` on every page, which on a few-hundred-page wiki was hundreds of calls a
  run, each reading the whole wiki.

## 0.1.118
- `skills/wiki-answer.md` is new: one pass over a chat tool's incoming questions (Slack and the
  like) that drafts a reply to each from the wiki's past answers, files the draft under
  `outputs/answers` for a person to send, and writes what was finally sent back into
  `wiki/answers`. Add it to an account that already has the preset with `alkahest preset install llm-wiki`.
- `skills/wiki.md` names the new sibling and its two folders (`wiki/answers`, `outputs/answers`).

## 0.1.88
- First release of the preset.
