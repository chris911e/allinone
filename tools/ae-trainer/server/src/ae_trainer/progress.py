"""Spaced repetition. Pure functions: progress is always replayed from the review log, never stored."""

from collections.abc import Iterable
from datetime import date, timedelta

from pydantic import BaseModel

# Days until a card is due again, per box. Box 0 = never answered.
INTERVALS = (0, 0, 1, 3, 7, 14)
MAX_BOX = len(INTERVALS) - 1


class CardProgress(BaseModel):
    box: int = 0
    known: bool | None = None  # last answer; None = never asked
    used: bool | None = None  # last try to fill in the example sentence
    seen: int = 0
    due: date | None = None


def advance(card: CardProgress, correct: bool, day: date) -> CardProgress:
    """Wrong: back to box 1, due today. Right: one box up."""
    if not correct:
        box, due = 1, day
    elif card.due is not None and day < card.due:
        box, due = card.box, card.due  # practising ahead of schedule doesn't count twice
    else:
        box = min(max(card.box, 1) + 1, MAX_BOX)
        due = day + timedelta(days=INTERVALS[box])
    return CardProgress(box=box, known=correct, used=card.used, seen=card.seen + 1, due=due)


def replay(reviews: Iterable[tuple[int, str, bool, date]]) -> dict[int, CardProgress]:
    """reviews: (card, kind, correct, local day), oldest first.

    Filling in the example ("use") is tracked on its own and doesn't change when the word is due.
    """
    cards: dict[int, CardProgress] = {}
    for card, kind, correct, day in reviews:
        before = cards.get(card, CardProgress())
        cards[card] = before.model_copy(update={"used": correct}) if kind == "use" else advance(before, correct, day)
    return cards


def streak(days: set[date], today: date) -> int:
    """Consecutive learning days up to today. Not having learned yet today doesn't break it."""
    day = today if today in days else today - timedelta(days=1)
    count = 0
    while day in days:
        count += 1
        day -= timedelta(days=1)
    return count
