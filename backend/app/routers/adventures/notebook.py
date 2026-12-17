"""The Advanced memory notebook: reading it, and the player's edits to it.

`app/notebook.py` owns the rows and the rule for reading them at a point. These
endpoints read at the head, and every player change is a new row tagged to the
head, so going back past a change shows the notebook as it was before it.
"""

from collections import Counter

from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from ... import auth, memorybank, models, notebook, schemas, summaries
from ...context import cursors, lineage
from ...database import get_db
from ..settings import get_settings

from .crud import start_catch_up
from .deps import CurrentUser, current_adventure, get_row_or_404, router

RECENT_CHANGE_DEPTHS = 20  # The feed notice needs only the newest turns.


def _visible_topic(db: Session, adventure: models.Adventure, topic_id: int) -> models.NotebookTopic:
    topic = get_row_or_404(db, models.NotebookTopic, topic_id, adventure, "Topic")
    if topic.id in notebook.hidden_topics(db, adventure):
        raise HTTPException(404, "Topic not found")
    return topic


def _check_name(
    db: Session, adventure: models.Adventure, name: str, topic_id: int | None = None
) -> str:
    """Returns `name` stripped, or raises if it is empty or already in use.

    The pass finds a topic by name when the model adds an entry, so two visible
    topics with one name would make an `ADD` line ambiguous.
    """
    name = name.strip()
    if not name:
        raise HTTPException(400, "Topic name cannot be empty")
    for topic in notebook.visible_topics(db, adventure):
        if topic.id != topic_id and topic.name.strip().lower() == name.lower():
            raise HTTPException(409, f"A topic named {topic.name} already exists")
    return name


def _entry_out(db: Session, adventure: models.Adventure, entry: models.NotebookEntry) -> dict:
    """Returns the entry as it reads at the head, or raises 404 if it is hidden."""
    rows = [r for r in notebook.path_versions(db, adventure) if r.entry_id == entry.id]
    newest = notebook.newest_per_entry(rows).get(entry.id)
    if (newest is None or newest.deleted
            or entry.topic_id in notebook.hidden_topics(db, adventure)):
        raise HTTPException(404, "Entry not found")
    return {
        "id": entry.id,
        "text": notebook.texts_of(db, [newest.id]).get(newest.id, ""),
        "pinned": entry.pinned,
        "author": newest.author,
        "depth": newest.depth,
        "history_count": len(rows),
    }


@router.get("/{adventure_id}/notebook", response_model=schemas.NotebookOut)
def read_notebook(
    db: Session = Depends(get_db),
    adventure: models.Adventure = Depends(current_adventure),
):
    """Returns the notebook at the head, with the AI's recent changes."""
    rows = notebook.path_versions(db, adventure)
    topics = notebook.visible_topics(db, adventure)
    names = {t.id: t.name for t in topics}
    newest = notebook.newest_per_entry(rows)
    live = [r for r in newest.values() if not r.deleted and r.topic_id in names]
    texts = notebook.texts_of(db, (r.id for r in live))
    counts = Counter(r.entry_id for r in rows)

    entries: dict[int, list[dict]] = {}
    # Last updated first, by the rule `newest_per_entry` uses for the newest version.
    for row in sorted(live, key=lambda r: (r.depth, r.id), reverse=True):
        entries.setdefault(row.topic_id, []).append({
            "id": row.entry_id, "text": texts.get(row.id, ""), "pinned": row.pinned,
            "author": row.author, "depth": row.depth,
            "history_count": counts[row.entry_id],
        })

    # An AI version is an addition when it is the entry's first version on this
    # path, and an update otherwise.
    first: dict = {}
    for row in rows:
        if row.entry_id not in first or (row.depth, row.id) < first[row.entry_id]:
            first[row.entry_id] = (row.depth, row.id)
    groups: dict[int, list[dict]] = {}
    for row in sorted(rows, key=lambda r: (r.depth, r.id)):
        if row.author != "ai" or row.topic_id not in names:
            continue
        groups.setdefault(row.depth, []).append({
            "entry_id": row.entry_id, "topic_id": row.topic_id,
            "topic": names[row.topic_id],
            "kind": "added" if first[row.entry_id] == (row.depth, row.id) else "updated",
        })
    recent = sorted(groups, reverse=True)[:RECENT_CHANGE_DEPTHS]

    return {
        "topics": [
            {"id": t.id, "name": t.name, "description": t.description, "is_misc": t.is_misc,
             "entries": entries.get(t.id, [])}
            for t in topics
        ],
        "cursor_depth": cursors.NOTEBOOK.depth(db, adventure),
        "head_depth": adventure.head_depth,
        "recent_changes": [{"depth": d, "changes": groups[d]} for d in recent],
    }


@router.get(
    "/{adventure_id}/notebook/entries/{entry_id}/history",
    response_model=list[schemas.NotebookVersionOut],
)
def entry_history(
    entry_id: int,
    db: Session = Depends(get_db),
    adventure: models.Adventure = Depends(current_adventure),
):
    """Returns every version of an entry on the path, oldest first."""
    get_row_or_404(db, models.NotebookEntry, entry_id, adventure, "Entry")
    V = models.NotebookVersion
    return (
        db.query(V)
        .filter(
            V.entry_id == entry_id,
            lineage.path_of(db, adventure).clause(V),
            V.depth <= adventure.head_depth,
        )
        .order_by(V.depth, V.id)
        .all()
    )


@router.post("/{adventure_id}/notebook/topics", response_model=schemas.NotebookTopicOut,
             status_code=201)
def create_topic(
    payload: schemas.NotebookTopicCreate,
    db: Session = Depends(get_db),
    adventure: models.Adventure = Depends(current_adventure),
):
    name = _check_name(db, adventure, payload.name)
    player_topics = [t for t in notebook.visible_topics(db, adventure) if not t.is_misc]
    if len(player_topics) >= notebook.MAX_PLAYER_TOPICS:
        raise HTTPException(
            409, f"An adventure holds at most {notebook.MAX_PLAYER_TOPICS} topics. "
            "Delete one to make room."
        )
    topic = models.NotebookTopic(
        adventure_id=adventure.id, name=name, description=payload.description.strip()
    )
    db.add(topic)
    db.commit()
    return topic


@router.patch("/{adventure_id}/notebook/topics/{topic_id}",
              response_model=schemas.NotebookTopicOut)
def update_topic(
    topic_id: int,
    payload: schemas.NotebookTopicUpdate,
    db: Session = Depends(get_db),
    adventure: models.Adventure = Depends(current_adventure),
):
    """Renames a topic or replaces its description. The response carries no entries."""
    topic = _visible_topic(db, adventure, topic_id)
    if payload.name is not None:
        if topic.is_misc:
            raise HTTPException(400, "The Misc topic cannot be renamed")
        topic.name = _check_name(db, adventure, payload.name, topic.id)
    if payload.description is not None:
        topic.description = payload.description.strip()
    db.commit()
    return topic


@router.delete("/{adventure_id}/notebook/topics/{topic_id}", status_code=204)
def delete_topic(
    topic_id: int,
    db: Session = Depends(get_db),
    adventure: models.Adventure = Depends(current_adventure),
):
    """Hides a topic from the head onward by writing a tombstone there."""
    topic = _visible_topic(db, adventure, topic_id)
    if topic.is_misc:
        raise HTTPException(400, "The Misc topic cannot be deleted")
    branch_id, depth = summaries._coordinate(db, adventure, None)
    db.add(models.NotebookTopicTombstone(
        adventure_id=adventure.id, topic_id=topic.id, branch_id=branch_id, depth=depth,
    ))
    db.commit()


@router.post("/{adventure_id}/notebook/topics/{topic_id}/build", status_code=202)
async def build_topic(
    topic_id: int,
    db: Session = Depends(get_db),
    user: models.User = CurrentUser,
    adventure: models.Adventure = Depends(current_adventure),
):
    """Starts filling a new topic from the story the notebook has already read.

    The work runs as a background task, so the response returns before it
    ends. The endpoint is async because `notebook.schedule_build` needs the
    running event loop.

    A topic with any version on the path is refused, so a build never writes
    behind an entry that already has history. `Misc` is refused too, because
    the notebook pass has read the story for it from the start. The shared
    demo key is refused for the reason `regenerate_summary` gives.
    """
    topic = _visible_topic(db, adventure, topic_id)
    if topic.is_misc:
        raise HTTPException(409, "The Misc topic is built by the notebook pass")
    if any(r.topic_id == topic.id for r in notebook.path_versions(db, adventure)):
        raise HTTPException(409, "This topic already has entries")
    if auth.resolve_provider_config(get_settings(db, user)).using_demo:
        raise HTTPException(400, "Building a topic needs your own API key.")
    if not notebook.schedule_build(adventure.id, topic.id):
        raise HTTPException(409, "This topic is already being built")
    return {"status": "started"}


@router.post("/{adventure_id}/notebook/topics/{topic_id}/entries",
             response_model=schemas.NotebookEntryOut, status_code=201)
def create_entry(
    topic_id: int,
    payload: schemas.NotebookEntryCreate,
    db: Session = Depends(get_db),
    adventure: models.Adventure = Depends(current_adventure),
):
    topic = _visible_topic(db, adventure, topic_id)
    text = payload.text.strip()
    if not text:
        raise HTTPException(400, "Entry text cannot be empty")
    live = sum(1 for r in notebook.current(db, adventure) if r.topic_id == topic.id)
    if live >= notebook.MAX_ENTRIES_PER_TOPIC:
        raise HTTPException(
            409, f"A topic holds at most {notebook.MAX_ENTRIES_PER_TOPIC} entries. "
            "Delete one to make room."
        )
    entry = models.NotebookEntry(topic_id=topic.id, adventure_id=adventure.id)
    db.add(entry)
    db.flush()
    notebook.player_version(db, adventure, entry, text)
    db.commit()
    return _entry_out(db, adventure, entry)


@router.patch("/{adventure_id}/notebook/entries/{entry_id}",
              response_model=schemas.NotebookEntryOut)
def update_entry(
    entry_id: int,
    payload: schemas.NotebookEntryUpdate,
    db: Session = Depends(get_db),
    adventure: models.Adventure = Depends(current_adventure),
):
    entry = get_row_or_404(db, models.NotebookEntry, entry_id, adventure, "Entry")
    current = _entry_out(db, adventure, entry)
    if payload.pinned is not None:
        entry.pinned = payload.pinned
    if payload.topic_id is not None and payload.topic_id != entry.topic_id:
        _move_entry(db, adventure, entry, payload.topic_id)
    if payload.text is not None:
        text = payload.text.strip()
        if not text:
            raise HTTPException(400, "Entry text cannot be empty")
        if text != current["text"]:
            notebook.player_version(db, adventure, entry, text)
    db.commit()
    return _entry_out(db, adventure, entry)


def _move_entry(
    db: Session, adventure: models.Adventure, entry: models.NotebookEntry, topic_id: int
) -> None:
    """Moves an entry to another topic.

    Versions read their topic from the entry, so the whole history moves with
    it. Going back in the story shows the entry under its new topic, because
    the old placement was a filing mistake.
    """
    target = _visible_topic(db, adventure, topic_id)
    live = sum(1 for r in notebook.current(db, adventure) if r.topic_id == target.id)
    if live >= notebook.MAX_ENTRIES_PER_TOPIC:
        raise HTTPException(
            409, f"{target.name} already holds {notebook.MAX_ENTRIES_PER_TOPIC} entries."
        )
    entry.topic_id = target.id


def _purge(db: Session, adventure: models.Adventure) -> None:
    """Deletes every entry and version on every branch, and resets the cursor.

    This is the one write that removes history from the log. Topics and topic
    tombstones stay. A pass or a topic build that is running would write behind
    the purge, so both are refused with 409 until they end.
    """
    T = models.NotebookTopic
    topic_ids = {t for (t,) in db.query(T.id).filter(T.adventure_id == adventure.id)}
    if adventure.id in memorybank._running or topic_ids & notebook._building:
        raise HTTPException(409, "The notebook is being updated. Try again in a minute.")
    V, E = models.NotebookVersion, models.NotebookEntry
    db.query(V).filter(V.adventure_id == adventure.id).delete(synchronize_session=False)
    db.query(E).filter(E.adventure_id == adventure.id).delete(synchronize_session=False)
    cursors.NOTEBOOK.clear(adventure)


@router.post("/{adventure_id}/notebook/purge", status_code=204)
def purge_notebook(
    db: Session = Depends(get_db),
    adventure: models.Adventure = Depends(current_adventure),
):
    """Deletes every notebook entry. The topics stay."""
    _purge(db, adventure)
    db.commit()


@router.post("/{adventure_id}/notebook/rebuild", status_code=202)
def rebuild_notebook(
    db: Session = Depends(get_db),
    user: models.User = CurrentUser,
    adventure: models.Adventure = Depends(current_adventure),
):
    """Purges the notebook, then reads the whole story again with the current topics.

    The read is the catch-up that turning the toggle on starts, so it runs in
    the background and keeps the catch-up's limit of `MAX_DIGEST_CHUNKS` calls.
    The demo key is refused before anything is deleted, because the read would
    never run on it.
    """
    if not adventure.advanced_memory:
        raise HTTPException(409, "Turn Advanced memory on first")
    if auth.resolve_provider_config(get_settings(db, user)).using_demo:
        raise HTTPException(400, "Rebuilding the notebook needs your own API key.")
    _purge(db, adventure)
    db.commit()
    start_catch_up(db, adventure)
    return {"status": "started"}


@router.delete("/{adventure_id}/notebook/entries/{entry_id}", status_code=204)
def delete_entry(
    entry_id: int,
    db: Session = Depends(get_db),
    adventure: models.Adventure = Depends(current_adventure),
):
    """Hides an entry from the head onward by writing a tombstone version."""
    entry = get_row_or_404(db, models.NotebookEntry, entry_id, adventure, "Entry")
    _entry_out(db, adventure, entry)  # 404 if it is already hidden
    notebook.player_version(db, adventure, entry, "", deleted=True)
    db.commit()
