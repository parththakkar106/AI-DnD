"""The notebook endpoints: the toggle, the caps, and the player's edits.

    python -m pytest tests/test_notebook_endpoints.py -v
"""
import pytest
from fastapi import Depends
from fastapi.testclient import TestClient

from app import auth, memorybank, models, notebook
from app.database import Base, SessionLocal, engine, get_db
from app.main import app


@pytest.fixture()
def client():
    Base.metadata.create_all(bind=engine)
    setup = SessionLocal()
    user = models.User(is_guest=False, email="notebook-api@example.com")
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

    def _current_user(db=Depends(get_db)):
        return db.get(models.User, user_id)

    app.dependency_overrides[auth.get_current_user] = _current_user
    c = TestClient(app)
    c.base = f"/api/adventures/{adv_id}"
    try:
        yield c
    finally:
        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=engine)


def topics(client) -> list[dict]:
    r = client.get(f"{client.base}/notebook")
    assert r.status_code == 200, r.text
    return r.json()["topics"]


def misc_id(client) -> int:
    return next(t["id"] for t in topics(client) if t["is_misc"])


def test_turning_advanced_memory_on_creates_misc(client):
    r = client.patch(client.base, json={"advanced_memory": True})
    assert r.status_code == 200, r.text
    assert r.json()["advanced_memory"] is True
    assert [t["name"] for t in topics(client)] == ["Misc"]

    # Turning it on again finds the existing topic rather than adding one.
    client.patch(client.base, json={"advanced_memory": False})
    client.patch(client.base, json={"advanced_memory": True})
    assert [t["name"] for t in topics(client)] == ["Misc"]


def test_a_thirteenth_player_topic_is_refused(client):
    client.patch(client.base, json={"advanced_memory": True})
    for i in range(notebook.MAX_PLAYER_TOPICS):
        r = client.post(f"{client.base}/notebook/topics", json={"name": f"Topic {i}"})
        assert r.status_code == 201, r.text
    r = client.post(f"{client.base}/notebook/topics", json={"name": "One too many"})
    assert r.status_code == 409


def test_misc_cannot_be_deleted_or_renamed(client):
    client.patch(client.base, json={"advanced_memory": True})
    topic_id = misc_id(client)
    assert client.delete(f"{client.base}/notebook/topics/{topic_id}").status_code == 400
    r = client.patch(f"{client.base}/notebook/topics/{topic_id}", json={"name": "Other"})
    assert r.status_code == 400


def test_deleting_a_topic_hides_it(client):
    r = client.post(f"{client.base}/notebook/topics", json={"name": "Gwen", "description": "The ranger"})
    topic_id = r.json()["id"]
    assert client.delete(f"{client.base}/notebook/topics/{topic_id}").status_code == 204
    assert topics(client) == []


def test_player_edits_at_the_head_rewrite_one_version(client):
    topic_id = client.post(f"{client.base}/notebook/topics", json={"name": "Gwen"}).json()["id"]
    r = client.post(f"{client.base}/notebook/topics/{topic_id}/entries",
                    json={"text": "Gwen carries a bow."})
    assert r.status_code == 201, r.text
    entry_id = r.json()["id"]

    # The panel saves on a debounce. Two saves at one head make one version.
    client.patch(f"{client.base}/notebook/entries/{entry_id}", json={"text": "Gwen carries"})
    r = client.patch(f"{client.base}/notebook/entries/{entry_id}",
                     json={"text": "Gwen carries a silver bow.", "pinned": True})
    assert r.json()["text"] == "Gwen carries a silver bow."
    assert r.json()["pinned"] is True
    assert r.json()["history_count"] == 1

    assert client.delete(f"{client.base}/notebook/entries/{entry_id}").status_code == 204
    assert topics(client)[0]["entries"] == []
    history = client.get(f"{client.base}/notebook/entries/{entry_id}/history").json()
    assert [(v["text"], v["deleted"]) for v in history] == [
        ("Gwen carries a silver bow.", False), ("", True),
    ]


def test_a_topic_name_with_a_colon_or_comma_is_refused(client):
    for name in ("Gwen: ranger", "Gwen, ranger", "   "):
        r = client.post(f"{client.base}/notebook/topics", json={"name": name})
        assert r.status_code == 422, name


def add_entry(client, topic_id, text) -> int:
    r = client.post(f"{client.base}/notebook/topics/{topic_id}/entries", json={"text": text})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_moving_an_entry_moves_its_whole_history(client):
    client.patch(client.base, json={"advanced_memory": True})
    gwen = client.post(f"{client.base}/notebook/topics", json={"name": "Gwen"}).json()["id"]
    entry_id = add_entry(client, misc_id(client), "Gwen owes the guild money.")

    r = client.patch(f"{client.base}/notebook/entries/{entry_id}", json={"topic_id": gwen})
    assert r.status_code == 200, r.text
    by_name = {t["name"]: [e["id"] for e in t["entries"]] for t in topics(client)}
    assert by_name == {"Gwen": [entry_id], "Misc": []}


def test_entries_are_listed_last_updated_first(client):
    gwen = client.post(f"{client.base}/notebook/topics", json={"name": "Gwen"}).json()["id"]
    bow = add_entry(client, gwen, "Gwen carries a bow.")
    debt = add_entry(client, gwen, "Gwen owes the guild money.")
    injury = add_entry(client, gwen, "Gwen hurt her arm.")
    # Each entry was last updated at another turn, and not in creation order.
    with SessionLocal() as db:
        adventure = db.get(models.Adventure, int(client.base.rsplit("/", 1)[1]))
        adventure.head_depth = 5
        for entry_id, depth in ((bow, 5), (debt, 1), (injury, 3)):
            db.query(models.NotebookVersion).filter_by(entry_id=entry_id).update({"depth": depth})
        db.commit()
    assert [e["id"] for e in topics(client)[0]["entries"]] == [bow, injury, debt]


def test_purge_deletes_every_entry_and_keeps_the_topics(client, monkeypatch):
    client.patch(client.base, json={"advanced_memory": True})
    gwen = client.post(f"{client.base}/notebook/topics", json={"name": "Gwen"}).json()["id"]
    add_entry(client, gwen, "Gwen carries a bow.")
    add_entry(client, misc_id(client), "The bridge is out.")

    # A running pass would write behind the purge, so it is refused.
    monkeypatch.setattr(memorybank, "_running", {int(client.base.rsplit("/", 1)[1])})
    assert client.post(f"{client.base}/notebook/purge").status_code == 409
    monkeypatch.setattr(memorybank, "_running", set())

    assert client.post(f"{client.base}/notebook/purge").status_code == 204
    assert sorted((t["name"], t["entries"]) for t in topics(client)) == [("Gwen", []), ("Misc", [])]
    assert client.get(f"{client.base}/notebook").json()["cursor_depth"] == -1


def test_rebuild_purges_and_starts_the_catch_up(client, monkeypatch):
    started = []
    monkeypatch.setattr(memorybank, "schedule_post_turn", lambda a: started.append(a.id))
    assert client.post(f"{client.base}/notebook/rebuild").status_code == 409  # mode off

    client.patch(client.base, json={"advanced_memory": True})
    add_entry(client, misc_id(client), "The bridge is out.")
    started.clear()
    assert client.post(f"{client.base}/notebook/rebuild").status_code == 202
    assert topics(client)[0]["entries"] == []
    assert len(started) == 1
