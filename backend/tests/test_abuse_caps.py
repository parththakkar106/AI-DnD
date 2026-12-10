"""Caps that stop one request from creating unbounded rows or text.

    python -m pytest tests/test_abuse_caps.py -v
"""
import pytest
from fastapi import Depends
from fastapi.testclient import TestClient

from app import auth, limits, models, schemas
from app.database import Base, SessionLocal, engine, get_db
from app.main import app
from app.routers.adventures.scenario_text import fill_placeholders


def test_placeholder_answers_cannot_grow_text_past_the_prose_limit():
    text = "${a}" * 10_000
    filled = fill_placeholders(text, {"a": "x" * 1_000})
    assert len(filled) <= schemas.PROSE_MAX


def test_placeholder_fill_is_unchanged_for_ordinary_answers():
    assert fill_placeholders("Hi ${Name}, ${Other}.", {"Name": "Ana"}) == "Hi Ana, ${Other}."


@pytest.fixture()
def client(monkeypatch):
    Base.metadata.create_all(bind=engine)
    setup = SessionLocal()
    user = models.User(is_guest=False, email="caps@example.com")
    setup.add(user)
    setup.commit()
    user_id = user.id
    setup.close()

    monkeypatch.setattr(auth, "MULTI_USER", True)
    monkeypatch.setattr(limits, "rate_limit", lambda *a, **k: None)
    monkeypatch.setattr(limits, "MAX_SCRIPTS_PER_USER", 2)

    def _current_user(db=Depends(get_db)):
        return db.get(models.User, user_id)

    app.dependency_overrides[auth.get_current_user] = _current_user
    c = TestClient(app)
    c.user_id = user_id
    try:
        yield c
    finally:
        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=engine)


def test_scenario_import_respects_the_script_library_cap(client):
    bundle = {"title": "Many scripts", "scripts": [{"name": f"s{i}"} for i in range(3)]}
    r = client.post("/api/scenarios/import", json=bundle)
    assert r.status_code == 409, r.text
    db = SessionLocal()
    try:
        assert db.query(models.Script).filter_by(user_id=client.user_id).count() == 0
    finally:
        db.close()
