"""Advanced memory's notebook across undo, retry, branches, the toggle, and export.

Each notebook row carries the coordinate of the node it came from. These tests
check that the turn endpoints withdraw and read the rows by that coordinate,
and that an export carries them.

    python -m pytest tests/test_notebook_lifecycle.py -v
"""
import pytest
from fastapi import Depends
from fastapi.testclient import TestClient

from app import auth, limits, memorybank, models, notebook, tree, vectors
from app.context import cursors, history, lineage
from app.database import Base, SessionLocal, engine, get_db
from app.main import app
from app.routers import adventures

from fakes import ScriptedProvider, list_branches, play_turn, retry_turn


@pytest.fixture()
def client(monkeypatch):
    Base.metadata.create_all(bind=engine)
    setup = SessionLocal()
    user = models.User(is_guest=False, email="notebook-life@example.com")
    setup.add(user)
    setup.flush()
    setup.add(models.Settings(user_id=user.id, api_key="enc:dummy", model="test-model"))
    adv = models.Adventure(user_id=user.id, title="Cave", script_state={}, world_state={})
    setup.add(adv)
    setup.flush()
    setup.add(models.Action(adventure_id=adv.id, type="start", text="You enter a cave."))
    setup.commit()
    adv_id, user_id = adv.id, user.id
    setup.close()

    ScriptedProvider.replies = ["A reply."]
    ScriptedProvider.calls = 0
    monkeypatch.setattr(adventures.turns, "OpenAICompatibleProvider", ScriptedProvider)
    monkeypatch.setattr(auth, "resolve_provider_config", lambda s: auth.ProviderConfig(
        "http://fake", "k", "test-model", False))
    monkeypatch.setattr(limits, "rate_limit", lambda *a, **k: None)
    monkeypatch.setattr(limits, "check_row_cap", lambda *a, **k: None)

    def _current_user(db=Depends(get_db)):
        return db.get(models.User, user_id)

    app.dependency_overrides[auth.get_current_user] = _current_user
    c = TestClient(app)
    c.adv_id = adv_id
    try:
        yield c
    finally:
        app.dependency_overrides.clear()
        adventures.turns._active_turns.clear()
        Base.metadata.drop_all(bind=engine)


def tag(db, adventure, node, text, *, source_start=None, entry=None, topic=None):
    """Adds a version at `node`, in a new entry of `topic` unless `entry` is given."""
    if entry is None:
        entry = models.NotebookEntry(topic_id=topic.id, adventure_id=adventure.id)
        db.add(entry)
        db.flush()
    version = models.NotebookVersion(
        adventure_id=adventure.id, entry_id=entry.id, text=text,
        author="ai" if source_start is not None else "player", source_start=source_start,
    )
    tree.attach_memory(version, node)
    db.add(version)
    db.flush()
    return entry


# ------------------------------------------------------------------ withdrawal

@pytest.mark.parametrize("advanced_memory", [True, False])
def test_a_retry_withdraws_the_notebook_rows_of_its_node(client, advanced_memory):
    """The rows go even with Advanced memory off. Otherwise turning it back on
    would bring in versions from a take the player threw away."""
    play_turn(client)
    db = SessionLocal()
    try:
        adventure = db.get(models.Adventure, client.adv_id)
        adventure.advanced_memory = advanced_memory
        tip = history.newest(adventure)
        topic = notebook.misc_topic(db, adventure)
        tag(db, adventure, tip, "The river is high.", source_start=1, topic=topic)
        db.add(models.NotebookTopicTombstone(
            adventure_id=adventure.id, topic_id=topic.id,
            branch_id=tip.branch_id, depth=tip.depth,
        ))
        cursors.NOTEBOOK.anchor_at(adventure, tip)
        db.commit()
    finally:
        db.close()

    retry_turn(client)

    db = SessionLocal()
    try:
        adventure = db.get(models.Adventure, client.adv_id)
        assert db.query(models.NotebookVersion).count() == 0
        assert db.query(models.NotebookEntry).count() == 0
        assert db.query(models.NotebookTopicTombstone).count() == 0
        assert cursors.NOTEBOOK.depth(db, adventure) == 0
    finally:
        db.close()


def test_a_retry_rewinds_the_cursor_past_a_node_with_no_version(client):
    """A block whose reply was NONE writes no version. Retrying its last node
    must still rewind the cursor, or the pass never reads the new take."""
    play_turn(client)
    db = SessionLocal()
    try:
        adventure = db.get(models.Adventure, client.adv_id)
        cursors.NOTEBOOK.anchor_at(adventure, history.newest(adventure))
        db.commit()
    finally:
        db.close()

    retry_turn(client)

    db = SessionLocal()
    try:
        adventure = db.get(models.Adventure, client.adv_id)
        tip = history.newest(adventure)
        assert cursors.NOTEBOOK.depth(db, adventure) < tip.depth
    finally:
        db.close()


def test_an_entry_with_an_earlier_version_survives_a_withdrawal(client):
    """Withdrawing a player version keeps the entry's earlier version. The
    cursor sat on the retried node, so it rewinds to the node before it."""
    play_turn(client)
    db = SessionLocal()
    try:
        adventure = db.get(models.Adventure, client.adv_id)
        tip = history.newest(adventure)
        opening = history.story_actions(adventure)[0]
        entry = tag(db, adventure, opening, "Kept.", topic=notebook.misc_topic(db, adventure))
        tag(db, adventure, tip, "Typed at the tip.", entry=entry)
        cursors.NOTEBOOK.anchor_at(adventure, tip)
        db.commit()
    finally:
        db.close()

    retry_turn(client)

    db = SessionLocal()
    try:
        adventure = db.get(models.Adventure, client.adv_id)
        assert [v.text for v in db.query(models.NotebookVersion)] == ["Kept."]
        assert db.query(models.NotebookEntry).count() == 1
        assert cursors.NOTEBOOK.depth(db, adventure) == 1
    finally:
        db.close()


# -------------------------------------------------------------------- branches

def forked_story(client) -> tuple[int, int]:
    """Plays a story that forks at depth 1 and returns `(root id, fork id)`.

        root: start > do > [attempt two] > do > next turn
        fork:              [ATTEMPT ONE] > do > elsewhere

    The head is left on the fork.
    """
    ScriptedProvider.replies = ["Attempt one.", "Attempt two.", "Next turn.", "Elsewhere."]
    play_turn(client)
    retry_turn(client)
    play_turn(client, "go deeper")
    db = SessionLocal()
    try:
        discarded = db.query(models.Action).filter_by(type="ai", live=False).one().id
    finally:
        db.close()
    play_turn(client, "go sideways", after_id=discarded)
    root, fork = (b["id"] for b in list_branches(client))
    return root, fork


def test_a_fork_reads_the_parent_rows_up_to_the_fork_point(client):
    root, _ = forked_story(client)
    db = SessionLocal()
    try:
        adventure = db.get(models.Adventure, client.adv_id)
        misc = notebook.misc_topic(db, adventure)
        for depth in (1, 3):
            node = db.query(models.Action).filter_by(branch_id=root, depth=depth).one()
            tag(db, adventure, node, f"Root at {depth}.", source_start=0, topic=misc)
        db.commit()

        rows = notebook.current(db, adventure)
        assert list(notebook.texts_of(db, [r.id for r in rows]).values()) == ["Root at 1."]
    finally:
        db.close()


def test_deleting_a_branch_clears_a_notebook_cursor_on_it(client):
    root, fork = forked_story(client)
    db = SessionLocal()
    try:
        adventure = db.get(models.Adventure, client.adv_id)
        cursors.NOTEBOOK.anchor(adventure, fork, 3)
        db.commit()
    finally:
        db.close()
    assert client.post(f"/api/adventures/{client.adv_id}/branches/{root}/switch").status_code == 200

    r = client.delete(f"/api/adventures/{client.adv_id}/branches/{fork}")
    assert r.status_code == 204, r.text

    db = SessionLocal()
    try:
        adventure = db.get(models.Adventure, client.adv_id)
        assert cursors.NOTEBOOK.stored(adventure) == (None, lineage.NO_DEPTH)
    finally:
        db.close()


# ---------------------------------------------------------------------- toggle

def test_turning_advanced_memory_on_starts_the_catch_up(client, monkeypatch):
    started = []
    monkeypatch.setattr(memorybank, "schedule_post_turn", lambda a: started.append(a.id))

    client.patch(f"/api/adventures/{client.adv_id}", json={"advanced_memory": True})
    client.patch(f"/api/adventures/{client.adv_id}", json={"advanced_memory": False})

    assert started == [client.adv_id]


# ------------------------------------------------------------------ topic build

def test_the_build_endpoint_refuses_misc_and_a_topic_with_entries(client, monkeypatch):
    started = []
    monkeypatch.setattr(notebook, "schedule_build", lambda a, t: started.append(t) or True)
    base = f"/api/adventures/{client.adv_id}/notebook/topics"
    misc = notebook_misc_id(client)
    fresh = client.post(base, json={"name": "Gwen"}).json()["id"]
    full = client.post(base, json={"name": "Bran"}).json()["id"]
    client.post(f"{base}/{full}/entries", json={"text": "Bran is a smith."})

    assert client.post(f"{base}/{misc}/build").status_code == 409
    assert client.post(f"{base}/{full}/build").status_code == 409
    assert client.post(f"{base}/{fresh}/build").status_code == 202
    assert started == [fresh]


def notebook_misc_id(client) -> int:
    db = SessionLocal()
    try:
        adventure = db.get(models.Adventure, client.adv_id)
        topic_id = notebook.misc_topic(db, adventure).id
        db.commit()
        return topic_id
    finally:
        db.close()


# ---------------------------------------------------------------------- export

def test_an_export_round_trip_keeps_the_notebook(client):
    play_turn(client)
    db = SessionLocal()
    try:
        adventure = db.get(models.Adventure, client.adv_id)
        adventure.advanced_memory = True
        tip = history.newest(adventure)
        gwen = models.NotebookTopic(adventure_id=adventure.id, name="Gwen", description="The ranger.")
        db.add(gwen)
        db.flush()
        db.add(models.NotebookTopicTombstone(
            adventure_id=adventure.id, topic_id=gwen.id,
            branch_id=tip.branch_id, depth=tip.depth,
        ))
        entry = tag(db, adventure, tip, "Gwen carries a bow.", source_start=0, topic=gwen)
        entry.pinned = True
        db.query(models.NotebookVersion).one().embedding_blob = vectors.pack([1.0, 0.0])
        db.query(models.NotebookVersion).one().embedded = True
        tag(db, adventure, tip, "Gwen carries a silver bow.", entry=entry)
        notebook.misc_topic(db, adventure)
        cursors.NOTEBOOK.anchor_at(adventure, tip)
        db.commit()
    finally:
        db.close()

    exported = client.get(f"/api/adventures/{client.adv_id}/export").json()
    assert "embedding" not in str(exported["notebookTopics"])
    r = client.post("/api/adventures/import", json=exported)
    assert r.status_code == 201, r.text
    copy = r.json()["id"]

    db = SessionLocal()
    try:
        adventure = db.get(models.Adventure, copy)
        assert adventure.advanced_memory is True
        assert cursors.NOTEBOOK.depth(db, adventure) == 2
        topics = db.query(models.NotebookTopic).filter_by(adventure_id=copy).all()
        assert [(t.name, t.description, t.is_misc) for t in topics] == [
            ("Gwen", "The ranger.", False), ("Misc", "", True),
        ]
        assert [t.depth for t in db.query(models.NotebookTopicTombstone)
                .filter_by(adventure_id=copy)] == [2]
        [entry] = db.query(models.NotebookEntry).filter_by(adventure_id=copy).all()
        assert entry.pinned and entry.topic_id == topics[0].id
        versions = (db.query(models.NotebookVersion).filter_by(adventure_id=copy)
                    .order_by(models.NotebookVersion.id).all())
        assert [(v.text, v.author, v.source_start, v.depth, v.embedded) for v in versions] == [
            ("Gwen carries a bow.", "ai", 0, 2, False),
            ("Gwen carries a silver bow.", "player", None, 2, False),
        ]
        assert {v.branch_id for v in versions} == {adventure.head_branch_id}
    finally:
        db.close()


def test_a_file_without_a_notebook_imports_with_it_off(client):
    exported = client.get(f"/api/adventures/{client.adv_id}/export").json()
    for key in ("advancedMemory", "notebookCursor", "notebookTopics"):
        del exported[key]
    r = client.post("/api/adventures/import", json=exported)
    assert r.status_code == 201, r.text

    db = SessionLocal()
    try:
        adventure = db.get(models.Adventure, r.json()["id"])
        assert adventure.advanced_memory is False
        assert db.query(models.NotebookTopic).filter_by(adventure_id=adventure.id).count() == 0
        assert cursors.NOTEBOOK.depth(db, adventure) == lineage.NO_DEPTH
    finally:
        db.close()


# ------------------------------------------------------------------ feed notice

def test_story_actions_carry_the_depth_the_feed_notice_matches(client):
    """The feed matches a `recent_changes` group to a turn by depth.

    A window index is not a depth: deleting a turn leaves a gap.
    """
    play_turn(client)
    play_turn(client)
    base = f"/api/adventures/{client.adv_id}"
    actions = client.get(base).json()["actions"]
    assert [a["depth"] for a in actions] == [0, 1, 2, 3, 4]

    assert client.delete(f"{base}/actions/{actions[1]['id']}").status_code < 300
    depths = [a["depth"] for a in client.get(base).json()["actions"]]
    assert depths == [0, 2, 3, 4]
    assert client.get(f"{base}/notebook").json()["head_depth"] == depths[-1]
