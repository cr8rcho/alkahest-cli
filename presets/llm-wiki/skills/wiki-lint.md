# alkahest/wiki-lint — keep the wiki healthy

A periodic health check of the wiki: find what has drifted, fix what is mechanical, **ask
the user what only a person can decide**, and leave a report the next lint can read. Read
`alkahest/wiki` first for the layout and the tools.

## When to run

Run a lint when the user asks ("lint the wiki", "위키 정리해줘", "health check"), and
**offer one yourself** when either is true:
- roughly ten sources have been ingested since the last lint, or
- the newest note under `outputs/lint` is older than two weeks (or there is none).

(A real schedule — a weekly agent routine — is the user's choice; this skill only makes
the agent raise its hand.)

## Start with the Trash

`notes` hides trashed pages, but the last lint may have sent pages there that the user
has not reviewed. Before doing anything new, read the previous `outputs/lint` report's
"Sent to the Trash" section: anything still inside its 30-day window is a pending
decision — mention it, don't pile more on top without asking.

## Then the answers

Earlier runs asked questions on pages (see "Ask" below). `note_comments` with `open: true`
lists every unresolved thread in the project in one call; lint's own are the ones with
`kind: "question"` whose body starts with `Wiki lint`. For each:

- **Answered** (the newest reply is not your own) → do what the answer says, then
  `reply_note_comment` (`parent`: the thread id) with one line on what you did, then
  `resolve_note_comment` (`id`: the thread id). If the answer sends the page to the Trash,
  reply and resolve first — a trashed page's threads take no replies. An answer you cannot
  act on (unclear, or it asks something back) gets one reply and stays open.
- **The answer is "leave it"** → nothing changes on the page, so the same finding would
  come back next run. Write one line under `## Lint decisions` in `wiki/overviews/Conventions`
  ("`[[X]]` stays a stub — placeholder, decided 2026-12-26"), then reply and resolve. Read
  that section at the start of every run: what is listed there is decided, not a finding.
- **No answer** → leave it. Do not ask again and do not act on a guess; count it in the
  report.
- **No longer a question** — the pages changed and the finding is gone (`anchor_found: false`
  is the hint: the quoted passage was edited away) → reply with one line saying why, then
  resolve.

Keep this listing for the rest of the run: it is also how you avoid asking twice.

## Checks

Read the map with `notes` and `edges: true` (excerpts; `full_bodies` only when the wiki is
small) — one listing, paged with `next_cursor`, gives every page and the `[[…]]` connections
between them. Work from that listing; open a page with `get_note` only when a check needs its
whole body or its backlinks from other maps, not one call per page. Then:

| Check | What to look for | Mechanical fix |
|---|---|---|
| **Orphans** | pages that appear in no edge of the listing; `get_note` only those candidates — its backlinks also count links from other maps, so a candidate with any is not an orphan | connect: add a `## Related` reference from the closest hub page, or into the orphan |
| **Duplicates** | two pages on one topic (`notes q=` around suspicious titles) | merge into the better page, then trash the other — when they agree; two pages that disagree are a question |
| **Empty / stub pages** | title only, or a body under a couple of lines with no references | fill from the source pages, or trash |
| **Contradictions** | pages that disagree; a source page newer than the claim it contradicts | **write the difference into the page**, prefer the newer claim — never delete the older claim |
| **Stale claims** | dated statements superseded by later sources | same as above; add "as of <date>" |
| **Missing pages** | an entity or concept referenced as `[[…]]` from several pages but with no page of its own (unresolved references stay literal — they are the tell) | create only when the sources on the map already support a page; otherwise a question |
| **Missing cross-references** | pages that obviously belong together but don't cite each other | add the references |
| **Data gaps** | questions the wiki cannot answer that a web search or a new source could | list as follow-up research in the report |

## Fix or ask

**Fix it when the pages already on the map decide the outcome. Ask when you would be
guessing — or deleting on a guess.**

Connecting an orphan, adding a cross-reference, filling a stub from its sources, merging two
pages that say the same thing: the map decides, so do it. A person decides these:

- a **contradiction "prefer the newer claim" does not settle** — no dates, the same date, or
  the newer source is the weaker one. Still write both claims into the page; the question is
  which one the wiki presents as current.
- a **merge where the two pages disagree** — merging would pick a side.
- **retiring a page someone else created** (a shared wiki).
- a **missing page the sources do not support yet** — write it thin, wait for a source, or
  drop the references?
- a **deletion you are not sure of** — a stub that may be someone's placeholder, a page that
  looks superseded but is still cited.

A data gap is not a question (it is follow-up research), and neither is anything listed under
`## Lint decisions`.

## Ask — a question thread on the page

A finding that only sits in the report waits until someone opens the report, and a scheduled
lint has nobody in the chat to ask. A question thread reaches the user where they already
look: "Needs you" on the home page, the bell, a push notification. Ask with `comment_note`:

- **`note`** — the page the finding is about. For a finding between two pages, the one you
  would change; name the other by its title in the body.
- **`question: true`** — an open decision, not a remark.
- **`quote`** — the sentence the finding is about, when there is one, copied as it reads on
  the page. It must sit inside one paragraph or list item: a quote that crosses two is
  refused, and so is one that is not in the note. If it is refused, shorten it, or leave
  `quote` out to ask about the whole note.
- **`body`** — starts with `Wiki lint <YYYY-MM-DD>` (that is how a later run finds its own
  questions). Then what you found, in a sentence or two, and **one decision** with its
  options lettered, each saying what lint will then do — so that "B" is a complete answer:

  ```
  Wiki lint 2026-12-26 — this page says the trial lasts 14 days; "Pricing" says 30. Neither
  is dated. Which is current?
  A. 14 days — I mark the 30 in "Pricing" as superseded
  B. 30 days (recommended: two other pages also say 30) — I mark the 14 here as superseded
  C. Both, for different plans — tell me which and I write that in
  ```

  **Mark the option you would pick** with `(recommended: <why>)`, in the language of the
  question. Mark one at most, with a reason taken from the pages. When nothing on the map
  favours one, mark none and say so in the question. A recommendation is not an answer: with
  no reply, nothing happens.
- **`mention`** — leave it out: the question then goes to the page's author and to the
  person whose agent is asking. Name someone only when the decision is theirs (the
  Conventions page says so, or the user did).

The call returns `url` and `comment.id`; `<url>?comment=<comment.id>` opens the page on that
thread — that is the link for the report.

**No page to ask on** (a missing page, a question about a whole folder) → ask on this run's
report note: write the report first, then quote the finding's line in it.

**One decision per question, and never the same one twice.** Before asking, look at the
page's threads in the listing from the start of the run. An open question on the same point —
lint's or anyone's — is left alone and named in the report.

**At most five questions a run, and no more than five of lint's open at once** — with three
still unanswered, this run asks two. Every question is a push notification and a card in
"Needs you": five is what a person clears in one sitting, and someone who gets twenty stops
reading them, the way a long Proposed list goes unread. Ask the ones whose answer unblocks
the most — a contradiction on a page many others cite before a stub nobody links to. The
rest go under Proposed, and a later run can ask them.

## Delete policy — three rules

Deleting is `update_note` with `delete: true` and a **`reason`**. It is a soft delete: the
page goes to the project Trash, restorable for 30 days from the web Trash view or with
`update_note restore: true`, and only then is purged. The activity journal shows every
deletion with its reason. That safety net is why lint may delete at all — and it is the
whole safety net, so:

1. **The reason says *why it should go*, in one line the user can judge without opening
   the page** — `duplicate of [[X]], content merged`, `empty stub, topic covered by [[Y]]`,
   `superseded by [[Z]] — lint 2026-09-19`. Never `cleanup`.
2. **`raw/` is never deleted or edited.** It is the source of truth the wiki is compiled
   from; a raw page's only lint outcome is "unlinked — no source page yet".
3. **Contradictions and stale claims are written, not deleted.** "We used to think X" is
   knowledge. Orphans are connected, not deleted.

On a shared wiki, a page created by someone else is **asked about, not trashed** — a
question on the page (it reaches its creator), or a line under Proposed when this run's
questions are used up. Trash it only after a yes, and let the reason name the decision
(`retired — Mina agreed, lint 2026-12-26`).

## The report

Write `outputs/lint/<YYYY-MM-DD> wiki lint` (`props.tags: ["lint"]`) with:

- **Fixed** — what you connected, merged, filled, annotated (page links), and what an
  answer decided ("per Mina's answer")
- **Sent to the Trash** — each page with its reason, and one line on how to restore
- **Questions asked** — this run's questions: the page, the decision in a few words, the
  thread link
- **Still open** — how many earlier lint questions are unanswered, with their links, and
  any open question from someone else that already covered a finding
- **Proposed** — what needs the user and was not asked this run: pages to create,
  contradictions to resolve, other people's pages that look retirable
- **Follow-up research** — the questions the wiki cannot answer yet
- **Counts** — pages / orphans / trashed / questions asked / still open, so the next lint
  sees the trend

Tell the user the report's link, the questions you asked — they are the items that most
need their eye — and how many earlier ones are still waiting.
