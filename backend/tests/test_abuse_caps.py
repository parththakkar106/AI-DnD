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
