"""Phase 21: Advanced memory, a notebook kept beside the memory bank.

The notebook holds topics, such as `Gwen` or `Cursed sword`, and each topic
holds entries. The player creates topics. After each turn, the notebook pass
shows the model one block of story with the entries of the topics that block
mentions, and the model adds entries or updates them. The model never deletes.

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

import re

from sqlalchemy import select
from sqlalchemy.orm import Session, object_session

from . import memorybank, models, summaries, tree, vectors
from .context import cursors, history, lineage, matched_key, truncate_to_last_tokens
from .providers import ProviderError

MISC_NAME = "Misc"
MAX_PLAYER_TOPICS = 12  # `Misc` does not count
MAX_ENTRIES_PER_TOPIC = 50  # live entries
# A topic can hold 50 entries, and sending all of them for every topic a block
# mentions makes the prompt several thousand tokens long. The model can update
# only the entries it is shown.
PROMPT_ENTRIES_PER_TOPIC = 15
# The most changes one block applies. A block is six actions, and a reply with
# more changes than this is more likely restating the notebook than recording
# what happened.
MAX_NOTEBOOK_OPS = 6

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
    "ADD <topic name>: <the text of a new entry>\n"
    "If the excerpt changes nothing, answer NONE.\n\n"
    "Update an entry when the excerpt changes or contradicts it. The new text "
    "replaces the old text completely, so restate what still holds. Add an "
    "entry for a new fact a later scene could turn on: a name, a promise, an "
    "injury, where something is. Use only the labels and topic names shown, "
    "because no other entry or topic exists. Do not update an entry marked "
    "(pinned), because the player fixed its text. Do not add an entry that "
    "repeats one already shown. The Misc topic is for facts a later scene "
    "could turn on that belong to no other topic.\n\n"
    "Each entry is one or two plain sentences of at most "
    f"{memorybank.MEMORY_MAX_WORDS} words, because an entry that runs longer "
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


def visible_topics(db: Session, adventure: models.Adventure) -> list[models.NotebookTopic]:
    """Returns the topics not hidden at the head, oldest first."""
    hidden = hidden_topics(db, adventure)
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


# ------------------------------------------------------------------ parsing

def _words(text: str) -> int:
    return len(text.split())


def parse_ops(text: str, labels: dict[str, dict], topic_names: dict[str, dict]) -> list[dict]:
    """Returns the valid operations in a model reply, at most `MAX_NOTEBOOK_OPS`.

    `labels` maps each label shown in the prompt, such as `E2`, to a dict with
    `entry_id`, `text`, and `pinned`. `topic_names` maps each topic name shown,
    lowercased, to a dict with `topic_id` and `live`, the topic's count of live
    entries.

    A line is dropped when its label or topic was not shown, when it updates a
    pinned entry, when its text is empty or longer than `MEMORY_MAX_WORDS`,
    when an update repeats the current text, or when an add targets a full
    topic. A second update of one label is dropped too, because the model
    shows no reason to prefer either. `NONE`, and any other line, matches
    nothing.

    Returns dicts of the form `{"op": "update", "entry_id", "text"}` or
    `{"op": "add", "topic_id", "text"}`.
    """
    ops: list[dict] = []
    updated: set[int] = set()
    added: dict[int, int] = {}
    for line in (text or "").splitlines():
        if len(ops) >= MAX_NOTEBOOK_OPS:
            break
        match = _OP_LINE.match(line)
        if match is None:
            continue
        verb, target, body = match.group(1).upper(), match.group(2).strip(), match.group(3).strip()
        if not body or _words(body) > memorybank.MEMORY_MAX_WORDS:
            continue
        if verb == "UPDATE":
            entry = labels.get(target.upper())
            if entry is None or entry["pinned"] or entry["entry_id"] in updated:
                continue
            if body == entry["text"].strip():
                continue
            updated.add(entry["entry_id"])
            ops.append({"op": "update", "entry_id": entry["entry_id"], "text": body})
        else:
            topic = topic_names.get(target.lower())
            if topic is None:
                continue
            count = topic["live"] + added.get(topic["topic_id"], 0)
            if count >= MAX_ENTRIES_PER_TOPIC:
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


async def update_due(
    adventure: models.Adventure, settings: models.Settings, db: Session
) -> None:
    """Runs the notebook pass over the next due block of story, if one is due.

    The block rule is `memorybank._create_due_memories`'s rule: `MEMORY_INTERVAL`
    actions past the notebook cursor, with `SETTLE_SLACK` actions beyond them,
    once the story has `MEMORY_START` actions. A turn processes at most one
    block.

    `Misc` is always in the prompt, so every due block makes one call. A failed
    call or an empty reply leaves the cursor in place, so the next turn retries
    the block. A nonempty reply with no valid change still moves the cursor,
    because the model read the block and found nothing to record.
    """
    anchor = cursors.NOTEBOOK.depth(db, adventure)
    if (history.count_after(adventure, anchor)
            < memorybank.MEMORY_INTERVAL + memorybank.SETTLE_SLACK):
        return
    if history.count(adventure) < memorybank.MEMORY_START:
        return
    block = history.after(adventure, anchor, memorybank.MEMORY_INTERVAL)
    if len(block) < memorybank.MEMORY_INTERVAL:
        return

    raw = "\n\n".join(a.text for a in block)
    excerpt = truncate_to_last_tokens(raw, memorybank.MEMORY_EXCERPT_TOKENS)
    haystack = raw.lower()
    misc = misc_topic(db, adventure)
    # Mentioned topics first and `Misc` last, so the model meets the named
    # subjects before the catch-all.
    topics = [
        t for t in visible_topics(db, adventure)
        if not t.is_misc and matched_key(f"{t.name},{t.keys}", haystack) is not None
    ] + [misc]

    by_topic: dict[int, list] = {}
    for row in current(db, adventure):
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
        if not shown[topic.id]:
            lines.append("  (no entries yet)")
        for row in shown[topic.id]:
            label = f"E{len(labels) + 1}"
            text = texts.get(row.id, "")
            labels[label] = {"entry_id": row.entry_id, "text": text, "pinned": row.pinned}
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
        db.commit()  # Keeps `Misc` if this call created it. The cursor stays.
        return
    if not (reply or "").strip():
        # An empty reply is treated as a failed call, as the memory pass treats
        # it. A model that read the block and found nothing answers NONE.
        db.commit()
        return

    node = block[-1]
    for op in parse_ops(reply, labels, topic_names):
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
        # Attach the version to the block's last node, as a memory is, and move
        # the cursor to that same node in the same commit.
        tree.attach_memory(version, node)
        db.add(version)
    cursors.NOTEBOOK.anchor_at(adventure, node)
    db.commit()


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
