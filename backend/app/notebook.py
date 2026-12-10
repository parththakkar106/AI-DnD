"""Phase 21: Advanced memory, a notebook kept beside the memory bank.

The notebook holds topics, such as `Gwen` or `Cursed sword`, and each topic
holds entries. The player creates topics and may describe what belongs in
each. After each turn, the notebook pass shows the model one block of story with
every topic and its entries, and the model adds entries or updates them. The
model never deletes.

Every change to an entry is a new row in `notebook_versions`, tagged with the
coordinate of the node it came from, as a memory is. A read takes, for each
entry, the newest version on the path at or before the point being read. So the
notebook reads as it was at any turn and on any branch, and a fork needs no
code. A topic deletion is a tombstone row with a coordinate, for the same
reason.

This module owns the rows, the parser, and the AI call, in the way
`app/summaries.py` owns the summary rows. It reuses the memory bank's providers,
cadence constants, and cast brief from `app/memorybank.py`, so the notebook pass
and the memory pass read the story by one rule.
"""

import asyncio
import re

from sqlalchemy import delete, select
from sqlalchemy.orm import Session, object_session

from . import memorybank, models, summaries, tree, vectors
from .context import cursors, history, lineage, truncate_to_last_tokens
from .database import SessionLocal
from .providers import ProviderError

MISC_NAME = "Misc"
MAX_PLAYER_TOPICS = 12  # `Misc` does not count
MAX_ENTRIES_PER_TOPIC = 50  # live entries
# A topic can hold 50 entries, and sending all of them for every topic makes
# the prompt several thousand tokens long. The model can update only the
# entries it is shown.
PROMPT_ENTRIES_PER_TOPIC = 15
# The most changes one block applies. A block is six actions, and a reply with
# more changes than this is more likely restating the notebook than recording
# what happened. A catch-up chunk spans several blocks, and its caps scale
# with the number of blocks it covers.
MAX_NOTEBOOK_OPS = 6
# The most new entries one block adds. A live model added an entry for nearly
# every detail in a block, so the parser keeps only the first adds. Updates
# do not count, because an update replaces text instead of adding to it.
MAX_NOTEBOOK_ADDS = 3
# Longer than a basic memory, because an entry gains details over time and an
# update must keep the old ones that still matter.
NOTEBOOK_MAX_WORDS = 70
# An update must keep at least this share of the old entry's words. A live
# model used UPDATE to write a different fact over an old one, and the old
# fact was lost. Such a line is saved as a new entry instead.
MIN_UPDATE_OVERLAP = 0.35

# The rules follow `memorybank.MEMORY_SYSTEM_PROMPT`, including its framing
# rule, because an entry is retrieved on its own many turns later, as a memory
# is. Each rule states its reason, because a model told why follows a rule more
# consistently.
#
# The reply is one line per change rather than JSON. A model produces the line
# format more reliably, and `parse_ops` can drop one bad line and keep the rest.
NOTEBOOK_SYSTEM_PROMPT = (
    "You keep the notebook for an interactive-fiction story. The notebook has "
    "topics, and each topic holds short entries. Read the story excerpt and the "
    "current entries, then list the changes the excerpt makes.\n\n"
    "Answer with one line per change, in one of these two forms:\n"
    "UPDATE <label>: <the full new text of the entry>\n"
    "for example: UPDATE E2: <text>\n"
    "ADD <topic name>: <the text of a new entry>\n"
    "If the excerpt changes nothing, answer NONE.\n\n"
    "Record only facts a later scene is likely to depend on: a debt, a promise, "
    "a betrayal, an injury, who holds an item, a plan that changed. Skip "
    "atmosphere, passing details, and times or numbers that will not matter "
    "again, because every entry is sent back into later prompts.\n\n"
    "UPDATE an entry only when the excerpt makes part of it no longer true, or "
    "adds detail to the same fact. A different fact, even about the same "
    "character, is a new entry: use ADD. The new text replaces the old text "
    "completely, so keep every important event and detail from the old text "
    "that is still true. Remove a detail only when it is no longer true or no "
    "longer matters. Use only "
    "the labels and topic names shown, because no other entry or topic exists. "
    "A topic's description, when it has one, says what belongs in it. Do not "
    "update an entry marked (pinned), because the player fixed its text. Use "
    "the Misc topic only for an important fact that fits no other topic.\n\n"
    "Each entry is one or two plain sentences of at most "
    f"{NOTEBOOK_MAX_WORDS} words, because an entry that runs longer "
    "costs every later prompt that includes it.\n\n"
    "Write in the third person. The excerpt is written in the second person: "
    '"you" is the protagonist, who is named in the Cast. Refer to the '
    'protagonist by that name, never as "you". If the Cast gives no name for '
    'them, call them "the player". Name the other characters too rather than '
    'writing "he", "she" or "they" on their own, because each entry is read on '
    "its own, much later, with nothing around it to say who a pronoun meant.\n\n"
    "No preamble, no commentary."
)

# `UPDATE E2: text` or `ADD Gwen: text`. A model sometimes starts the line with a
# list marker or wraps the label in brackets, and neither changes the meaning.
_OP_LINE = re.compile(r"^[\s\-*•]*(UPDATE|ADD)\s+\[?([^:\]]+?)\]?\s*:\s*(.*)$", re.I)

# The label inside an UPDATE target. A live model wrote `UPDATE Nadia [E2]:`,
# copying the topic name from the prompt, so the parser searches the target
# for the label instead of requiring the target to be the label.
_LABEL = re.compile(r"\bE\d+\b", re.I)


# ------------------------------------------------------------------ reading

def _cap(adventure: models.Adventure, depth: int | None) -> int:
    """Returns the depth a read stops at: `depth`, or the head by default."""
    return adventure.head_depth if depth is None else depth


def path_versions(db: Session, adventure: models.Adventure, depth: int | None = None):
    """Returns every version on the path at or before `depth`, without text.

    Each row carries `id`, `entry_id`, `depth`, `deleted`, `author`,
    `embedded`, `topic_id`, and `pinned`. The rows are small, so one query
    selects them all and the callers reduce them in Python.
    """
    V, E = models.NotebookVersion, models.NotebookEntry
    return db.execute(
        select(V.id, V.entry_id, V.depth, V.deleted, V.author, V.embedded,
               E.topic_id, E.pinned)
        .join(E, E.id == V.entry_id)
        .where(
            V.adventure_id == adventure.id,
            lineage.path_of(db, adventure).clause(V),
            V.depth <= _cap(adventure, depth),
        )
    ).all()


def hidden_topics(db: Session, adventure: models.Adventure, depth: int | None = None) -> set[int]:
    """Returns the ids of topics with a tombstone on the path at or before `depth`."""
    T = models.NotebookTopicTombstone
    return set(db.execute(
        select(T.topic_id).where(
            T.adventure_id == adventure.id,
            lineage.path_of(db, adventure).clause(T),
            T.depth <= _cap(adventure, depth),
        )
    ).scalars())


def newest_per_entry(rows) -> dict:
    """Maps each entry id to its newest row: the deepest, then the highest id.

    This is the rule `summaries.newest` applies, per entry.
    """
    newest: dict = {}
    for row in rows:
        best = newest.get(row.entry_id)
        if best is None or (row.depth, row.id) > (best.depth, best.id):
            newest[row.entry_id] = row
    return newest


def current(db: Session, adventure: models.Adventure, depth: int | None = None) -> list:
    """Returns the current version row of every visible entry at `depth`.

    An entry is hidden when its newest version is a tombstone, or when its topic
    is hidden. The rows carry no text. Fetch it for the rows a caller keeps.
    """
    hidden = hidden_topics(db, adventure, depth)
    return [
        row for row in newest_per_entry(path_versions(db, adventure, depth)).values()
        if not row.deleted and row.topic_id not in hidden
    ]


def visible_topics(
    db: Session, adventure: models.Adventure, depth: int | None = None
) -> list[models.NotebookTopic]:
    """Returns the topics not hidden at `depth`, or at the head, oldest first."""
    hidden = hidden_topics(db, adventure, depth)
    rows = (
        db.query(models.NotebookTopic)
        .filter(models.NotebookTopic.adventure_id == adventure.id)
        .order_by(models.NotebookTopic.id)
        .all()
    )
    return [t for t in rows if t.id not in hidden]


def texts_of(db: Session, version_ids) -> dict[int, str]:
    """Maps each version id to its text."""
    ids = list(version_ids)
    if not ids:
        return {}
    V = models.NotebookVersion
    return dict(db.execute(select(V.id, V.text).where(V.id.in_(ids))).all())


# ------------------------------------------------------------------ writing

def misc_topic(db: Session, adventure: models.Adventure) -> models.NotebookTopic:
    """Returns the adventure's `Misc` topic, creating it if it is missing."""
    row = (
        db.query(models.NotebookTopic)
        .filter_by(adventure_id=adventure.id, is_misc=True)
        .first()
    )
    if row is None:
        row = models.NotebookTopic(adventure_id=adventure.id, name=MISC_NAME, is_misc=True)
        db.add(row)
        db.flush()
    return row


def player_version(
    db: Session,
    adventure: models.Adventure,
    entry: models.NotebookEntry,
    text: str,
    *,
    deleted: bool = False,
) -> models.NotebookVersion:
    """Records a player's change to an entry, at the head. The caller commits.

    The head is the coordinate `summaries._coordinate` gives a typed summary,
    for the same reason: it records the story the player read while typing.

    If the entry's newest version already sits at the head and the player wrote
    it, an edit rewrites that version. The panel saves on a debounce, and one
    version per request would fill the log with the prefixes of a sentence.
    A tombstone is always a new row.
    """
    branch_id, depth = summaries._coordinate(db, adventure, None)
    if not deleted:
        V = models.NotebookVersion
        newest = (
            db.query(V)
            .filter(V.entry_id == entry.id, lineage.path_of(db, adventure).clause(V),
                    V.depth <= depth)
            .order_by(V.depth.desc(), V.id.desc())
            .first()
        )
        if (newest is not None and newest.author == "player" and not newest.deleted
                and (newest.branch_id, newest.depth) == (branch_id, depth)):
            newest.text = text
            newest.embedding_blob = None  # The next pass embeds the new text.
            newest.embedded = False
            return newest
    row = models.NotebookVersion(
        adventure_id=adventure.id, entry_id=entry.id, text="" if deleted else text,
        deleted=deleted, author="player", branch_id=branch_id, depth=depth,
    )
    db.add(row)
    return row


def forget_node(db: Session, adventure: models.Adventure, action: models.Action) -> None:
    """Withdraws the notebook rows tagged to a node that is being removed.

    `memorybank.forget_node` calls this, so undo, retry, take switching, and the
    delete endpoint all reach it. It deletes the versions and topic tombstones
    at the node's coordinate, and any entry left with no version.

    An AI version records in `source_start` where its block began, so the
    notebook cursor rewinds to the node before that, and the next pass reads
    the block again. The cursor also rewinds to the node before the removed one
    if it sits at or past it, which covers a block that wrote no version.

    The deletes are bulk statements rather than `db.delete`. The models declare
    no relationship between an entry and its versions, so the session would not
    know to delete the versions before the entry. The caller commits.
    """
    if action.branch_id is None or action.depth is None:
        return  # A pre-tree row. No notebook row predates coordinates.
    V, E, T = models.NotebookVersion, models.NotebookEntry, models.NotebookTopicTombstone
    db.execute(delete(T).where(
        T.adventure_id == adventure.id, T.branch_id == action.branch_id,
        T.depth == action.depth,
    ))
    doomed = db.execute(select(V.id, V.entry_id, V.source_start).where(
        V.adventure_id == adventure.id, V.branch_id == action.branch_id,
        V.depth == action.depth,
    )).all()
    # Rewind past the node itself even when it carries no version. A block whose
    # reply was NONE writes no version, so without this an undo of that block's
    # last node leaves the cursor past the new tip, and the pass never reads the
    # turn that replaces it. `rewind_to` moves only backward, so a cursor short
    # of the node stays where it is.
    cursors.NOTEBOOK.rewind_to(adventure, action.branch_id, action.depth - 1)
    if not doomed:
        return
    db.execute(delete(V).where(V.id.in_([row.id for row in doomed])))
    entry_ids = {row.entry_id for row in doomed}
    kept = set(db.execute(select(V.entry_id).where(V.entry_id.in_(entry_ids))).scalars())
    if entry_ids - kept:
        db.execute(delete(E).where(E.id.in_(entry_ids - kept)))
    starts = [row.source_start for row in doomed if row.source_start is not None]
    if starts:
        cursors.NOTEBOOK.rewind_to(adventure, action.branch_id, min(starts) - 1)


# ------------------------------------------------------------------ parsing

def _words(text: str) -> int:
    return len(text.split())


_CONTENT_WORD = re.compile(r"[a-z0-9']{4,}")


def _kept_share(old: str, new: str) -> float:
    """Returns the share of the old text's content words that the new text keeps.

    Words shorter than four letters are skipped, so "the" and "and" do not make
    two different facts look alike.
    """
    before = set(_CONTENT_WORD.findall(old.lower()))
    if not before:
        return 1.0
    return len(before & set(_CONTENT_WORD.findall(new.lower()))) / len(before)


def parse_ops(
    text: str, labels: dict[str, dict], topic_names: dict[str, dict], blocks: int = 1
) -> list[dict]:
    """Returns the valid operations in a model reply, at most `MAX_NOTEBOOK_OPS` per block.

    `labels` maps each label shown in the prompt, such as `E2`, to a dict with
    `entry_id`, `text`, and `pinned`. `topic_names` maps each topic name shown,
    lowercased, to a dict with `topic_id` and `live`, the topic's count of live
    entries.

    A line is dropped when its label or topic was not shown, when it updates a
    pinned entry, when its text is empty or longer than `NOTEBOOK_MAX_WORDS`,
    when an update repeats the current text, when an add targets a full
    topic, or when the reply already holds `MAX_NOTEBOOK_ADDS` adds per
    block. A second update of one label is dropped too, because the model
    shows no reason to prefer either. `NONE`, and any other line, matches
    nothing.

    A live model wrote `UPDATE <topic>: ...` for a topic with no entries yet.
    That line has nothing to update, so it counts as an add to that topic.
    An update that keeps less than `MIN_UPDATE_OVERLAP` of the old entry's
    words is a different fact, so it counts as an add to the entry's topic
    and the old entry stays.

    Returns dicts of the form `{"op": "update", "entry_id", "text"}` or
    `{"op": "add", "topic_id", "text"}`.
    """
    ops: list[dict] = []
    updated: set[int] = set()
    added: dict[int, int] = {}
    max_ops, max_adds = MAX_NOTEBOOK_OPS * blocks, MAX_NOTEBOOK_ADDS * blocks
    for line in (text or "").splitlines():
        if len(ops) >= max_ops:
            break
        match = _OP_LINE.match(line)
        if match is None:
            continue
        verb, target, body = match.group(1).upper(), match.group(2).strip(), match.group(3).strip()
        if not body or _words(body) > NOTEBOOK_MAX_WORDS:
            continue
        if verb == "UPDATE" and not _LABEL.search(target):
            empty = topic_names.get(target.lower())
            if empty is not None and empty["live"] == 0:
                verb = "ADD"
        if verb == "UPDATE":
            label = _LABEL.search(target)
            entry = labels.get(label.group(0).upper()) if label else None
            if entry is None or entry["pinned"] or entry["entry_id"] in updated:
                continue
            if body == entry["text"].strip():
                continue
            if _kept_share(entry["text"], body) >= MIN_UPDATE_OVERLAP:
                updated.add(entry["entry_id"])
                ops.append({"op": "update", "entry_id": entry["entry_id"], "text": body})
                continue
            topic = next((t for t in topic_names.values()
                          if t["topic_id"] == entry["topic_id"]), None)
        else:
            topic = topic_names.get(target.lower())
        if topic is None:
            continue
        count = topic["live"] + added.get(topic["topic_id"], 0)
        if count >= MAX_ENTRIES_PER_TOPIC or sum(added.values()) >= max_adds:
            continue
        added[topic["topic_id"]] = added.get(topic["topic_id"], 0) + 1
        ops.append({"op": "add", "topic_id": topic["topic_id"], "text": body})
    return ops


# ------------------------------------------------------------------ the pass

async def _prompt_entries(
    db: Session, settings: models.Settings, rows: list, block_text: str, memo: dict
) -> list:
    """Returns at most `PROMPT_ENTRIES_PER_TOPIC` of one topic's current rows.

    Pinned entries come first. The rest are the entries most similar to the
    block, or the most recently changed when no embedding model is set or the
    embedding call fails. `memo` holds the block's vector across the topics of
    one pass, so the block is embedded at most once.
    """
    if len(rows) <= PROMPT_ENTRIES_PER_TOPIC:
        return rows
    pinned = [r for r in rows if r.pinned][:PROMPT_ENTRIES_PER_TOPIC]
    rest = sorted((r for r in rows if not r.pinned),
                  key=lambda r: (r.depth, r.id), reverse=True)
    room = PROMPT_ENTRIES_PER_TOPIC - len(pinned)
    embedded = [r.id for r in rest if r.embedded]
    if room > 0 and embedded and settings.embedding_model.strip():
        if "vector" not in memo:
            try:
                [memo["vector"]] = await memorybank.embedding_provider(settings).embed(
                    [block_text]
                )
            except ProviderError:
                memo["vector"] = None
        block_vec = memo["vector"]
        if block_vec is not None:
            V = models.NotebookVersion
            held = {
                version_id: vectors.unpack(blob)
                for version_id, blob in db.execute(
                    select(V.id, V.embedding_blob).where(V.id.in_(embedded))
                ).all()
                if blob
            }
            # `sorted` is stable, so an entry with no vector keeps its place in
            # the recency order, behind every entry that has one.
            rest.sort(key=lambda r: vectors.cosine(block_vec, held[r.id])
                      if r.id in held else -2.0, reverse=True)
    return pinned + rest[:max(room, 0)]


async def _read_block(
    db: Session,
    adventure: models.Adventure,
    settings: models.Settings,
    block: list[models.Action],
    only: models.NotebookTopic | None = None,
) -> bool:
    """Shows the model one stretch of story and adds the versions it lists.

    The model sees the notebook as it stands at the block's last node, which is
    where the new versions go. An update tagged there must be newer than the
    text it replaces, so the prompt never shows a version from deeper in the
    story. In a catch-up, each chunk sees the versions the chunks before it
    wrote.

    The prompt holds every visible topic, with `Misc` last. A topic is not
    matched by name, because a description such as "the heist plan" names a
    subject the story may never say. With `only` set, the prompt holds that one
    topic.

    Returns False when the call fails or the reply is empty, and True
    otherwise. The caller commits, and decides whether a cursor moves.
    """
    node = block[-1]
    depth = history.depth_of(node)
    raw = "\n\n".join(a.text for a in block)
    excerpt = truncate_to_last_tokens(raw, memorybank.MEMORY_EXCERPT_TOKENS)
    if only is not None:
        topics = [only]
    else:
        # `Misc` last, so the model reads the named topics before the catch-all.
        topics = [
            t for t in visible_topics(db, adventure, depth) if not t.is_misc
        ] + [misc_topic(db, adventure)]

    by_topic: dict[int, list] = {}
    for row in current(db, adventure, depth):
        by_topic.setdefault(row.topic_id, []).append(row)
    memo: dict = {}
    shown = {
        t.id: sorted(
            await _prompt_entries(db, settings, by_topic.get(t.id, []), excerpt, memo),
            key=lambda r: r.id,
        )
        for t in topics
    }
    texts = texts_of(db, (r.id for rows in shown.values() for r in rows))

    labels: dict[str, dict] = {}
    lines: list[str] = []
    for topic in topics:
        lines.append(f"Topic: {topic.name}")
        if topic.description:
            lines.append(f"  Holds: {topic.description}")
        if not shown[topic.id]:
            lines.append("  (no entries yet)")
        for row in shown[topic.id]:
            label = f"E{len(labels) + 1}"
            text = texts.get(row.id, "")
            labels[label] = {"entry_id": row.entry_id, "text": text, "pinned": row.pinned,
                             "topic_id": topic.id}
            lines.append(f"  [{label}] {text}" + (" (pinned)" if row.pinned else ""))
    topic_names = {
        t.name.strip().lower(): {"topic_id": t.id, "live": len(by_topic.get(t.id, []))}
        for t in topics
    }

    brief = memorybank.cast_brief(adventure, raw)
    prompt = (
        f"Story excerpt:\n\n{excerpt}\n\nNotebook:\n" + "\n".join(lines) + "\n\nChanges:"
    )
    try:
        reply = await memorybank.summary_provider(settings).complete(
            NOTEBOOK_SYSTEM_PROMPT, f"{brief}\n\n{prompt}" if brief else prompt
        )
    except ProviderError:
        return False
    if not (reply or "").strip():
        # An empty reply is treated as a failed call, as the memory pass treats
        # it. A model that read the block and found nothing answers NONE.
        return False

    blocks = -(-len(block) // memorybank.MEMORY_INTERVAL)  # ceiling division
    for op in parse_ops(reply, labels, topic_names, blocks):
        if op["op"] == "add":
            entry = models.NotebookEntry(topic_id=op["topic_id"], adventure_id=adventure.id)
            db.add(entry)
            db.flush()
            entry_id = entry.id
        else:
            entry_id = op["entry_id"]
        version = models.NotebookVersion(
            adventure_id=adventure.id, entry_id=entry_id, text=op["text"],
            author="ai", source_start=block[0].depth,
        )
        # Attach the version to the block's last node, as a memory is.
        tree.attach_memory(version, node)
        db.add(version)
    return True


def _chunks(actions: list[models.Action]) -> list[list[models.Action]]:
    """Splits a long stretch of story into at most `MAX_DIGEST_CHUNKS` chunks.

    The size comes from `memorybank.digest_chunk_size`, and it is never smaller
    than `MEMORY_INTERVAL`, because a chunk shorter than one block costs a call
    for less story than a normal turn reads. A short last chunk joins the one
    before it for the same reason. Neither rule adds a chunk, so the count
    stays within the limit.
    """
    size = max(memorybank.digest_chunk_size(actions), memorybank.MEMORY_INTERVAL)
    chunks = [actions[i:i + size] for i in range(0, len(actions), size)]
    if len(chunks) > 1 and len(chunks[-1]) < memorybank.MEMORY_INTERVAL:
        tail = chunks.pop()
        chunks[-1] = chunks[-1] + tail
    return chunks


async def update_due(
    adventure: models.Adventure, settings: models.Settings, db: Session
) -> None:
    """Runs the notebook pass over the story past the notebook cursor, if any is due.

    The block rule is `memorybank._create_due_memories`'s rule: `MEMORY_INTERVAL`
    actions past the notebook cursor, with `SETTLE_SLACK` actions beyond them,
    once the story has `MEMORY_START` actions. In normal play one block is due
    per run, and the pass reads that block.

    When two or more blocks are due, the pass catches up instead. That happens
    when Advanced memory is turned on for an existing story, or after a run of
    failed calls. It reads every settled action past the cursor in chunks, one
    call per chunk, as `_chunks` sizes them. A longer gap gets larger chunks,
    not more calls. Each chunk's versions go to that chunk's last node, and the
    cursor moves after each chunk commits, so the history has real
    intermediate points and a failure part way through resumes there.

    `Misc` is always in the prompt, so every block or chunk makes one call. A
    failed call or an empty reply leaves the cursor in place, so the next turn
    retries from there. A nonempty reply with no valid change still moves the
    cursor, because the model read the story and found nothing to record.
    """
    anchor = cursors.NOTEBOOK.depth(db, adventure)
    unread = history.count_after(adventure, anchor)
    if unread < memorybank.MEMORY_INTERVAL + memorybank.SETTLE_SLACK:
        return
    if history.count(adventure) < memorybank.MEMORY_START:
        return
    settled = unread - memorybank.SETTLE_SLACK
    if settled < 2 * memorybank.MEMORY_INTERVAL:
        blocks = [history.after(adventure, anchor, memorybank.MEMORY_INTERVAL)]
    else:
        blocks = _chunks(history.after(adventure, anchor, settled))

    for block in blocks:
        if len(block) < memorybank.MEMORY_INTERVAL:
            break
        if not await _read_block(db, adventure, settings, block):
            break
        cursors.NOTEBOOK.anchor_at(adventure, block[-1])
        db.commit()
    db.commit()  # Keeps `Misc` if this run created it and every call failed.


# Topic ids with a build running. One process serves the app, as `_running` in
# `app/memorybank.py` assumes.
_building: set[int] = set()


def schedule_build(adventure_id: int, topic_id: int) -> bool:
    """Starts `build_topic` as a background task, unless one runs for the topic.

    Call this on the event loop. The check and the add then run with no other
    request in between, so two presses of Build start one task. Returns
    whether a task started.
    """
    if topic_id in _building:
        return False
    _building.add(topic_id)
    task = asyncio.get_running_loop().create_task(build_topic(adventure_id, topic_id))
    # Hold a strong reference, for the reason `memorybank._tasks` gives.
    memorybank._tasks.add(task)
    task.add_done_callback(memorybank._tasks.discard)
    task.add_done_callback(lambda _: _building.discard(topic_id))
    return True


async def build_topic(adventure_id: int, topic_id: int) -> None:
    """Fills a new topic from the story the notebook pass has already read.

    The notebook cursor moves whether or not a topic exists, so a topic created
    at turn 80 would otherwise start empty. This reads the path from the start
    to the notebook cursor in chunks, as the catch-up does, and prompts with
    this one topic. Each chunk's versions go to that chunk's last node.

    The shared cursor does not move, because the pass has already read this
    story for every other topic. The story past the cursor reaches the topic
    through the normal pass.

    The task opens its own session, as `memorybank.run_post_turn` does. A
    failed call stops the build and keeps the versions already written.
    """
    db = SessionLocal()
    try:
        adventure = db.get(models.Adventure, adventure_id)
        topic = db.get(models.NotebookTopic, topic_id)
        if adventure is None or topic is None:
            return
        settings = (
            db.query(models.Settings)
            .filter(models.Settings.user_id == adventure.user_id)
            .first()
        )
        if settings is None:
            return
        end = cursors.NOTEBOOK.depth(db, adventure)
        actions = [a for a in history.story_actions(adventure) if history.depth_of(a) <= end]
        if not actions:
            return
        for chunk in _chunks(actions):
            if not await _read_block(db, adventure, settings, chunk, only=topic):
                return
            db.commit()
    finally:
        db.close()


async def embed_pending(
    adventure: models.Adventure, settings: models.Settings, db: Session
) -> None:
    """Embeds versions that have no vector yet, as `memorybank._embed_pending` does.

    A tombstone has no text, so it is never embedded. A version is never
    re-embedded after it has a vector, because the log is append-only.
    """
    V = models.NotebookVersion
    pending = (
        db.query(V)
        .filter(V.adventure_id == adventure.id, V.embedded.is_(False), V.deleted.is_(False))
        .order_by(V.id)
        .limit(memorybank.MAX_EMBED_BATCH)
        .all()
    )
    if not pending:
        return
    try:
        new = await memorybank.embedding_provider(settings).embed([v.text for v in pending])
    except ProviderError:
        return
    for version, vector in zip(pending, new):
        version.embedding_blob = vectors.pack(vector)
        version.embedded = True
    db.commit()


# ---------------------------------------------------------------- retrieval

async def retrieve(
    adventure: models.Adventure,
    settings: models.Settings,
    *,
    exclude_action_id: int | None = None,
    query: dict | None = None,
) -> dict | None:
    """Returns the notebook entries to inject, or None when Advanced memory is off.

    The result has the shape `memorybank.retrieve_memories` returns, with a
    `topic` on each item: `{"used": [{id, text, similarity, pinned, topic}],
    "error": str | None}`. `id` is the entry id.

    Only the current version of each visible entry is a candidate. Pinned
    entries are always used and count toward `memory_top_k`, which applies here
    separately from the memory bank.

    Pass the `query` dict the turn passed to `retrieve_memories`, so the recent
    story is embedded once per turn. See `memorybank.query_vector`.
    """
    if not (adventure.advanced_memory and adventure.memory_bank_enabled):
        return None
    if not settings.embedding_model.strip():
        return {"used": [], "error": "No embedding model configured in Settings."}
    db = object_session(adventure)
    if db is None:
        return {"used": [], "error": None}

    rows = current(db, adventure)
    embedded = [r.id for r in rows if r.embedded]
    if not embedded and not any(r.pinned for r in rows):
        return {"used": [], "error": None}

    scores: dict[int, float] = {}
    if embedded:
        try:
            query_vec = await memorybank.query_vector(
                adventure, settings, exclude_action_id, {} if query is None else query
            )
        except ProviderError as exc:
            return {"used": [], "error": str(exc)}
        if query_vec is not None:
            # shortcut: vectors are read on every turn, with no cache. The
            # notebook caps bound the read at 650 entries. If egress grows, add
            # an in-process cache like `memorybank._vector_cache`.
            V = models.NotebookVersion
            for version_id, blob in db.execute(
                select(V.id, V.embedding_blob).where(V.id.in_(embedded))
            ).all():
                if blob:
                    scores[version_id] = memorybank.cosine(query_vec, vectors.unpack(blob))

    top_k = max(1, settings.memory_top_k)
    pinned = [r for r in rows if r.pinned]
    ranked = sorted((r for r in rows if not r.pinned and r.id in scores),
                    key=lambda r: scores[r.id], reverse=True)
    used = pinned + ranked[:max(0, top_k - len(pinned))]
    used.sort(key=lambda r: scores.get(r.id, 0.0), reverse=True)
    if not used:
        return {"used": [], "error": None}

    texts = texts_of(db, (r.id for r in used))
    names = dict(db.execute(
        select(models.NotebookTopic.id, models.NotebookTopic.name)
        .where(models.NotebookTopic.id.in_({r.topic_id for r in used}))
    ).all())
    return {
        "used": [
            {"id": r.entry_id, "text": texts.get(r.id, ""),
             "similarity": round(scores.get(r.id, 0.0), 4), "pinned": r.pinned,
             "topic": names.get(r.topic_id, "")}
            for r in used
        ],
        "error": None,
    }
