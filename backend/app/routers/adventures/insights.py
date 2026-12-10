"""Read-only views of the context an adventure would send, or did send.

The dry run assembles a prompt without calling the model. The per-action endpoint
returns the prompt a turn was actually generated from. Neither writes anything.
"""

from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from ... import auth, memorybank, models, notebook
from ...context import build_context
from ...database import get_db
from ..settings import get_settings

from .deps import CurrentUser, current_adventure, get_row_or_404, router


@router.get("/{adventure_id}/context")
async def dry_run_context(
    db: Session = Depends(get_db),
    user: models.User = CurrentUser,
    adventure: models.Adventure = Depends(current_adventure),
):
    """Returns what the app would send to the AI if the player continued now."""
    settings = get_settings(db, user)
    if auth.resolve_provider_config(settings).using_demo:
        memories = (
            {"used": [], "error": "Memory bank is unavailable on the shared demo key."}
            if adventure.memory_bank_enabled
            else None
        )
        notes = None
    else:
        query: dict = {}
        memories = await memorybank.retrieve_memories(
            adventure, settings, update_stats=False, query=query
        )
        notes = await notebook.retrieve(adventure, settings, query=query)
    _, _, report = build_context(adventure, settings, memories, notebook=notes)
    return report


@router.get("/{adventure_id}/actions/{action_id}/context")
def action_context(
    adventure_id: int,
    action_id: int,
    db: Session = Depends(get_db),
    adventure: models.Adventure = Depends(current_adventure),
):
    action = get_row_or_404(db, models.Action, action_id, adventure, "Action")
    if action.context_snapshot is None:
        raise HTTPException(404, "No context snapshot for this action")
    return action.context_snapshot
