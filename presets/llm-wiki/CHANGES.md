# llm-wiki preset — changes

Why each shipped file changed, newest first. `alkahest preset update` prints the entries newer
than the version an installed copy came from. One `## <version>` per release that touched the
preset; each bullet names its file.

## 0.1.118
- `skills/wiki-answer.md` is new: one pass over a chat tool's incoming questions (Slack and the
  like) that drafts a reply to each from the wiki's past answers, files the draft under
  `outputs/answers` for a person to send, and writes what was finally sent back into
  `wiki/answers`. Add it to an account that already has the preset with `alkahest preset install llm-wiki`.
- `skills/wiki.md` names the new sibling and its two folders (`wiki/answers`, `outputs/answers`).

## 0.1.88
- First release of the preset.
