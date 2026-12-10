"""Advanced memory's notebook: the parser, reading at a point, the pass, and
retrieval.

The notebook is an append-only log tagged with story coordinates. These tests
check the rule that reads it at a point, and the pass and the ranking built on
that rule.

    python -m pytest tests/test_notebook.py -v
"""
import asyncio
from types import SimpleNamespace

import pytest

from app import memorybank, models, notebook, vectors
from app.context import build_context, cursors, history, lineage
from app.database import Base, SessionLocal, engine
from app.providers import ProviderError


@pytest.fixture()
def db():
    Base.metadata.create_all(bind=engine)
    memorybank._vector_cache.clear()
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
        memorybank._vector_cache.clear()
        Base.metadata.drop_all(bind=engine)


def make_adventure(db, action_count: int, **flags) -> models.Adventure:
    """An adventure with Advanced memory on and `action_count` actions.

    The flush listener places the actions on the root branch at depths
    0 to `action_count - 1`.
    """
    user = models.User(is_guest=False, email="notebook@example.com")
    db.add(user)
    db.flush()
    db.add(models.Settings(
        user_id=user.id, api_key="enc:dummy", model="m",
        embedding_model="text-embedding-3-small", memory_top_k=2,
    ))
    adventure = models.Adventure(
        user_id=user.id, title="Notebook", script_state={}, auto_summarize=True,
        memory_bank_enabled=True, advanced_memory=True, **flags,
    )
    db.add(adventure)
    db.flush()
    for i in range(action_count):
        db.add(models.Action(
            adventure_id=adventure.id, type="ai" if i % 2 else "do",
            text=f"Action {i}. Gwen waits by the river.",
        ))
    db.commit()
    db.refresh(adventure)
    return adventure


def add_topic(db, adventure, name, description="", **kwargs):
    topic = models.NotebookTopic(
        adventure_id=adventure.id, name=name, description=description, **kwargs
    )
    db.add(topic)
    db.flush()
    return topic


def add_entry(db, adventure, topic, pinned=False):
    entry = models.NotebookEntry(topic_id=topic.id, adventure_id=adventure.id, pinned=pinned)
    db.add(entry)
    db.flush()
    return entry


def add_version(db, adventure, entry, depth, text="", vector=None, deleted=False):
    version = models.NotebookVersion(
        adventure_id=adventure.id, entry_id=entry.id, text=text, deleted=deleted,
        author="ai", branch_id=adventure.head_branch_id, depth=depth,
    )
    if vector is not None:
        version.embedding_blob = vectors.pack(vector)
        version.embedded = True
    db.add(version)
    db.flush()
    return version


def texts_at(db, adventure, depth) -> list[str]:
    rows = notebook.current(db, adventure, depth)
    texts = notebook.texts_of(db, (r.id for r in rows))
    return sorted(texts[r.id] for r in rows)


class Stub:
    """A summarizer that records its prompts and returns one fixed reply."""

    def __init__(self, reply="NONE"):
        self.reply = reply
        self.prompts: list[str] = []

    async def complete(self, system, user, **kwargs):
        self.prompts.append(user)
        if isinstance(self.reply, Exception):
            raise self.reply
        return self.reply


class StubEmbedder:
    def __init__(self, vector=(1.0, 0.0, 0.0)):
        self.vector = list(vector)
        self.calls = 0

    async def embed(self, texts):
        self.calls += 1
        return [list(self.vector) for _ in texts]


def run_pass(db, adventure, stub, monkeypatch):
    monkeypatch.setattr(memorybank, "summary_provider", lambda s: stub)
    settings = db.query(models.Settings).first()
    asyncio.run(notebook.update_due(adventure, settings, db))


# ------------------------------------------------------------------- the parser

LABELS = {
    "E1": {"entry_id": 1, "text": "Gwen distrusts the player.", "pinned": True, "topic_id": 10},
    "E2": {"entry_id": 2, "text": "Gwen carries a silver bow.", "pinned": False, "topic_id": 10},
}
TOPICS = {
    "gwen": {"topic_id": 10, "live": 2},
    "misc": {"topic_id": 11, "live": notebook.MAX_ENTRIES_PER_TOPIC},
}


def parse(text):
    return notebook.parse_ops(text, LABELS, TOPICS)


def test_parser_reads_valid_lines():
    ops = parse("UPDATE E2: Gwen lost her silver bow in the river.\n"
                "- ADD Gwen: Gwen owes the Iron Guild money.")
    assert ops == [
        {"op": "update", "entry_id": 2, "text": "Gwen lost her silver bow in the river."},
        {"op": "add", "topic_id": 10, "text": "Gwen owes the Iron Guild money."},
    ]


def test_parser_finds_the_label_after_a_topic_name():
    ops = parse("UPDATE Gwen [E2]: Gwen lost her silver bow in the river.\n"
                "UPDATE Gwen: Gwen has no label here.")
    assert ops == [
        {"op": "update", "entry_id": 2, "text": "Gwen lost her silver bow in the river."},
    ]


def test_parser_drops_unknown_labels_and_topics():
    assert parse("UPDATE E9: Something.\nADD Dragon: Something.") == []


def test_parser_drops_a_pinned_entry():
    assert parse("UPDATE E1: Gwen trusts the player now.") == []


def test_parser_drops_empty_and_over_long_text():
    long = " ".join(["word"] * (notebook.NOTEBOOK_MAX_WORDS + 1))
    assert parse(f"ADD Gwen:\nADD Gwen: {long}") == []


def test_parser_drops_an_update_that_repeats_the_text():
    assert parse("UPDATE E2: Gwen carries a silver bow.") == []


def test_parser_drops_an_add_to_a_full_topic():
    assert parse("ADD Misc: The ferry to Varn runs only at dawn.") == []


def test_parser_caps_the_number_of_ops():
    reply = "\n".join(f"ADD Gwen: Fact number {i}." for i in range(10))
    assert len(parse(reply)) == notebook.MAX_NOTEBOOK_ADDS


def test_parser_scales_the_caps_with_the_blocks_a_chunk_covers():
    reply = "\n".join(f"ADD Gwen: Fact number {i}." for i in range(10))
    ops = notebook.parse_ops(reply, LABELS, TOPICS, blocks=3)
    assert len(ops) == 3 * notebook.MAX_NOTEBOOK_ADDS


def test_parser_reads_an_update_of_an_empty_topic_as_an_add():
    topics = {**TOPICS, "heist plan": {"topic_id": 12, "live": 0}}
    reply = "UPDATE Heist plan: The crew goes in at 10:50.\nUPDATE Gwen: No label here."
    ops = notebook.parse_ops(reply, LABELS, topics)
    # Gwen has entries, so an update with no label is still ambiguous and dropped.
    assert ops == [{"op": "add", "topic_id": 12, "text": "The crew goes in at 10:50."}]


def test_parser_saves_an_update_with_a_different_fact_as_a_new_entry():
    # Nothing of E2 survives, so this is a new fact and E2 stays as it is.
    assert parse("UPDATE E2: Gwen owes the Iron Guild forty crowns.") == [
        {"op": "add", "topic_id": 10, "text": "Gwen owes the Iron Guild forty crowns."},
    ]
    # An update that keeps the old detail still updates.
    assert parse("UPDATE E2: Gwen carries a silver bow and a cracked quiver.") == [
        {"op": "update", "entry_id": 2, "text": "Gwen carries a silver bow and a cracked quiver."},
    ]


def test_parser_keeps_updates_past_the_add_cap():
    labels = {f"E{i}": {"entry_id": i, "text": "Old.", "pinned": False, "topic_id": 10}
              for i in range(1, 9)}
    reply = "\n".join(f"ADD Gwen: New fact {i}." for i in range(3))
    reply += "\n" + "\n".join(f"UPDATE E{i}: New text {i}." for i in range(1, 9))
    ops = notebook.parse_ops(reply, labels, TOPICS)
    assert [o["op"] for o in ops] == ["add"] * notebook.MAX_NOTEBOOK_ADDS + ["update"] * (
        notebook.MAX_NOTEBOOK_OPS - notebook.MAX_NOTEBOOK_ADDS)


def test_parser_reads_none_as_no_ops():
    assert parse("NONE") == []


# ------------------------------------------------------- reading at a point

def test_reading_takes_the_newest_version_at_or_before_the_point(db):
    adventure = make_adventure(db, 1)
    entry = add_entry(db, adventure, add_topic(db, adventure, "Gwen"))
    for depth in (6, 18, 24):
        add_version(db, adventure, entry, depth, f"At {depth}.")
    db.commit()

    assert texts_at(db, adventure, 10) == ["At 6."]
    assert texts_at(db, adventure, 20) == ["At 18."]
    assert texts_at(db, adventure, 30) == ["At 24."]


def test_an_entry_tombstone_hides_the_entry_from_its_depth_on(db):
    adventure = make_adventure(db, 1)
    entry = add_entry(db, adventure, add_topic(db, adventure, "Gwen"))
    add_version(db, adventure, entry, 6, "Gwen carries a bow.")
    add_version(db, adventure, entry, 18, deleted=True)
    db.commit()

    assert texts_at(db, adventure, 17) == ["Gwen carries a bow."]
    assert texts_at(db, adventure, 18) == []


def test_a_topic_tombstone_hides_the_topic_from_its_depth_on(db):
    adventure = make_adventure(db, 1)
    topic = add_topic(db, adventure, "Gwen")
    add_version(db, adventure, add_entry(db, adventure, topic), 6, "Gwen carries a bow.")
    db.add(models.NotebookTopicTombstone(
        adventure_id=adventure.id, topic_id=topic.id,
        branch_id=adventure.head_branch_id, depth=18,
    ))
    db.commit()

    assert texts_at(db, adventure, 10) == ["Gwen carries a bow."]
    assert texts_at(db, adventure, 20) == []


# -------------------------------------------------------------------- the pass

def test_a_due_block_sends_every_topic_with_its_description(db, monkeypatch):
    """A topic the block never names is sent too, because its description may
    cover what the block is about."""
    adventure = make_adventure(db, 13)
    add_topic(db, adventure, "Gwen")
    add_topic(db, adventure, "Dragon", description="The wyrm under the hill.")
    db.commit()

    stub = Stub()
    run_pass(db, adventure, stub, monkeypatch)

    [prompt] = stub.prompts
    assert "Topic: Misc" in prompt
    assert "Topic: Gwen" in prompt
    assert "Topic: Dragon\n  Holds: The wyrm under the hill." in prompt
    assert prompt.index("Topic: Dragon") < prompt.index("Topic: Misc")


def test_a_large_topic_sends_pinned_then_the_most_similar_entries(db, monkeypatch):
    """Without the ranking, the 14 newest entries would push out the oldest
    one, which is the one most similar to the block."""
    adventure = make_adventure(db, 13)
    topic = add_topic(db, adventure, "Gwen")
    add_version(db, adventure, add_entry(db, adventure, topic, pinned=True), 0, "Pinned.")
    add_version(db, adventure, add_entry(db, adventure, topic), 0, "Close.",
                vector=(1.0, 0.0, 0.0))
    for i in range(notebook.PROMPT_ENTRIES_PER_TOPIC):
        add_version(db, adventure, add_entry(db, adventure, topic), 0, f"Far {i}.",
                    vector=(0.0, 1.0, 0.0))
    db.commit()

    embedder = StubEmbedder((1.0, 0.0, 0.0))
    monkeypatch.setattr(memorybank, "embedding_provider", lambda s: embedder)
    stub = Stub()
    run_pass(db, adventure, stub, monkeypatch)

    [prompt] = stub.prompts
    assert "Pinned. (pinned)" in prompt and "Close." in prompt
    assert prompt.count("[E") == notebook.PROMPT_ENTRIES_PER_TOPIC
    assert embedder.calls == 1


def test_versions_land_at_the_last_node_of_the_block(db, monkeypatch):
    adventure = make_adventure(db, 12)
    add_topic(db, adventure, "Gwen")
    db.commit()

    stub = Stub("ADD Gwen: Gwen waits by the river.\nADD Misc: The river is high.")
    run_pass(db, adventure, stub, monkeypatch)

    rows = db.query(models.NotebookVersion).order_by(models.NotebookVersion.id).all()
    assert [r.text for r in rows] == ["Gwen waits by the river.", "The river is high."]
    assert {(r.depth, r.source_start, r.author) for r in rows} == {(5, 0, "ai")}
    assert cursors.NOTEBOOK.depth(db, adventure) == 5
    # One block is due, so the pass reads one block and no more.
    assert len(stub.prompts) == 1


def test_a_reply_with_no_valid_change_still_moves_the_cursor(db, monkeypatch):
    adventure = make_adventure(db, 12)
    run_pass(db, adventure, Stub("NONE"), monkeypatch)

    assert db.query(models.NotebookVersion).count() == 0
    assert cursors.NOTEBOOK.depth(db, adventure) == 5


def test_an_empty_reply_leaves_the_cursor(db, monkeypatch):
    adventure = make_adventure(db, 13)
    run_pass(db, adventure, Stub("  "), monkeypatch)

    assert db.query(models.NotebookVersion).count() == 0
    assert cursors.NOTEBOOK.depth(db, adventure) == lineage.NO_DEPTH


def test_a_provider_error_leaves_the_cursor(db, monkeypatch):
    adventure = make_adventure(db, 13)
    run_pass(db, adventure, Stub(ProviderError("down")), monkeypatch)

    assert db.query(models.NotebookVersion).count() == 0
    assert cursors.NOTEBOOK.depth(db, adventure) == lineage.NO_DEPTH


# ---------------------------------------------------------------- catching up

def test_the_chunks_stay_within_the_cap_and_at_least_one_block(monkeypatch):
    monkeypatch.setattr(memorybank, "DIGEST_CHUNK_TOKENS", 1)
    for count in (13, 80, 400):
        actions = [SimpleNamespace(text=f"Action {i}.") for i in range(count)]
        chunks = notebook._chunks(actions)
        assert len(chunks) <= memorybank.MAX_DIGEST_CHUNKS
        assert min(len(c) for c in chunks) >= memorybank.MEMORY_INTERVAL
        assert [a for c in chunks for a in c] == actions


def test_turning_it_on_late_catches_up_and_then_reads_only_the_gap(db, monkeypatch):
    """40 turns with Advanced memory off, then on: the pass reads the story in
    chunks, each chunk's versions land at its end, and basic memories stay as
    they are. A second gap is read from where the first catch-up stopped."""
    monkeypatch.setattr(memorybank, "DIGEST_CHUNK_TOKENS", 1)
    adventure = make_adventure(db, 81)
    db.add(models.Memory(adventure_id=adventure.id, text="A memory.", depth=5,
                         source_start=0, branch_id=adventure.head_branch_id))
    db.commit()

    stub = Stub("ADD Misc: A fact.")
    run_pass(db, adventure, stub, monkeypatch)

    versions = db.query(models.NotebookVersion).order_by(models.NotebookVersion.id).all()
    assert 1 < len(stub.prompts) <= memorybank.MAX_DIGEST_CHUNKS
    assert len(versions) == len(stub.prompts)
    starts = [v.source_start for v in versions]
    assert starts[0] == 0
    assert [v.depth for v in versions] == [s - 1 for s in starts[1:]] + [79]
    assert cursors.NOTEBOOK.depth(db, adventure) == 79  # one action of slack
    assert [(m.text, m.depth) for m in db.query(models.Memory)] == [("A memory.", 5)]

    for i in range(20):
        db.add(models.Action(adventure_id=adventure.id, type="do", text=f"Later {i}."))
    db.commit()
    stub.prompts.clear()
    run_pass(db, adventure, stub, monkeypatch)

    new = db.query(models.NotebookVersion).filter(models.NotebookVersion.depth > 79).all()
    assert min(v.source_start for v in new) == 80
    assert "Action 79." not in stub.prompts[0]
    assert cursors.NOTEBOOK.depth(db, adventure) == 99


def test_a_failed_chunk_keeps_the_chunks_before_it(db, monkeypatch):
    monkeypatch.setattr(memorybank, "DIGEST_CHUNK_TOKENS", 1)
    adventure = make_adventure(db, 31)

    class FailsSecond(Stub):
        async def complete(self, system, user, **kwargs):
            self.prompts.append(user)
            if len(self.prompts) == 2:
                raise ProviderError("down")
            return "ADD Misc: A fact."

    run_pass(db, adventure, FailsSecond(), monkeypatch)

    [version] = db.query(models.NotebookVersion).all()
    assert cursors.NOTEBOOK.depth(db, adventure) == version.depth


def test_a_chunk_sees_the_notebook_at_its_own_end(db, monkeypatch):
    """A version deeper than the chunk would make an update tagged at the
    chunk's end older than the text it replaced."""
    adventure = make_adventure(db, 24)
    entry = add_entry(db, adventure, notebook.misc_topic(db, adventure))
    add_version(db, adventure, entry, 2, "Early text.")
    add_version(db, adventure, entry, 23, "Late text.")  # at the tip
    db.commit()

    stub = Stub()
    run_pass(db, adventure, stub, monkeypatch)

    [prompt] = stub.prompts  # 23 settled actions, read as one chunk
    assert "Early text." in prompt and "Late text." not in prompt


# ---------------------------------------------------------------- topic build

def test_a_topic_build_writes_at_chunk_ends_and_leaves_the_cursor(db, monkeypatch):
    monkeypatch.setattr(memorybank, "DIGEST_CHUNK_TOKENS", 1)
    adventure = make_adventure(db, 81)
    gwen = add_topic(db, adventure, "Gwen")
    node = history.after(adventure, 59, 1)[0]
    cursors.NOTEBOOK.anchor_at(adventure, node)
    db.commit()

    stub = Stub("ADD Gwen: Gwen waits by the river.\nADD Misc: Not shown.")
    monkeypatch.setattr(memorybank, "summary_provider", lambda s: stub)
    asyncio.run(notebook.build_topic(adventure.id, gwen.id))
    db.expire_all()

    versions = db.query(models.NotebookVersion).order_by(models.NotebookVersion.id).all()
    assert len(versions) == len(stub.prompts) > 1
    assert all("Topic: Misc" not in p for p in stub.prompts)
    assert {v.entry_id for v in versions} <= {e.id for e in db.query(models.NotebookEntry)
                                              .filter_by(topic_id=gwen.id)}
    assert [v.depth for v in versions][-1] == 60
    assert cursors.NOTEBOOK.depth(db, adventure) == 60


def test_two_builds_of_one_topic_start_one_task(monkeypatch):
    calls = []

    async def fake_build(adventure_id, topic_id):
        calls.append(topic_id)

    monkeypatch.setattr(notebook, "build_topic", fake_build)

    async def press_twice():
        started = [notebook.schedule_build(1, 7), notebook.schedule_build(1, 7)]
        await asyncio.gather(*memorybank._tasks)
        return started

    assert asyncio.run(press_twice()) == [True, False]
    assert calls == [7] and 7 not in notebook._building


# ------------------------------------------------------------------- withdrawal

def test_withdrawing_an_add_deletes_its_entry_and_rewinds_the_cursor(db):
    adventure = make_adventure(db, 12)
    node = history.after(adventure, 10, 1)[0]
    entry = add_entry(db, adventure, notebook.misc_topic(db, adventure))
    version = add_version(db, adventure, entry, node.depth, "A fact.")
    version.source_start = 6
    cursors.NOTEBOOK.anchor_at(adventure, node)
    db.commit()

    notebook.forget_node(db, adventure, node)
    db.commit()

    assert db.query(models.NotebookEntry).count() == 0
    assert cursors.NOTEBOOK.depth(db, adventure) == 5


# ------------------------------------------------------------------- retrieval

def retrieve(db, adventure, embedder, monkeypatch, **kwargs):
    monkeypatch.setattr(memorybank, "embedding_provider", lambda s: embedder)
    settings = db.query(models.Settings).first()
    return asyncio.run(notebook.retrieve(adventure, settings, **kwargs))


def test_only_current_versions_are_ranked(db, monkeypatch):
    adventure = make_adventure(db, 2)
    topic = add_topic(db, adventure, "Gwen")
    entry = add_entry(db, adventure, topic)
    add_version(db, adventure, entry, 0, "Old text.", vector=(1.0, 0.0, 0.0))
    add_version(db, adventure, entry, 1, "New text.", vector=(0.0, 1.0, 0.0))
    db.commit()

    used = retrieve(db, adventure, StubEmbedder((1.0, 0.0, 0.0)), monkeypatch)["used"]
    assert [(u["id"], u["text"], u["topic"]) for u in used] == [(entry.id, "New text.", "Gwen")]


def test_pinned_entries_always_appear(db, monkeypatch):
    adventure = make_adventure(db, 2)
    db.query(models.Settings).first().memory_top_k = 1
    topic = add_topic(db, adventure, "Gwen")
    near = add_entry(db, adventure, topic)
    far = add_entry(db, adventure, topic, pinned=True)
    add_version(db, adventure, near, 1, "Near.", vector=(1.0, 0.0, 0.0))
    add_version(db, adventure, far, 1, "Far.", vector=(0.0, 0.0, 1.0))
    db.commit()

    used = retrieve(db, adventure, StubEmbedder((1.0, 0.0, 0.0)), monkeypatch)["used"]
    assert [u["id"] for u in used] == [far.id]


def test_retrieval_is_none_when_advanced_memory_is_off(db, monkeypatch):
    adventure = make_adventure(db, 2)
    adventure.advanced_memory = False
    db.commit()
    assert retrieve(db, adventure, StubEmbedder(), monkeypatch) is None


def test_the_turn_embeds_the_query_once(db, monkeypatch):
    adventure = make_adventure(db, 2)
    entry = add_entry(db, adventure, add_topic(db, adventure, "Gwen"))
    add_version(db, adventure, entry, 1, "Gwen.", vector=(1.0, 0.0, 0.0))
    memory = models.Memory(adventure_id=adventure.id, text="A memory.", depth=1,
                           branch_id=adventure.head_branch_id)
    db.add(memory)
    db.flush()
    memorybank.set_vector(memory, [1.0, 0.0, 0.0])
    db.commit()

    embedder = StubEmbedder()
    query: dict = {}
    settings = db.query(models.Settings).first()
    monkeypatch.setattr(memorybank, "embedding_provider", lambda s: embedder)
    asyncio.run(memorybank.retrieve_memories(adventure, settings, update_stats=False,
                                             query=query))
    result = asyncio.run(notebook.retrieve(adventure, settings, query=query))

    assert [u["text"] for u in result["used"]] == ["Gwen."]
    assert embedder.calls == 1


def test_the_context_groups_entries_by_topic(db):
    adventure = make_adventure(db, 2)
    settings = db.query(models.Settings).first()
    notes = {"used": [
        {"id": 1, "text": "Gwen trusts the player.", "similarity": 0.9, "pinned": False,
         "topic": "Gwen"},
        {"id": 2, "text": "The ferry runs at dawn.", "similarity": 0.8, "pinned": False,
         "topic": "Misc"},
        {"id": 3, "text": "Gwen owes money.", "similarity": 0.7, "pinned": False,
         "topic": "Gwen"},
    ], "error": None}

    _, story, report = build_context(adventure, settings, None, notebook=notes)

    assert ("Notebook:\n- Gwen: Gwen trusts the player. Gwen owes money.\n"
            "- Misc: The ferry runs at dawn.") in story
    assert report["notebook"] == notes
