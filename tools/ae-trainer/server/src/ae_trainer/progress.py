"""Spaced repetition. Pure functions: progress is always replayed from the review log, never stored."""

from collections.abc import Container, Iterable
from datetime import date, timedelta
from itertools import groupby
from operator import itemgetter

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


class Day(BaseModel):
    day: date
    known: int  # cards known at the end of the day
    unknown: int  # cards answered at least once, but not known
    answers: int
    right: int


def history(reviews: Iterable[tuple[int, str, bool, date]], known: Container[int], today: date) -> list[Day]:
    """One entry per day up to today, also without answers. Starts the day before the first answer, at zero."""
    by_day = {day: list(group) for day, group in groupby(sorted(reviews, key=itemgetter(3)), key=itemgetter(3))}
    if not by_day:
        return []
    last: dict[int, bool] = {}
    days: list[Day] = []
    day = min(by_day) - timedelta(days=1)
    while day <= today:
        answers = by_day.get(day, [])
        last.update({card: ok for card, kind, ok, _ in answers if kind != "use" and card in known})
        good = sum(last.values())
        right = sum(ok for _, _, ok, _ in answers)
        days.append(Day(day=day, known=good, unknown=len(last) - good, answers=len(answers), right=right))
        day += timedelta(days=1)
    return days
