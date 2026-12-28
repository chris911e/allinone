"""The vocabulary: vocabulary.toml, validated once at startup."""

import tomllib
from pathlib import Path
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

# Drawn in src/figures.ts.
Figure = Literal[
    "bar-chart",
    "line-graph",
    "table",
    "pie-chart",
    "map",
    "organizational-chart",
    "flowchart",
    "technical-drawing",
    "scatter-diagram",
    "solid-line",
    "broken-line",
    "dotted-line",
    "y-axis",
    "x-axis",
    "curved-line",
    "fluctuating-line",
    "undulating-line",
]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Week(Strict):
    id: str
    label: str
    title: str


class Card(Strict):
    id: int
    week: str
    de: str
    en: str
    pos: str | None = None
    accept: list[str] = []
    related: list[str] = []
    examples: list[str] = []
    note: str | None = None
    figure: Figure | None = None


class Content(Strict):
    weeks: list[Week] = Field(min_length=1)
    cards: list[Card] = Field(min_length=1)

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        if len({c.id for c in self.cards}) != len(self.cards):
            raise ValueError("card ids must be unique")
        if {c.week for c in self.cards} != {w.id for w in self.weeks}:
            raise ValueError("cards and weeks don't match")
        return self


def load() -> Content:
    return Content.model_validate(tomllib.loads(Path(__file__).with_name("vocabulary.toml").read_text("utf-8")))
