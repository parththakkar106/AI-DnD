"""One Save in the scenario editor is one PATCH that carries the card list.

    python -m pytest tests/test_scenario_save.py -v
"""
import pytest
from fastapi.testclient import TestClient

from app import auth, models
from app.database import Base, SessionLocal, engine
from app.main import app


@pytest.fixture()
def client():
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    user = models.User(is_guest=False, email="save@example.com")
    db.add(user)
    db.commit()
    app.dependency_overrides[auth.get_current_user] = lambda: db.get(models.User, user.id)
    yield TestClient(app)
    app.dependency_overrides.clear()
    db.close()
    Base.metadata.drop_all(bind=engine)


def make(client, *names):
    scenario = client.post("/api/scenarios", json={"title": "Before"}).json()
    cards = [{"name": n} for n in names]
    return client.patch(f"/api/scenarios/{scenario['id']}", json={"story_cards": cards}).json()


def test_a_save_edits_adds_and_deletes_cards(client):
    scenario = make(client, "Keep", "Drop")
    keep = scenario["story_cards"][0]
    out = client.patch(f"/api/scenarios/{scenario['id']}", json={
        "title": "After",
        "story_cards": [{**keep, "entry": "edited"}, {"id": None, "name": "New"}],
    }).json()
    assert out["title"] == "After"
    assert [(c["name"], c["entry"]) for c in out["story_cards"]] == [("Keep", "edited"), ("New", "")]
    # An adventure's `source_ref` points at this id.
    assert out["story_cards"][0]["id"] == keep["id"]


def test_a_save_without_cards_leaves_them_alone(client):
    scenario = make(client, "Keep")
    out = client.patch(f"/api/scenarios/{scenario['id']}", json={"title": "After"}).json()
    assert [c["name"] for c in out["story_cards"]] == ["Keep"]


def test_another_scenarios_card_is_refused_and_nothing_is_saved(client):
    other = make(client, "Theirs")
    mine = make(client, "Mine")
    resp = client.patch(f"/api/scenarios/{mine['id']}", json={
        "title": "After", "story_cards": [other["story_cards"][0]],
    })
    assert resp.status_code == 404
    with SessionLocal() as db:
        assert db.get(models.Scenario, mine["id"]).title == "Before"
        assert db.query(models.StoryCard).count() == 2
