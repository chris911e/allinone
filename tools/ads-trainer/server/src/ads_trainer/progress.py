"""Spaced repetition. Pure functions: progress is always replayed from the review log, never stored."""

from collections.abc import Container, Iterable
from datetime import date, timedelta
from itertools import groupby
from operator import itemgetter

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


class Day(BaseModel):
    day: date
    known: int  # cards known at the end of the day
    unknown: int  # cards answered at least once, but not known
    answers: int
    right: int


def history(reviews: Iterable[tuple[int, int, date]], known: Container[int], today: date) -> list[Day]:
    """One entry per day up to today, also without answers. Starts the day before the first answer, at zero."""
    by_day = {day: list(group) for day, group in groupby(sorted(reviews, key=itemgetter(2)), key=itemgetter(2))}
    if not by_day:
        return []
    last: dict[int, bool] = {}
    days: list[Day] = []
    day = min(by_day) - timedelta(days=1)
    while day <= today:
        answers = by_day.get(day, [])
        last.update({card: rating == GOOD for card, rating, _ in answers if card in known})
        good = sum(last.values())
        right = sum(rating == GOOD for _, rating, _ in answers)
        days.append(Day(day=day, known=good, unknown=len(last) - good, answers=len(answers), right=right))
        day += timedelta(days=1)
    return days
