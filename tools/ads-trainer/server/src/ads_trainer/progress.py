"""Spaced repetition. Pure functions: progress is always replayed from the review log, never stored."""

from collections.abc import Iterable
from datetime import date, timedelta

from pydantic import BaseModel

WRONG, PARTLY, GOOD = 0, 1, 2

# Days until a card is due again, per box. Box 0 = never answered.
INTERVALS = (0, 0, 1, 3, 7, 14)
MAX_BOX = len(INTERVALS) - 1


class CardProgress(BaseModel):
    box: int = 0
    last: int | None = None  # last rating
    seen: int = 0
    due: date | None = None


def advance(card: CardProgress, rating: int, day: date) -> CardProgress:
    """Wrong: back to box 1, due today. Partly: same box, due tomorrow. Good: one box up."""
    if rating == WRONG:
        box, due = 1, day
    elif rating == PARTLY:
        box, due = max(card.box, 1), day + timedelta(days=1)
    elif card.due is not None and day < card.due:
        box, due = card.box, card.due  # practising ahead of schedule doesn't count twice
    else:
        box = min(max(card.box, 1) + 1, MAX_BOX)
        due = day + timedelta(days=INTERVALS[box])
    return CardProgress(box=box, last=rating, seen=card.seen + 1, due=due)


def replay(reviews: Iterable[tuple[int, int, date]]) -> dict[int, CardProgress]:
    """reviews: (card, rating, local day), oldest first."""
    cards: dict[int, CardProgress] = {}
    for card, rating, day in reviews:
        cards[card] = advance(cards.get(card, CardProgress()), rating, day)
    return cards


def streak(days: set[date], today: date) -> int:
    """Consecutive learning days up to today. Not having learned yet today doesn't break it."""
    day = today if today in days else today - timedelta(days=1)
    count = 0
    while day in days:
        count += 1
        day -= timedelta(days=1)
    return count
