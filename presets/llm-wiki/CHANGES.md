# llm-wiki preset — changes

Why each shipped file changed, newest first. `alkahest preset update` prints the entries newer
than the version an installed copy came from. One `## <version>` per release that touched the
preset; each bullet names its file.

## 0.1.130
- `skills/wiki-lint.md` marks the option it would pick in a question, with the reason
  (`(recommended: two other pages also say 30)`), so the user can judge without reopening the
  pages. One option at most, and none when nothing on the map favours one. An unanswered
  question still waits; the recommendation is never acted on by itself.

## 0.1.128
- `preset.json` has a second hand-off sentence, `handoffIn`, for when the project is already
  known: it names the project instead of asking which brain. `alkahest preset install --slug`
  prints it once the note map is in place, and the web's preset dialog uses it when a brain is
  chosen there. No skill file changed.

## 0.1.127
- `skills/wiki.md` starts a wiki inside the conversation. The MCP server can now create a brain
  (`create_brain`), and a workspace with it for an account that has none (`new_workspace`), so
  the new "Starting a new wiki" section says what to ask and in which order: which brain (one,
  several, none), the brain's name, the workspace's name when `create_brain` answers
  `no_workspace`, then the note map, the Conventions page and the first source. Nothing is
  created that the user has not agreed to, and the names are theirs. "Where the wiki lives"
  points there when there is no brain; a wiki kept in an ordinary project works as before.
- The hand-off sentence (`preset.json`) asks for the same: which brain, or create one together.

## 0.1.126
- `skills/wiki.md` finds the wiki's project itself. A project now has a kind, and a **brain**
  (`kind: "knowledge"` in `list_projects`) is the one that holds notes about a person or a team
  rather than a product. The new "Where the wiki lives" section says how to pick it (one brain,
  several, none), that a brain is read and written whichever product is being worked on, and
  that it holds notes only — a decision for a person is a question on a note. "Getting this
  read" no longer needs a slug when there is a brain. An account without a brain works as
  before: name the project.
- `skills/wiki-capture.md` picks the brain before the note map when there is more than one brain.

## 0.1.125
- `skills/wiki-lint.md` asks the user what only a person can decide, as question threads on
  the pages, instead of only listing it under "Proposed" in the report — where a decision
  waited until someone opened the report, and a scheduled lint had nobody to ask. It now has a
  test for fix-or-ask (fix when the pages on the map decide the outcome; ask when it would be
  guessing, or deleting on a guess), asks with `comment_note` `question: true` on the page
  (quoting the passage, one decision per question, lettered options), reads the answers at the
  start of the next run and closes each thread once it has acted, and keeps at most five of its
  questions open so a large wiki does not flood "Needs you". "Leave it" answers are written
  under `## Lint decisions` in `wiki/overviews/Conventions` so the same finding is not asked
  again. The report gains "Questions asked" and "Still open"; the delete policy and the
  `raw/` rule are unchanged.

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
