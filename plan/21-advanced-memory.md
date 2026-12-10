# Phase 21: Advanced memory, stage 1

Advanced memory adds a notebook to an adventure. The notebook holds topics, such
as `Gwen` or `Cursed sword`. Each topic holds entries, and each entry is one
memory that the AI keeps current. Every change to an entry is a new row in an
append-only log. The log is tagged with story coordinates, so the notebook can be
read as it was at any turn and on any branch.

The basic memory bank stays as it is and keeps running. Advanced memory is an
optional addition on top of it.

Each section splits its choices into two lists. **Decided** holds the choices
from the design conversation on 2026-12-10. **Proposed** holds the choices this
plan makes. You approved the plan on 2026-12-10, with the answers recorded under
"Decided."

## What stage 1 includes

### Decided

- The feature is called "Advanced memory."
- Basic memory always runs, exactly as today. Advanced memory is an optional
  per-adventure toggle. When it is on, both run, and the context gets both the
  retrieved basic memories and the retrieved notebook entries.
- Existing adventures start with Advanced memory off.
- Only the player creates topics. The AI adds entries to existing topics and
  updates entries. The AI never deletes. The player can do all of these.
- Every adventure with Advanced memory has a built-in `Misc` topic. It holds
  facts worth keeping that belong to no named topic. It is always in the prompt.
- Caps: 12 player topics per adventure, plus `Misc`. 50 live entries per topic.
- Every entry change is a new row. No row is overwritten.
- Deleting a topic writes a tombstone. Going back to a point before the deletion
  shows the topic again.
- When the player turns Advanced memory on, it catches up from where it last
  stopped. For an old adventure, that means reading the story it already has.
- The Notebook panel shows each entry's current text. Clicking an entry shows
  its version history. The history stays hidden until then.
- A small notice in the story feed reports when a pass changed the notebook.

### Not in stage 1

- The AI suggesting new topics (stage 2).
- The AI creating topics on its own (stage 3).
- AI deletes.

## Order of work

| PR | Contents | Estimated size | Server change |
|---|---|---|---|
| 1 | Tables, the notebook pass, the parser, retrieval, and endpoints | about 550 lines, with tests | 4 new tables, 3 new columns |
| 2 | Undo, retry, branches, the toggle, catch-up, topic build, and export | about 250 lines, with tests | none beyond PR 1 |
| 3 | Notebook panel, toggle, feed notice, and Insights | about 450 lines | none beyond PR 1 |

Every PR changes more than 50 lines. Each PR starts from `main` and passes the
backend tests. PR 3 also gets a browser check at a computer width and a phone
width. Nothing in PR 1 or 2 runs until an adventure has Advanced memory on, and
only PR 3 lets a player turn it on. So PRs 1 and 2 can merge with no visible
change.

## How the current code works

This plan reuses these pieces instead of writing parallel versions:

- **The post-turn pass.** `memorybank.run_post_turn` runs after each turn as a
  background task. `_create_due_memories` writes one memory per
  `MEMORY_INTERVAL` (6) actions, once the story reaches `MEMORY_START` (12)
  actions.
- **Cursors.** `context/cursors.py` stores how far each pass has read, as a
  `(branch_id, depth)` anchor on the adventure row. `Cursor.depth()` caps the
  anchor at the fork point on another branch. So a pass that switches branches
  re-reads only the new branch's own turns.
- **Story coordinates.** A `Memory` or `Summary` row is tagged with `branch_id`
  and `depth`. `lineage.path_of(db, adventure).clause(Model)` selects the rows on
  the path being played.
- **Withdrawal.** `memorybank.forget_node` runs before a node is deleted. Delete,
  undo, retry, and take switching all call it. It deletes the rows tagged to that
  node and rewinds the cursors. `summaries.forget_node` hooks into it, and the
  notebook hooks in the same way.
- **Retrieval.** `retrieve_memories` embeds the recent story, ranks the bank by
  cosine similarity, and returns `{"used": [...], "error": ...}`.
  `context/builder.py` renders that dict as the Memories section. Insights shows
  the same dict.
- **Keys.** `summary_provider` and `embedding_provider` read only the player's
  own key. Demo-key guests never run any memory work. Advanced memory inherits
  this, so the weak demo models never run the notebook prompt.

## PR 1: Tables, the notebook pass, retrieval, and endpoints

### Tables (proposed)

Four new tables. `create_all` makes them, and migrations add the indexes.

**`notebook_topics`**: one row per topic.

| Column | Type | Notes |
|---|---|---|
| `id` | int | |
| `adventure_id` | FK, cascade | |
| `name` | varchar(80) | Shown in the panel and in the prompt. |
| `keys` | varchar(400) | Optional comma-separated aliases, such as `ranger, the archer`. Used to decide whether a block mentions the topic. |
| `is_misc` | bool | True on the built-in `Misc` topic. That topic cannot be renamed or deleted, and it does not count toward the 12-topic cap. |
| `created_at` | timestamp | |

A topic belongs to the whole adventure, the same as a story card. It has no
creation coordinate. Its entries and its tombstones do.

**`notebook_topic_tombstones`**: one row per topic deletion.

| Column | Type | Notes |
|---|---|---|
| `id` | int | |
| `adventure_id` | FK, cascade | |
| `topic_id` | FK, cascade | |
| `branch_id` | FK, cascade | The head when the player deleted the topic. |
| `depth` | int | |

A topic is hidden at a point when a tombstone for it sits on the path at or
before that point. A deletion on one branch does not hide the topic on a sibling
branch. Undoing past the deletion removes the tombstone through `forget_node`,
the same as any player row tagged to a removed node.

**`notebook_entries`**: one row per entry. This row gives an entry a stable id
across its versions.

| Column | Type | Notes |
|---|---|---|
| `id` | int | |
| `topic_id` | FK, cascade | |
| `adventure_id` | FK, cascade | Repeated so reads filter on one column. |
| `pinned` | bool | Set by the player. The AI does not change a pinned entry, and retrieval always includes it. |

**`notebook_versions`**: the append-only log.

| Column | Type | Notes |
|---|---|---|
| `id` | int | |
| `adventure_id` | FK, cascade | |
| `entry_id` | FK, cascade | |
| `text` | text | The entry's full text at this version. Empty on a tombstone. |
| `deleted` | bool | A tombstone. Only the player writes one in stage 1. |
| `author` | varchar(10) | `ai` or `player`. |
| `branch_id` | FK, cascade | The story coordinate, as on `Memory`. |
| `depth` | int | |
| `source_start` | int, nullable | The first depth the pass read for this version. NULL on a player version. `forget_node` uses it to rewind the cursor. |
| `embedding_blob` | binary, deferred | Packed float32, as on `Memory`. |
| `embedded` | bool | |
| `created_at` | timestamp | |

Indexes: `(adventure_id, branch_id, depth)` on `notebook_versions` and on
`notebook_topic_tombstones`, the same as `summaries`.

**Reading the notebook at a point.** For each entry, take the newest version on
the path at or before the current depth. Ties break on `id`. Hide the entry if
that version is a tombstone, or if its topic is hidden. This is the rule
`summaries.newest` uses, applied per entry. The rows are small, so one query
selects `(id, entry_id, depth, deleted)` on the path and Python keeps the newest
per entry.

**A player edit** writes a version with `author='player'`, tagged to the head,
which matches `summaries._coordinate`. If the newest version already sits at the
head coordinate and was written by the player, the edit rewrites it. This avoids
one version per keystroke, the same as `summaries.set_text`.

### Adventure columns (proposed)

- `advanced_memory` bool, default false. Migration 84.
- `notebook_cursor_branch_id` and `notebook_cursor_depth`, with
  `cursors.NOTEBOOK = Cursor("notebook")`. Migrations 85 and 86.

`NOTEBOOK` stays out of `cursors.ALL`. `rewind_all` rewinds the memory and
summary cursors together because the summary folds in memories. The notebook
does not feed the summary, so it rewinds only through its own `forget_node`.

The basic memory bank and the story summary do not change. The summary keeps
reading basic memories.

### The notebook pass (proposed)

New module `app/notebook.py`. It owns the rows, the parser, and the AI call, in
the way `summaries.py` and `memorybank.py` split the summary work.
`run_post_turn` calls `notebook.update_due(adventure, settings, db)` after
`_create_due_memories` when `adventure.advanced_memory` and
`adventure.auto_summarize` are both on.

**When it runs.** It uses the same rule as the memory pass: a block of
`MEMORY_INTERVAL` actions past the notebook cursor, with `SETTLE_SLACK` actions
beyond it, once the story has `MEMORY_START` actions. A normal turn processes at
most one block.

**Which topics go in the prompt.** `Misc`, plus each topic the block mentions. A
topic counts as mentioned when its name or one of its keys appears in the
block's text. The check uses the rule `match_cards` applies to story cards:
case-insensitive and partial-word. `match_cards` takes `StoryCard` objects, so
the shared check moves into a small helper that both call.

`Misc` is always in the prompt, so every due block makes one call. With Advanced
memory on, the summary model makes two calls per six actions instead of one.

**Which entries go in the prompt.** A topic can hold 50 entries, and 50 entries
of up to 50 words is too much to send for every topic. Each topic in the prompt
shows at most `PROMPT_ENTRIES_PER_TOPIC` (15) entries. These are pinned entries
first, then the entries most similar to the block. The block is embedded once for
this ranking. Without an embedding model, the 15 most recently changed entries
are sent instead. The model can update only the entries it was shown.

**The prompt.** The system prompt follows `MEMORY_SYSTEM_PROMPT`: third person,
named characters, and the reason for each rule. It also says that `Misc` is for
facts a later scene could turn on that belong to no other topic. The user message
holds the cast brief (`cast_brief`), the block excerpt
(`MEMORY_EXCERPT_TOKENS`), and the topics with their entries, each entry with a
short label:

```
Topic: Gwen
  [E1] Gwen distrusts the player. (pinned)
  [E2] Gwen carries a silver bow.
Topic: Misc
  [E3] The northern pass is closed by snow.
```

The model answers with one line per change, or `NONE`:

```
UPDATE E2: Gwen lost her silver bow in the river.
ADD Gwen: Gwen owes the Iron Guild money.
ADD Misc: The ferry to Varn runs only at dawn.
```

This line format is easier for a model to produce than JSON, and one bad line
does not invalidate the others.

**Parser and checks.** `notebook.parse_ops(text, labels, topic_names)` returns
the valid operations. It drops a line when any of these hold:

- The label or topic was not in the prompt.
- The entry is pinned.
- The text is empty, or longer than `MEMORY_MAX_WORDS` (50) words.
- An `UPDATE` repeats the current text.
- An `ADD` targets a topic that already has 50 live entries.

At most `MAX_NOTEBOOK_OPS` (6) operations apply per block. If nothing valid
remains, the pass still moves the cursor. A failed provider call leaves the
cursor where it was, so the next turn retries the block, the same as the memory
pass.

**Writing.** Each valid operation appends one version tagged to the block's last
node, with `source_start` set to the block's first depth. `ADD` also creates the
`notebook_entries` row. The cursor moves to the block's last node in the same
commit.

**The `Misc` topic** is created the first time Advanced memory is turned on for
an adventure, by a helper that returns the existing one if it is there.

### Embedding (proposed)

`notebook.embed_pending` mirrors `_embed_pending`. It embeds versions where
`embedded` is false and `deleted` is false, in batches of `MAX_EMBED_BATCH`.
`run_post_turn` calls it when `advanced_memory` and `memory_bank_enabled` are on
and an embedding model is set. Only new versions need a vector.

### Retrieval (proposed)

`notebook.retrieve(adventure, settings, update_stats, exclude_action_id)` returns
the same dict shape as `retrieve_memories`, with a `topic` field on each item. It
returns None when `advanced_memory` or `memory_bank_enabled` is off. `turns.py`
and `insights.py` call it beside `retrieve_memories`, and both results go into
`build_context`.

1. Read the current version of every visible entry on the path, as described in
   "Reading the notebook at a point." Only current versions are candidates.
2. Reuse the query vector `retrieve_memories` already computed for this turn,
   rather than embedding the same text twice.
3. Rank by cosine similarity. Pinned entries are always included and count
   toward the limit.
4. Fetch the text for the chosen versions only.

The limit is `memory_top_k`, applied separately. So a turn gets up to
`memory_top_k` basic memories and up to `memory_top_k` notebook entries. This adds
no new setting.

`builder.py` renders the result as its own section, grouped by topic, beside
the Memories section:

```
Notebook:
- Gwen: Gwen trusts the player after the bridge fight. Gwen owes the Iron Guild money.
- Misc: The ferry to Varn runs only at dawn.
```

It is budgeted the same way `used_memories` is.

**Eviction.** Stage 1 has none. The topic and entry caps bound the notebook.

### Endpoints (proposed)

In a new `routers/adventures/notebook.py`, with the same ownership checks as
`memories.py`:

- `GET /adventures/{id}/notebook`: visible topics with each entry's current
  version, a `history_count` per entry, the cursor depth, and the head depth. It
  also returns `recent_changes`: AI versions on the path, grouped by depth, for
  the most recent 20 depths that have changes. The feed notice uses this list.
- `GET /adventures/{id}/notebook/entries/{entry_id}/history`: every version on
  the path, oldest first. The panel loads this only when an entry is clicked.
- `POST /adventures/{id}/notebook/topics`, plus `PATCH` for a rename or new keys.
  `POST` refuses a 13th visible player topic.
- `DELETE /adventures/{id}/notebook/topics/{topic_id}`: writes a topic tombstone
  at the head. Refused for `Misc`.
- `POST /adventures/{id}/notebook/topics/{topic_id}/entries`: the player adds an
  entry. Refused at 50 live entries.
- `PATCH /adventures/{id}/notebook/entries/{entry_id}`: the player edits the text
  or sets `pinned`.
- `DELETE /adventures/{id}/notebook/entries/{entry_id}`: writes an entry tombstone
  version at the head.

The topic build endpoint comes in PR 2.

### Tests (PR 1)

- The parser: valid lines, unknown labels, pinned entries, over-long text, a full
  topic, the op cap, and `NONE`.
- Reading at a point: three versions of one entry at depths 6, 18, and 24, read at
  depths 10, 20, and 30. An entry tombstone hides the entry from its depth onward.
  A topic tombstone hides the topic from its depth onward and not before.
- The pass with a fake provider: a due block always calls the model with `Misc`
  in the prompt, includes a mentioned topic, and leaves out an unmentioned one.
  Versions land at the block's last node. A provider error leaves the cursor in
  place.
- Retrieval: only current versions are ranked, pinned entries always appear, and
  the result is None when Advanced memory is off.

## PR 2: Undo, branches, the toggle, catch-up, and export

### Undo, retry, and take switching (proposed)

`memorybank.forget_node` calls `notebook.forget_node(db, adventure, action)`, the
same as `summaries.forget_node`. It deletes the versions and topic tombstones
tagged to the node and rewinds `cursors.NOTEBOOK` to `min(source_start) - 1`. It
runs whether Advanced memory is on or off. Otherwise, turning Advanced memory
back on would bring in versions from a take the player threw away.

Player versions and topic tombstones have no `source_start`. One tagged to a
deleted node is removed with the node, and the cursor does not move. This matches
how a typed summary version is withdrawn.

If an `ADD` version is withdrawn and its entry has no other versions, the entry
row is deleted too.

The opening-node exception in `memorybank.forget_node` does not apply. No
notebook rows predate coordinates.

### Branches (proposed)

- Branch deletion in `branches.py` clears each cursor whose anchor sits on the
  deleted branch. That loop walks `cursors.ALL`, which leaves out `NOTEBOOK`, so
  the loop gets `NOTEBOOK` added explicitly. Rows on that branch go through the
  foreign-key cascade.
- A fork needs no code. Its rows are read through the lineage clause, and
  `Cursor.depth()` caps the notebook cursor at the fork. So the pass covers the
  new branch's own turns from the fork onward.

### Turning Advanced memory on, and catching up (proposed)

The adventure `PATCH` accepts `advanced_memory`. Turning it on creates `Misc` if
needed and schedules `schedule_post_turn`. The post-turn pass then catches up
from the notebook cursor. Turning it off stops the pass and leaves every row and
the cursor where they are. Turning it on again catches up only the gap.

**Catch-up limit.** A turn normally processes one block. When the gap past the
cursor is larger than one block, the pass works in larger chunks: at most
`MAX_DIGEST_CHUNKS` (30) calls per catch-up run, with the chunk size set the way
`_story_digest` sets it. Each chunk's versions are tagged to that chunk's last
node, and the cursor moves after each chunk. So the history has real
intermediate points, and a failure part way through resumes where it stopped. A
gap that needs more than 30 chunks uses larger chunks, not more calls.

**Catching up does not block play.** Retrieval uses whatever the notebook has so
far. The notebook `GET` returns the cursor depth and the head depth, and the
panel shows "Catching up: turn 22 of 70" until they meet.

### Building a new topic from the story (proposed)

The notebook cursor moves forward whether or not any player topics exist. So a
topic added at turn 80 would otherwise start empty.

The topic form has a "Build from the story so far" checkbox, checked by default.
When it is checked, `POST .../topics/{id}/build` reads the story from the start
to the notebook cursor in chunks, with the same 30-call cap. It writes versions
for that topic only. The versions are tagged to each chunk's last node.

- It runs only on a topic with no entries yet. It writes no rows behind an entry
  that already has history.
- It does not move the shared cursor.
- It covers the path being played. If the player later switches to another
  branch, its shared turns are already covered. Its own turns past the fork are
  not, and the panel offers "Build" again there.
- It runs as a background task with its own session, the same as the post-turn
  pass.

### Export and import (proposed)

`bundle.py` exports `advancedMemory`, `notebookCursor`, and the four tables. Rows
use the local branch ids that memories use. Vectors are not exported, and import
leaves `embedded` false, so the next pass embeds them again. A file without these
keys imports with Advanced memory off and an empty notebook.

### Tests (PR 2)

- Withdrawal: retrying a turn deletes its versions and tombstones and rewinds the
  cursor. This holds while Advanced memory is off too.
- A fork reads the parent's rows up to the fork point and none after it.
- Toggle: play 40 turns with Advanced memory off, turn it on, and check that the
  notebook catches up within 30 calls and basic memories are unchanged. Turn it
  off, play on, turn it on, and check that only the gap is read.
- Building a topic: versions appear at chunk ends, and the shared cursor does not
  move.
- An export and import round trip keeps topics, tombstones, entries, versions,
  and the toggle.

## PR 3: Frontend

### Toggle (proposed)

`MemoryPanel.jsx` gets an "Advanced memory" checkbox under the existing memory
bank checkbox. When it is on, a Notebook section appears below the memory list.
On demo-key adventures the checkbox is disabled with the existing "needs your own
key" note.

### Notebook panel (proposed)

New `panels/NotebookPanel.jsx`:

- A "+ Topic" button that opens a small form with a name, optional keys, and the
  "Build from the story so far" checkbox. The button shows the count, such as
  "3 of 12."
- One block per topic with the topic name, an entry count, and edit and delete
  actions. `Misc` shows no edit or delete action.
- One row per entry with the current text and up to three tags:
  - "In play this turn" when the last turn retrieved the entry. The source is
    the retrieval result the turn stores for Insights. PR 3 checks whether the
    turn response already carries it or needs one more field.
  - "Updated turn N" or "New turn N".
  - "Pinned" on a pinned entry.
- Clicking an entry expands its history, loaded on demand. Old versions are struck
  through. Each version shows its turn and author.
- The entry text is editable in place, with the same debounced save the summary
  field uses.
- A "Catching up: turn N of M" line appears while the cursor is behind the head.

The panel reads the notebook at the current head, so going back a turn or
switching branches shows the notebook as it was there. No extra code is needed
for that.

### Feed notice (proposed)

Under the turn whose depth matches a group in `recent_changes`, show one line:
"Notebook updated: Gwen (1 changed, 1 added) · view." The link opens the panel on
that topic. Turns with no changes show nothing.

### Insights (proposed)

`InsightsPanel.jsx` adds a Notebook block beside the memory block. It lists each
retrieved entry with its topic and similarity score.
